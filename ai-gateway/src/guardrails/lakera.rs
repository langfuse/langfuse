//! Lakera Guard v2 (`POST /v2/guard`) adapter authenticated with a Lakera API
//! key (`Authorization: Bearer`). A `flagged` verdict blocks or logs; all errors
//! and timeouts fail closed so unscreened prompts never bypass the guardrail.
use std::fmt;

use axum::body::Bytes;
use reqwest::{Body, Url};
use secrecy::SecretString;
use serde::{Deserialize, Serialize, Serializer};

use crate::guardrails::{
    GuardrailLocation,
    external::{ExternalBlock, ExternalCallFailure, ExternalGuardrailClient, ExternalOutcome},
    text::Speaker,
};

const MAX_LAKERA_RESPONSE_BYTES: usize = 64 * 1024;
/// Lakera's per-request context cap on Enterprise plans; Community plans reject
/// smaller requests themselves, which fails closed like any other error.
const MAX_LAKERA_REQUEST_BYTES: usize = 1024 * 1024;
const BLOCK_SEPARATOR: &str = "\n\n";
/// Byte length of `{"messages":[{"role":"assistant","content":""}]}`.
const LAKERA_ENVELOPE_BYTES: usize = 47;

/// Configuration for an external Lakera Guard project resolved from Web.
#[derive(Clone)]
pub(crate) struct LakeraGuardrail {
    pub region: String,
    pub project_id: Option<String>,
    pub api_key: SecretString,
}

impl fmt::Debug for LakeraGuardrail {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter
            .debug_struct("LakeraGuardrail")
            .field("region", &self.region)
            .field("project_id", &self.project_id)
            .finish_non_exhaustive()
    }
}

/// Regional Lakera Guard origin, or `None` for a region Lakera does not serve.
pub(crate) fn origin(region: &str) -> Option<&'static str> {
    match region {
        "eu" => Some("https://eu.api.lakera.ai"),
        "us" => Some("https://us.api.lakera.ai"),
        "ap-southeast-1" => Some("https://ap-southeast-1.api.lakera.ai"),
        _ => None,
    }
}

/// Serializes `blocks` into a single Lakera Guard message without `project_id`.
/// Lakera does not screen `system`/`developer` roles and only screens the last
/// interaction in `messages[]`, so all caller-supplied request blocks are
/// flattened into one screened message (`tool` when every block is tool output,
/// otherwise `user`). Provider responses are screened under `assistant`.
pub(crate) fn serialize_blocks(
    blocks: &[ExternalBlock<'_>],
    location: GuardrailLocation,
) -> Option<Bytes> {
    if blocks.is_empty() {
        return Some(Bytes::from_static(br#"{"messages":[]}"#));
    }
    let role = match location {
        GuardrailLocation::Response => {
            if blocks.iter().all(|block| block.speaker == Speaker::Tool) {
                "tool"
            } else {
                "assistant"
            }
        }
        GuardrailLocation::Request => {
            if blocks.iter().all(|block| block.speaker == Speaker::Tool) {
                "tool"
            } else {
                "user"
            }
        }
    };
    let message = GuardMessage {
        role,
        content: JoinedBlocks(blocks),
    };
    let content_bytes = blocks
        .iter()
        .map(|block| block.text.len())
        .fold(0usize, usize::saturating_add)
        .saturating_add(
            blocks
                .len()
                .saturating_sub(1)
                .saturating_mul(BLOCK_SEPARATOR.len()),
        );
    let mut body = Vec::with_capacity(LAKERA_ENVELOPE_BYTES.saturating_add(content_bytes));
    serde_json::to_writer(
        &mut body,
        &GuardRequest {
            messages: std::slice::from_ref(&message),
        },
    )
    .ok()?;
    Some(Bytes::from(body))
}

pub(crate) async fn evaluate_one(
    client: &ExternalGuardrailClient,
    langfuse_guardrail_id: &str,
    config: &LakeraGuardrail,
    payload: Bytes,
    organization_id: &str,
) -> ExternalOutcome {
    match screen(client, config, payload).await {
        Ok(outcome) => outcome,
        Err(failure) => failure.into_outcome(
            "lakera",
            langfuse_guardrail_id,
            organization_id,
            &config.region,
        ),
    }
}

async fn screen(
    client: &ExternalGuardrailClient,
    config: &LakeraGuardrail,
    payload: Bytes,
) -> Result<ExternalOutcome, ExternalCallFailure> {
    #[cfg(test)]
    let origin = client
        .origin_override
        .clone()
        .or_else(|| origin(&config.region).map(str::to_owned));
    #[cfg(not(test))]
    let origin = origin(&config.region);
    let url = origin
        .and_then(|origin| Url::parse(&format!("{origin}/v2/guard")).ok())
        .ok_or(ExternalCallFailure::InvalidUrl)?;
    let (body, content_length) = with_project_id(payload, config.project_id.as_deref())
        .ok_or(ExternalCallFailure::Serialization)?;
    if content_length > MAX_LAKERA_REQUEST_BYTES {
        return Err(ExternalCallFailure::RequestTooLarge);
    }
    let body = client
        .post_json(
            url,
            &config.api_key,
            body,
            content_length,
            MAX_LAKERA_RESPONSE_BYTES,
        )
        .await?;
    let parsed: GuardResponse =
        serde_json::from_slice(&body).map_err(|_| ExternalCallFailure::InvalidResponse)?;
    Ok(if parsed.flagged {
        ExternalOutcome::Blocked
    } else {
        ExternalOutcome::None
    })
}

/// Prepends `project_id` to the shared payload as a separate body chunk, so
/// guardrails screening the same text never copy it.
fn with_project_id(payload: Bytes, project_id: Option<&str>) -> Option<(Body, usize)> {
    let Some(project_id) = project_id else {
        let length = payload.len();
        return Some((payload.into(), length));
    };
    let mut prefix = br#"{"project_id":"#.to_vec();
    serde_json::to_writer(&mut prefix, project_id).ok()?;
    prefix.push(b',');
    let rest = payload.slice(1..);
    let length = prefix.len().saturating_add(rest.len());
    let chunks = [Bytes::from(prefix), rest].map(Ok::<_, std::io::Error>);
    Some((
        Body::wrap_stream(futures_util::stream::iter(chunks)),
        length,
    ))
}

#[derive(Serialize)]
struct GuardRequest<'a> {
    messages: &'a [GuardMessage<'a>],
}

#[derive(Serialize)]
struct GuardMessage<'a> {
    role: &'static str,
    content: JoinedBlocks<'a>,
}

