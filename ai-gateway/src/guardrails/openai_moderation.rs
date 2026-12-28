//! `OpenAI` Moderation (`POST /v1/moderations`) adapter authenticated with an
//! `OpenAI` API key (`Authorization: Bearer`). The API returns verdicts and
//! scores but no spans, so a flagged input only blocks or logs. All errors and
//! timeouts fail closed (treated as a guardrail match).
use std::fmt;

use axum::body::Bytes;
use reqwest::Url;
use secrecy::SecretString;
use serde::{Deserialize, Serialize, Serializer};

use crate::guardrails::external::{
    ExternalBlock, ExternalCallFailure, ExternalGuardrailClient, ExternalOutcome, ExternalPayload,
};

const MODERATION_MODEL: &str = "omni-moderation-latest";
const MODERATION_PATH: &str = "/v1/moderations";
const MIN_RESPONSE_BYTES: usize = 64 * 1024;
/// Upper bound for one input's result (categories, scores and applied input types).
const MAX_RESULT_BYTES: usize = 4 * 1024;
/// Bounds the size of the reply, which has one result per input.
const MAX_INPUTS: usize = 1024;

/// Configuration for an external `OpenAI` Moderation guardrail resolved from Web.
#[derive(Clone)]
pub(crate) struct OpenAiModerationGuardrail {
    /// Data-residency region: `us` (`api.openai.com`) or `eu` (`eu.api.openai.com`).
    pub region: String,
    pub api_key: SecretString,
}

impl fmt::Debug for OpenAiModerationGuardrail {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter
            .debug_struct("OpenAiModerationGuardrail")
            .field("region", &self.region)
            .finish_non_exhaustive()
    }
}

/// Serializes `blocks` into one moderation request with one input per block. Above
/// `MAX_INPUTS` neighbouring blocks share an input, as only the overall verdict counts.
pub(crate) fn serialize_blocks(blocks: &[ExternalBlock<'_>]) -> Option<Bytes> {
    serde_json::to_vec(&ModerationRequest {
        model: MODERATION_MODEL,
        input: blocks
            .chunks(blocks_per_input(blocks.len()))
            .map(JoinedBlocks)
            .collect(),
    })
    .ok()
    .map(Bytes::from)
}

fn blocks_per_input(blocks: usize) -> usize {
    blocks.div_ceil(MAX_INPUTS).max(1)
}

pub(crate) async fn evaluate_one(
    client: &ExternalGuardrailClient,
    langfuse_guardrail_id: &str,
    config: &OpenAiModerationGuardrail,
    payload: ExternalPayload,
    organization_id: &str,
) -> ExternalOutcome {
    match moderate(client, config, payload).await {
        Ok(outcome) => outcome,
        Err(failure) => failure.into_outcome(
            "openai_moderation",
            langfuse_guardrail_id,
            organization_id,
            &config.region,
        ),
    }
}

async fn moderate(
    client: &ExternalGuardrailClient,
    config: &OpenAiModerationGuardrail,
    payload: ExternalPayload,
) -> Result<ExternalOutcome, ExternalCallFailure> {
    let origin = moderation_origin(&config.region);
    #[cfg(test)]
    let origin = origin.map(|origin| client.origin_override.as_deref().unwrap_or(origin));
    let url = origin
        .and_then(|origin| Url::parse(&format!("{origin}{MODERATION_PATH}")).ok())
        .ok_or(ExternalCallFailure::InvalidUrl)?;
    let inputs = payload.blocks.div_ceil(blocks_per_input(payload.blocks));
    let response_limit = MIN_RESPONSE_BYTES.max(inputs.saturating_mul(MAX_RESULT_BYTES));
    let content_length = payload.body.len();
    let body = client
        .post_json(
            url,
            &config.api_key,
            payload.body.into(),
            content_length,
            response_limit,
        )
        .await?;
    let parsed: ModerationResponse =
        serde_json::from_slice(&body).map_err(|_| ExternalCallFailure::InvalidResponse)?;
    // A short result list would leave some inputs unscreened.
    if parsed.results.len() != inputs {
        return Err(ExternalCallFailure::InvalidResponse);
    }
    if parsed.results.iter().any(|result| result.flagged) {
        Ok(ExternalOutcome::Blocked)
    } else {
        Ok(ExternalOutcome::None)
    }
}

fn moderation_origin(region: &str) -> Option<&'static str> {
    match region {
        "us" => Some("https://api.openai.com"),
        "eu" => Some("https://eu.api.openai.com"),
        _ => None,
    }
}