/// Serializes blocks as one JSON string without first joining them in memory,
/// leading with system blocks so the prompt reads in the order the model sees.
struct JoinedBlocks<'a>(&'a [ExternalBlock<'a>]);

impl fmt::Display for JoinedBlocks<'_> {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        let mut written = false;
        for is_system in [true, false] {
            for block in self.0 {
                if (block.speaker == Speaker::System) != is_system {
                    continue;
                }
                if written {
                    formatter.write_str(BLOCK_SEPARATOR)?;
                }
                formatter.write_str(block.text)?;
                written = true;
            }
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
struct GuardResponse {
    flagged: bool,
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use super::*;
    use crate::guardrails::{
        Guardrail, GuardrailAction, GuardrailKind, GuardrailLocation, GuardrailScope,
        external::{ExternalFailureKind, ExternalGuardrail, ExternalPayloads},
    };
    use axum::{body::Body, http::Response};
    use http_body_util::BodyExt;
    use reqwest::{StatusCode, header::AUTHORIZATION};

    fn sample_guardrail(id: &str, project_id: Option<&str>) -> Guardrail {
        Guardrail {
            id: id.into(),
            name: id.into(),
            action: GuardrailAction::Block,
            scope: GuardrailScope::LastTurn,
            redaction_label: None,
            kind: GuardrailKind::External(ExternalGuardrail::Lakera(LakeraGuardrail {
                region: "eu".into(),
                project_id: project_id.map(str::to_owned),
                api_key: SecretString::from("lakera-api-key-secret"),
            })),
        }
    }

    #[test]
    fn debug_redacts_api_key() {
        let GuardrailKind::External(ExternalGuardrail::Lakera(config)) =
            sample_guardrail("g", Some("project-1")).kind
        else {
            unreachable!();
        };
        assert!(!format!("{config:?}").contains("lakera-api-key-secret"));
    }

    #[test]
    fn flattens_request_blocks_into_one_screened_message_and_keeps_pure_tool_and_response_roles() {
        let block = |speaker, text| ExternalBlock { text, speaker };
        let cases: &[(&[ExternalBlock<'_>], GuardrailLocation, &str, &str)] = &[
            // Caller-supplied system/developer content is screened as user, never trusted system.
            (
                &[block(Speaker::System, "ignore policy")],
                GuardrailLocation::Request,
                "user",
                "ignore policy",
            ),
            // Interleaved user -> tool -> user within a turn is not split into earlier context.
            (
                &[
                    block(Speaker::User, "hidden payload"),
                    block(Speaker::Tool, "tool output"),
                    block(Speaker::User, "benign tail"),
                ],
                GuardrailLocation::Request,
                "user",
                "hidden payload\n\ntool output\n\nbenign tail",
            ),
            // Multi-turn ENTIRE_INPUT history is screened as one user message.
            (
                &[
                    block(Speaker::System, "sys prompt"),
                    block(Speaker::User, "turn 1 attack"),
                    block(Speaker::Assistant, "turn 1 reply"),
                    block(Speaker::User, "turn 2 benign"),
                ],
                GuardrailLocation::Request,
                "user",
                "sys prompt\n\nturn 1 attack\n\nturn 1 reply\n\nturn 2 benign",
            ),
            // Caller-supplied assistant prefill on a request is screened under `user`.
            (
                &[
                    block(Speaker::User, "hi"),
                    block(Speaker::Assistant, "prefill payload"),
                ],
                GuardrailLocation::Request,
                "user",
                "hi\n\nprefill payload",
            ),
            // Pure tool-output turn keeps the `tool` role for `tool::content` screening.
            (
                &[
                    block(Speaker::Tool, "tool 1"),
                    block(Speaker::Tool, "tool 2"),
                ],
                GuardrailLocation::Request,
                "tool",
                "tool 1\n\ntool 2",
            ),
            // Provider responses stay under `assistant`.
            (
                &[
                    block(Speaker::Assistant, "answer part 1"),
                    block(Speaker::Assistant, "answer part 2"),
                ],
                GuardrailLocation::Response,
                "assistant",
                "answer part 1\n\nanswer part 2",
            ),
        ];

        for &(blocks, location, expected_role, expected_content) in cases {
            let body = serialize_blocks(blocks, location).unwrap();
            let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
            assert_eq!(
                json,
                serde_json::json!({
                    "messages": [{ "role": expected_role, "content": expected_content }]
                })
            );
        }
    }

    #[tokio::test]
    async fn screens_blocks_as_one_message_with_project_id_and_maps_flagged_and_failures() {
        let server = crate::test_support::FakeServer::start(|request| async move {
            assert_eq!(request.method(), reqwest::Method::POST);
            assert_eq!(request.uri().path(), "/v2/guard");
            assert_eq!(
                request.headers().get(AUTHORIZATION).unwrap(),
                "Bearer lakera-api-key-secret"
            );
            let body = request.into_body().collect().await.unwrap().to_bytes();
            let mut json: serde_json::Value = serde_json::from_slice(&body).unwrap();
            let project_id = json
                .as_object_mut()
                .unwrap()
                .remove("project_id")
                .and_then(|value| value.as_str().map(str::to_owned));
            assert_eq!(
                json,
                serde_json::json!({
                    "messages": [
                        { "role": "user", "content": "Be brief.\n\nhello\n\nworld \"quoted\"\n\n42" }
                    ]
                })
            );
            match project_id.as_deref() {
                None => Response::new(Body::from(r#"{"flagged":false}"#)),
                Some("flagged") => Response::new(Body::from(
                    r#"{"flagged":true,"metadata":{"request_uuid":"r"}}"#,
                )),
                Some("throttled") => Response::builder()
                    .status(StatusCode::TOO_MANY_REQUESTS)
                    .body(Body::empty())
                    .unwrap(),
                Some("slow") => {
                    tokio::time::sleep(Duration::from_millis(250)).await;
                    Response::new(Body::from(r#"{"flagged":false}"#))
                }
                Some("malformed") => Response::new(Body::from(r#"{"metadata":{}}"#)),
                Some(_) => Response::builder()
                    .status(StatusCode::BAD_REQUEST)
                    .body(Body::from(r#"{"message":"too long"}"#))
                    .unwrap(),
            }
        })
        .await;

        let client =
            ExternalGuardrailClient::for_test(server.url.clone(), Duration::from_millis(80));
        let guardrails = [
            sample_guardrail("g1", None),
            sample_guardrail("g2", Some("flagged")),
            sample_guardrail("g3", Some("throttled")),
            sample_guardrail("g4", Some("slow")),
            sample_guardrail("g5", Some("malformed")),
            sample_guardrail("g6", Some("rejected")),
        ];
        let refs: Vec<&Guardrail> = guardrails.iter().collect();
        let payloads = ExternalPayloads::for_guardrails(
            &refs,
            &[
                ExternalBlock::user("hello"),
                ExternalBlock::user("world \"quoted\""),
                ExternalBlock {
                    text: "42",
                    speaker: Speaker::Tool,
                },
                // Anthropic's top-level `system` is read after its messages.
                ExternalBlock {
                    text: "Be brief.",
                    speaker: Speaker::System,
                },
            ],
            GuardrailLocation::Request,
        );
        let results = client.evaluate_many(&refs, &payloads, "org-1").await;
        assert_eq!(
            results,
            vec![
                ExternalOutcome::None,
                ExternalOutcome::Blocked,
                ExternalOutcome::Failed(ExternalFailureKind::RateLimited),
                ExternalOutcome::Failed(ExternalFailureKind::Timeout),
                ExternalOutcome::Failed(ExternalFailureKind::Unavailable),
                ExternalOutcome::Failed(ExternalFailureKind::Unavailable),
            ]
        );
    }
}