#[derive(Serialize)]
struct ModerationRequest<'a> {
    model: &'static str,
    input: Vec<JoinedBlocks<'a>>,
}

struct JoinedBlocks<'a>(&'a [ExternalBlock<'a>]);

impl fmt::Display for JoinedBlocks<'_> {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        for (index, block) in self.0.iter().enumerate() {
            if index > 0 {
                formatter.write_str("\n")?;
            }
            formatter.write_str(block.text)?;
        }
        Ok(())
    }
}

impl Serialize for JoinedBlocks<'_> {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.collect_str(self)
    }
}

#[derive(Deserialize)]
struct ModerationResponse {
    results: Vec<ModerationResult>,
}

#[derive(Deserialize)]
struct ModerationResult {
    flagged: bool,
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use super::*;
    use crate::guardrails::{
        Guardrail, GuardrailAction, GuardrailKind, GuardrailLocation, GuardrailScope,
        external::{ExternalBlock, ExternalFailureKind, ExternalGuardrail, ExternalPayloads},
    };
    use axum::{body::Body, http::Response};
    use http_body_util::BodyExt;
    use reqwest::{StatusCode, header::AUTHORIZATION};

    const PASS_RESULT: &str =
        r#"{"flagged":false,"categories":{"violence":false},"category_scores":{"violence":0.01}}"#;
    const FLAGGED_RESULT: &str =
        r#"{"flagged":true,"categories":{"violence":true},"category_scores":{"violence":0.97}}"#;

    fn sample_config(api_key: &str) -> OpenAiModerationGuardrail {
        OpenAiModerationGuardrail {
            region: "eu".into(),
            api_key: SecretString::from(api_key.to_owned()),
        }
    }

    #[tokio::test]
    async fn unknown_region_resolves_and_fails_only_its_guardrail_closed() {
        let mut guardrail = sample_guardrail("g1", "clean");
        let GuardrailKind::External(ExternalGuardrail::OpenAiModeration(config)) =
            &mut guardrail.kind
        else {
            unreachable!()
        };
        config.region = "jp".into();
        assert!(guardrail.is_valid_from_resolve());

        let client = ExternalGuardrailClient::for_test(
            "http://127.0.0.1:1".into(),
            Duration::from_millis(80),
        );
        let refs = [&guardrail];
        let payloads = ExternalPayloads::for_guardrails(
            &refs,
            &[ExternalBlock::user("hello")],
            GuardrailLocation::Request,
        );
        assert_eq!(
            client.evaluate_many(&refs, &payloads, "org-1").await,
            vec![ExternalOutcome::Failed(ExternalFailureKind::Unavailable)]
        );
    }

    fn sample_guardrail(id: &str, api_key: &str) -> Guardrail {
        Guardrail {
            id: id.into(),
            name: id.into(),
            action: GuardrailAction::Block,
            scope: GuardrailScope::LastTurn,
            runs_on: GuardrailLocation::all(),
            redaction_label: None,
            kind: GuardrailKind::External(ExternalGuardrail::OpenAiModeration(sample_config(
                api_key,
            ))),
        }
    }

    #[test]
    fn maps_regions_to_openai_origins() {
        assert_eq!(moderation_origin("us"), Some("https://api.openai.com"));
        assert_eq!(moderation_origin("eu"), Some("https://eu.api.openai.com"));
        assert_eq!(moderation_origin("eu.evil.example"), None);
    }

    #[test]
    fn debug_redacts_api_key() {
        let debug = format!("{:?}", sample_config("sk-moderation-secret"));
        assert!(!debug.contains("sk-moderation-secret"));
    }

    #[tokio::test]
    async fn many_blocks_share_inputs_and_are_all_screened() {
        let server = crate::test_support::FakeServer::start(|request| async move {
            let body = request.into_body().collect().await.unwrap().to_bytes();
            let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
            let results: Vec<String> = json["input"]
                .as_array()
                .unwrap()
                .iter()
                .map(|input| {
                    // Pads each result to the size the reply limit allows for.
                    let flagged = input.as_str().unwrap().contains("bad");
                    format!(r#"{{"flagged":{flagged},"pad":"{}"}}"#, "x".repeat(3_500))
                })
                .collect();
            Response::new(Body::from(format!(
                r#"{{"results":[{}]}}"#,
                results.join(",")
            )))
        })
        .await;
        let client = ExternalGuardrailClient::for_test(server.url.clone(), Duration::from_secs(5));
        let guardrail = sample_guardrail("g1", "key");

        for (last, expected) in [
            ("fine", ExternalOutcome::None),
            ("bad", ExternalOutcome::Blocked),
        ] {
            let mut blocks = vec![ExternalBlock::user("ok"); 2_500];
            blocks.push(ExternalBlock::user(last));
            let payloads = ExternalPayloads::for_guardrails(
                &[&guardrail],
                &blocks,
                GuardrailLocation::Response,
            );
            assert_eq!(
                client
                    .evaluate_many(&[&guardrail], &payloads, "org-1")
                    .await,
                [expected]
            );
        }
    }

    #[tokio::test]
    async fn sends_every_block_and_maps_flagged_clean_and_failures() {
        let server = crate::test_support::FakeServer::start(|request| async move {
            assert_eq!(request.method(), reqwest::Method::POST);
            assert_eq!(request.uri().path(), MODERATION_PATH);
            let key = request
                .headers()
                .get(AUTHORIZATION)
                .unwrap()
                .to_str()
                .unwrap()
                .trim_start_matches("Bearer ")
                .to_owned();
            let body = request.into_body().collect().await.unwrap().to_bytes();
            let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
            assert_eq!(
                json,
                serde_json::json!({
                    "model": "omni-moderation-latest",
                    "input": ["hello", "world"],
                })
            );
            let ok = |results: String| {
                Response::new(Body::from(format!(
                    r#"{{"id":"modr-1","results":[{results}]}}"#
                )))
            };
            let status = |code: StatusCode| {
                Response::builder()
                    .status(code)
                    .body(Body::from(r#"{"error":{"message":"nope"}}"#))
                    .unwrap()
            };
            match key.as_str() {
                "flagged" => ok(format!("{PASS_RESULT},{FLAGGED_RESULT}")),
                "clean" => ok(format!("{PASS_RESULT},{PASS_RESULT}")),
                "short" => ok(PASS_RESULT.to_owned()),
                "throttled" => status(StatusCode::TOO_MANY_REQUESTS),
                "unauthorized" => status(StatusCode::UNAUTHORIZED),
                _ => {
                    tokio::time::sleep(Duration::from_millis(250)).await;
                    ok(format!("{PASS_RESULT},{PASS_RESULT}"))
                }
            }
        })
        .await;

        let client =
            ExternalGuardrailClient::for_test(server.url.clone(), Duration::from_millis(80));
        let guardrails = [
            sample_guardrail("g1", "flagged"),
            sample_guardrail("g2", "clean"),
            sample_guardrail("g3", "short"),
            sample_guardrail("g4", "throttled"),
            sample_guardrail("g5", "unauthorized"),
            sample_guardrail("g6", "slow"),
        ];
        let refs: Vec<&Guardrail> = guardrails.iter().collect();
        let payloads = ExternalPayloads::for_guardrails(
            &refs,
            &[ExternalBlock::user("hello"), ExternalBlock::user("world")],
            GuardrailLocation::Request,
        );
        let results = client.evaluate_many(&refs, &payloads, "org-1").await;
        assert_eq!(
            results,
            vec![
                ExternalOutcome::Blocked,
                ExternalOutcome::None,
                ExternalOutcome::Failed(ExternalFailureKind::Unavailable),
                ExternalOutcome::Failed(ExternalFailureKind::RateLimited),
                ExternalOutcome::Failed(ExternalFailureKind::Unavailable),
                ExternalOutcome::Failed(ExternalFailureKind::Timeout),
            ]
        );
    }
}
