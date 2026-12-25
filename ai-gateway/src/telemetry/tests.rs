use std::{sync::Arc, time::Duration};

use axum::{
    body::{Body, to_bytes},
    http::Response,
};
use serde_json::{Value, json};
use tokio::sync::Notify;

use super::{
    otlp::{self, ExportError, Payload},
    *,
};
use crate::{
    capture::RelayOutcome,
    resolution::{ApiFormat, signing},
    test_support::{
        FakeServer, ingestion_token, resolved_request_context, upload_json, upload_text,
    },
};

fn facts(project: &str) -> InferenceFacts {
    InferenceFacts {
        api_format: ApiFormat::OpenAiResponses,
        start_time_unix_ms: 1_735_689_600_000,
        duration_ms: 100,
        first_byte_ms: Some(10),
        completion_start_ms: None,
        http_status: Some(200),
        retry_after_ms: None,
        upstream_model: None,
        request_body_bytes: 0,
        response_body_bytes: 0,
        metadata: json!({"key_id": project, "ingestion_mode": "usage"}),
        outcome: RelayOutcome::Eof,
        client_disconnected: false,
        usage_estimated: false,
        charged_cost_details: None,
        spend_uncharged_reason: None,
        rejection: None,
        inference: crate::capture::ProviderFacts::default(),
    }
}

async fn grant() -> DeliveryContext {
    DeliveryContext::from_resolved(
        &resolved_request_context("provider-secret").await,
        &HeaderMap::new(),
        None,
    )
    .unwrap()
}

fn uploader(url: &str) -> Uploader {
    Uploader::new(&ControlPlaneConfig::new(url, "test-service-key").unwrap()).unwrap()
}

fn fast_retry() -> RetryPolicy {
    RetryPolicy {
        max_attempts: 3,
        base_delay: Duration::from_millis(2),
        max_delay: Duration::from_millis(10),
    }
}

fn empty_payload() -> Payload {
    Payload::encode(&[json!({})]).unwrap()
}

fn response(status: u16, body: impl Into<Body>) -> Response<Body> {
    Response::builder()
        .status(status)
        .body(body.into())
        .unwrap()
}

#[tokio::test]
async fn upload_uses_prefixed_path_signed_grant_and_gateway_sdk_headers() {
    let web = FakeServer::start(|request| async move {
        assert_eq!(request.method(), "POST");
        assert_eq!(request.uri().path(), "/app/api/public/otel/v1/traces");
        let headers = request.headers();
        let token = ingestion_token("org-1", "project-1");
        assert_eq!(headers["authorization"], format!("Bearer {token}").as_str());
        let signature = headers["langfuse-gateway-authorization"]
            .to_str()
            .unwrap()
            .to_owned();
        let timestamp: u64 = signature
            .strip_prefix("HMAC v=2,timestamp=")
            .unwrap()
            .split_once(',')
            .unwrap()
            .0
            .parse()
            .unwrap();
        assert_eq!(headers["content-type"], "application/json");
        assert_eq!(headers["content-encoding"], "gzip");
        assert_eq!(headers["x-langfuse-sdk-name"], "langfuse-ai-gateway");
        assert_eq!(headers["x-langfuse-sdk-version"], env!("CARGO_PKG_VERSION"));
        assert_eq!(headers["x-langfuse-ingestion-version"], "4");
        let bytes = to_bytes(request.into_body(), 64 * 1024).await.unwrap();
        assert_eq!(
            signature.as_str(),
            signing::authorization_header(
                "test-service-key",
                &signing::RequestSignatureInput {
                    method: &reqwest::Method::POST,
                    path: "/api/public/otel/v1/traces",
                    query: None,
                    credential: &token,
                    body: &[],
                    timestamp,
                },
            )
            .unwrap()
            .to_str()
            .unwrap()
        );
        let payload = upload_json(&bytes);
        // No `service.version`: ingestion would use it as the generation's
        // user-facing version. Langfuse takes the gateway version from the scope.
        assert_eq!(
            payload["resourceSpans"][0]["resource"]["attributes"],
            json!([{"key": "service.name", "value": {"stringValue": "langfuse-ai-gateway"}}])
        );
        assert_eq!(
            payload["resourceSpans"][0]["scopeSpans"][0]["scope"]["version"],
            env!("CARGO_PKG_VERSION")
        );
        let spans = payload["resourceSpans"][0]["scopeSpans"][0]["spans"]
            .as_array()
            .unwrap();
        assert_eq!(spans.len(), 1);
        assert_eq!(spans[0]["traceId"].as_str().unwrap().len(), 32);
        assert_eq!(spans[0]["spanId"].as_str().unwrap().len(), 16);
        let body = upload_text(&bytes);
        assert!(!body.contains("provider-secret"));
        assert!(!body.contains("private-ingestion-token"));
        response(200, "{}")
    })
    .await;
    let telemetry = Telemetry::new(
        &ControlPlaneConfig::new(&format!("{}/app", web.url), "test-service-key").unwrap(),
        DEFAULT_RETAINED_BYTES,
        Duration::from_millis(DEFAULT_BATCH_LINGER_MS),
    )
    .unwrap();
    telemetry.record(grant().await, facts("project-1"));
    telemetry
        .shutdown(Instant::now() + Duration::from_secs(2))
        .await;
    assert_eq!(web.calls(), 1);
    assert_eq!(telemetry.0.stats.accepted.load(Ordering::Relaxed), 1);
    assert_eq!(telemetry.0.stats.failed.load(Ordering::Relaxed), 0);
}

#[tokio::test]
async fn concurrent_projects_keep_their_original_grants_and_attribution() {
    let observed = Arc::new(Mutex::new(Vec::new()));
    let received = observed.clone();
    let both_uploads = Arc::new(tokio::sync::Barrier::new(2));
    let web = FakeServer::start(move |request| {
        let received = received.clone();
        let both_uploads = both_uploads.clone();
        async move {
            both_uploads.wait().await;
            let authorization = request.headers()["authorization"]
                .to_str()
                .unwrap()
                .to_owned();
            let bytes = to_bytes(request.into_body(), 64 * 1024).await.unwrap();
            let payload = upload_json(&bytes);
            let attributes = payload["resourceSpans"][0]["scopeSpans"][0]["spans"][0]["attributes"]
                .as_array()
                .unwrap();
            let metadata = attributes
                .iter()
                .find(|attribute| attribute["key"] == "langfuse.observation.metadata")
                .unwrap();
            let metadata: Value =
                serde_json::from_str(metadata["value"]["stringValue"].as_str().unwrap()).unwrap();
            received.lock().unwrap().push((
                authorization,
                metadata["langfuse.gateway.api_key.id"]
                    .as_str()
                    .unwrap()
                    .to_owned(),
            ));
            response(200, "{}")
        }
    })
    .await;
    let telemetry = Telemetry::with_uploader(
        uploader(&web.url),
        2,
        DEFAULT_RETAINED_BYTES,
        BatchPolicy::default(),
        fast_retry(),
    );
    for project in ["project-a", "project-b"] {
        let mut grant = grant().await;
        grant.grant.project_id = project.into();
        grant.grant.access_token = format!("token-{project}").into();
        telemetry.record(grant, facts(project));
    }
    telemetry
        .shutdown(Instant::now() + Duration::from_secs(2))
        .await;
    let mut actual = observed.lock().unwrap().clone();
    actual.sort();
    assert_eq!(
        actual,
        vec![
            ("Bearer token-project-a".into(), "project-a".into()),
            ("Bearer token-project-b".into(), "project-b".into())
        ]
    );
    assert_eq!(telemetry.0.stats.accepted.load(Ordering::Relaxed), 2);
}

#[tokio::test]
async fn upload_response_failures_are_classified_per_attempt() {
    let grant = grant().await;
    for (status, body, expected) in [
        (
            500,
            "{}",
            Err(ExportError::Rejected {
                status: 500,
                retry_after: None,
            }),
        ),
        (
            200,
            r#"{"partialSuccess":{"rejectedSpans":"1"}}"#,
            Err(ExportError::Partial),
        ),
        (
            200,
            r#"{"partialSuccess":{"rejectedSpans":1}}"#,
            Err(ExportError::Partial),
        ),
        (
            200,
            r#"{"partialSuccess":{"rejectedSpans":"bad"}}"#,
            Err(ExportError::Response),
        ),
        (200, "[]", Err(ExportError::Response)),
        (200, "not json", Err(ExportError::Response)),
        (200, r#"{"partialSuccess":{"rejectedSpans":"0"}}"#, Ok(())),
    ] {
        let web = FakeServer::start(move |_| async move { response(status, body) }).await;
        assert_eq!(
            uploader(&web.url)
                .export(&grant.grant, &empty_payload())
                .await,
            expected
        );
        assert_eq!(web.calls(), 1);
    }
    // Streaming without Content-Length must obey the response bound too.
    let web = FakeServer::start(|_| async move {
        let chunks = futures_util::stream::iter([Ok::<_, io::Error>(vec![b' '; 65 * 1024])]);
        response(200, Body::from_stream(chunks))
    })
    .await;
    assert_eq!(
        uploader(&web.url)
            .export(&grant.grant, &empty_payload())
            .await,
        Err(ExportError::Response)
    );
    assert_eq!(web.calls(), 1);
    let web = FakeServer::start(|_| async {
        Response::builder()
            .status(429)
            .header("retry-after", " 7 ")
            .body(Body::empty())
            .unwrap()
    })
    .await;
    assert_eq!(
        uploader(&web.url)
            .export(&grant.grant, &empty_payload())
            .await,
        Err(ExportError::Rejected {
            status: 429,
            retry_after: Some(Duration::from_secs(7)),
        })
    );
}

#[tokio::test]
async fn redirects_do_not_forward_the_ingestion_credentials() {
    let destination = FakeServer::start(|_| async { response(200, "{}") }).await;
    let location = destination.url.clone();
    let web = FakeServer::start(move |_| {
        let location = location.clone();
        async move {
            Response::builder()
                .status(307)
                .header("location", location)
                .body(Body::empty())
                .unwrap()
        }
    })
    .await;
    assert_eq!(
        uploader(&web.url)
            .export(&grant().await.grant, &empty_payload())
            .await,
        Err(ExportError::Rejected {
            status: 307,
            retry_after: None,
        })
    );
    assert_eq!(web.calls(), 1);
    assert_eq!(destination.calls(), 0);
}

#[tokio::test]
async fn expired_grants_and_oversized_payloads_never_reach_the_network() {
    let web = FakeServer::start(|_| async { response(200, "{}") }).await;
    let uploader = uploader(&web.url);
    let mut expired = grant().await;
    expired.grant.expires_at = 1;
    assert_eq!(
        uploader.export(&expired.grant, &empty_payload()).await,
        Err(ExportError::Expired)
    );
    let oversized = json!({"oversized": "x".repeat(otlp::MAX_PAYLOAD_BYTES)});
    assert_eq!(
        Payload::encode(&[oversized]).err(),
        Some(ExportError::Payload)
    );
    assert_eq!(web.calls(), 0);
}

fn record_bytes(context: &DeliveryContext, facts: InferenceFacts) -> usize {
    serde_json::to_vec(&mapping::span(facts, &context.generation))
        .unwrap()
        .len()
        + context.grant.access_token.expose_secret().len()
        + context.grant.project_id.as_str().len()
}

fn exported_spans(payload: &Value) -> usize {
    payload["resourceSpans"][0]["scopeSpans"][0]["spans"]
        .as_array()
        .unwrap()
        .len()
}

#[tokio::test]
async fn records_of_one_project_share_an_upload_with_the_latest_expiring_grant() {
    let observed = Arc::new(Mutex::new(Vec::new()));
    let received = observed.clone();
    let web = FakeServer::start(move |request| {
        let received = received.clone();
        async move {
            let authorization = request.headers()["authorization"]
                .to_str()
                .unwrap()
                .to_owned();
            let bytes = to_bytes(request.into_body(), 64 * 1024).await.unwrap();
            let payload = upload_json(&bytes);
            received
                .lock()
                .unwrap()
                .push((authorization, exported_spans(&payload)));
            response(200, "{}")
        }
    })
    .await;
    let telemetry = Telemetry::with_uploader(
        uploader(&web.url),
        2,
        DEFAULT_RETAINED_BYTES,
        BatchPolicy::default(),
        fast_retry(),
    );
    for (token, extra_seconds) in [("token-a", 0), ("token-b", 60), ("token-c", 30)] {
        let mut context = grant().await;
        context.grant.access_token = token.into();
        context.grant.expires_at += extra_seconds;
        telemetry.record(context, facts("project-1"));
    }
    telemetry
        .shutdown(Instant::now() + Duration::from_secs(2))
        .await;
    assert_eq!(
        *observed.lock().unwrap(),
        vec![("Bearer token-b".to_owned(), 3)]
    );
    assert_eq!(telemetry.0.stats.accepted.load(Ordering::Relaxed), 3);
}

fn span_projects(payload: &Value) -> Vec<String> {
    payload["resourceSpans"][0]["scopeSpans"][0]["spans"]
        .as_array()
        .unwrap()
        .iter()
        .map(|span| {
            let metadata = span["attributes"]
                .as_array()
                .unwrap()
                .iter()
                .find(|attribute| attribute["key"] == "langfuse.observation.metadata")
                .unwrap();
            let metadata: Value =
                serde_json::from_str(metadata["value"]["stringValue"].as_str().unwrap()).unwrap();
            metadata["langfuse.gateway.api_key.id"]
                .as_str()
                .unwrap()
                .to_owned()
        })
        .collect()
}

#[tokio::test]
async fn interleaved_projects_never_share_an_upload_or_a_grant() {
    let observed = Arc::new(Mutex::new(Vec::new()));
    let received = observed.clone();
    let web = FakeServer::start(move |request| {
        let received = received.clone();
        async move {
            let authorization = request.headers()["authorization"]
                .to_str()
                .unwrap()
                .to_owned();
            let bytes = to_bytes(request.into_body(), 64 * 1024).await.unwrap();
            let payload = upload_json(&bytes);
            received
                .lock()
                .unwrap()
                .push((authorization, span_projects(&payload)));
            response(200, "{}")
        }
    })
    .await;
    let telemetry = Telemetry::with_uploader(
        uploader(&web.url),
        2,
        DEFAULT_RETAINED_BYTES,
        BatchPolicy {
            max_records: 3,
            ..BatchPolicy::default()
        },
        fast_retry(),
    );
    // Later records carry later-expiring grants, so each batch adopts a new grant
    // while the other project's batch is open.
    for round in 0..4u64 {
        for project in ["project-a", "project-b"] {
            let mut context = grant().await;
            context.grant.project_id = project.into();
            context.grant.access_token = format!("{project}-token-{round}").into();
            context.grant.expires_at += round * 10;
            telemetry.record(context, facts(project));
        }
    }
    telemetry
        .shutdown(Instant::now() + Duration::from_secs(2))
        .await;
    let mut uploads = observed.lock().unwrap().clone();
    uploads.sort();
    let spans = |project: &str, count| vec![project.to_owned(); count];
    assert_eq!(
        uploads,
        vec![
            ("Bearer project-a-token-2".into(), spans("project-a", 3)),
            ("Bearer project-a-token-3".into(), spans("project-a", 1)),
            ("Bearer project-b-token-2".into(), spans("project-b", 3)),
            ("Bearer project-b-token-3".into(), spans("project-b", 1)),
        ]
    );
    assert_eq!(telemetry.0.stats.accepted.load(Ordering::Relaxed), 8);
}

#[tokio::test]
async fn open_batches_upload_once_their_linger_elapses() {
    let web = FakeServer::start(|_| async { response(200, "{}") }).await;
    let telemetry = Telemetry::with_uploader(
        uploader(&web.url),
        1,
        DEFAULT_RETAINED_BYTES,
        BatchPolicy {
            linger: Duration::from_millis(20),
            ..BatchPolicy::default()
        },
        fast_retry(),
    );
    telemetry.record(grant().await, facts("project-1"));
    tokio::time::timeout(Duration::from_secs(2), async {
        while telemetry.0.stats.accepted.load(Ordering::Relaxed) == 0 {
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
    })
    .await
    .unwrap();
    assert_eq!(web.calls(), 1);
    telemetry
        .shutdown(Instant::now() + Duration::from_secs(2))
        .await;
    assert_eq!(web.calls(), 1);
}

async fn deliver_three_records(web: &FakeServer) -> Telemetry {
    let telemetry = Telemetry::with_uploader(
        uploader(&web.url),
        1,
        DEFAULT_RETAINED_BYTES,
        BatchPolicy::default(),
        fast_retry(),
    );
    for _ in 0..3 {
        telemetry.record(grant().await, facts("project-1"));
    }
    telemetry
        .shutdown(Instant::now() + Duration::from_secs(2))
        .await;
    telemetry
}

#[tokio::test]
async fn transient_failures_resend_the_identical_batch_until_accepted() {
    let bodies = Arc::new(Mutex::new(Vec::new()));
    let received = bodies.clone();
    let web = FakeServer::start(move |request| {
        let received = received.clone();
        async move {
            let bytes = to_bytes(request.into_body(), 64 * 1024).await.unwrap();
            let mut received = received.lock().unwrap();
            received.push(bytes);
            if received.len() == 1 {
                response(503, "{}")
            } else {
                response(200, "{}")
            }
        }
    })
    .await;
    let telemetry = deliver_three_records(&web).await;
    assert_eq!(web.calls(), 2);
    let bodies = bodies.lock().unwrap();
    assert_eq!(bodies[0], bodies[1]);
    assert_eq!(telemetry.0.stats.accepted.load(Ordering::Relaxed), 3);
    assert_eq!(telemetry.0.stats.failed.load(Ordering::Relaxed), 0);
    assert_eq!(
        telemetry.0.retained.available_permits(),
        DEFAULT_RETAINED_BYTES
    );
}

#[tokio::test]
async fn batches_that_keep_failing_count_every_record_once_after_the_last_attempt() {
    let web = FakeServer::start(|_| async { response(500, "{}") }).await;
    let telemetry = deliver_three_records(&web).await;
    assert_eq!(web.calls(), 3);
    assert_eq!(telemetry.0.stats.failed.load(Ordering::Relaxed), 3);
    assert_eq!(telemetry.0.stats.accepted.load(Ordering::Relaxed), 0);
    assert_eq!(
        telemetry.0.retained.available_permits(),
        DEFAULT_RETAINED_BYTES
    );
}

#[tokio::test]
async fn permanent_rejections_are_not_retried() {
    let web = FakeServer::start(|_| async { response(400, "{}") }).await;
    let telemetry = deliver_three_records(&web).await;
    assert_eq!(web.calls(), 1);
    assert_eq!(telemetry.0.stats.failed.load(Ordering::Relaxed), 3);
}

#[tokio::test]
async fn shutdown_deadline_cuts_retry_backoff_short() {
    let web = FakeServer::start(|_| async { response(503, "{}") }).await;
    let telemetry = Telemetry::with_uploader(
        uploader(&web.url),
        1,
        DEFAULT_RETAINED_BYTES,
        BatchPolicy::default(),
        RetryPolicy {
            max_attempts: 3,
            base_delay: Duration::from_secs(60),
            max_delay: Duration::from_secs(60),
        },
    );
    telemetry.record(grant().await, facts("project-1"));
    telemetry
        .shutdown(Instant::now() + Duration::from_millis(200))
        .await;
    assert_eq!(web.calls(), 1);
    assert_eq!(telemetry.0.stats.dropped.load(Ordering::Relaxed), 1);
    assert_eq!(telemetry.0.stats.failed.load(Ordering::Relaxed), 0);
    assert_eq!(
        telemetry.0.retained.available_permits(),
        DEFAULT_RETAINED_BYTES
    );
}

#[tokio::test]
async fn shutdown_deadline_bounds_hanging_delivery_and_closes_admission() {
    let started = Arc::new(Notify::new());
    let received = started.clone();
    let web = FakeServer::start(move |_| {
        let received = received.clone();
        async move {
            received.notify_one();
            std::future::pending::<()>().await;
            response(200, "{}")
        }
    })
    .await;
    let telemetry = Telemetry::with_uploader(
        uploader(&web.url),
        1,
        DEFAULT_RETAINED_BYTES,
        BatchPolicy {
            max_records: 1,
            ..BatchPolicy::default()
        },
        fast_retry(),
    );
    telemetry.record(grant().await, facts("project-1"));
    tokio::time::timeout(Duration::from_secs(2), started.notified())
        .await
        .unwrap();
    // Waits for the only upload slot behind the hanging upload.
    telemetry.record(grant().await, facts("project-2"));
    assert_eq!(telemetry.0.stats.dropped.load(Ordering::Relaxed), 0);
    telemetry.shutdown(Instant::now()).await;
    assert_eq!(telemetry.0.stats.dropped.load(Ordering::Relaxed), 2);
    assert_eq!(
        telemetry.0.retained.available_permits(),
        DEFAULT_RETAINED_BYTES
    );
    telemetry.record(grant().await, facts("project-1"));
    assert_eq!(telemetry.0.stats.dropped.load(Ordering::Relaxed), 3);
    assert_eq!(web.calls(), 1);
}

#[tokio::test]
async fn retained_byte_budget_is_released_after_successful_drain() {
    let started = Arc::new(Notify::new());
    let release = Arc::new(Notify::new());
    let received = started.clone();
    let gate = release.clone();
    let web = FakeServer::start(move |_| {
        let received = received.clone();
        let gate = gate.clone();
        async move {
            received.notify_one();
            gate.notified().await;
            response(200, "{}")
        }
    })
    .await;
    let grant = grant().await;
    let budget = record_bytes(&grant, facts("project-1"));
    let telemetry = Telemetry::with_uploader(
        uploader(&web.url),
        2,
        budget,
        BatchPolicy {
            max_records: 1,
            ..BatchPolicy::default()
        },
        fast_retry(),
    );
    telemetry.record(grant, facts("project-1"));
    tokio::time::timeout(Duration::from_secs(2), started.notified())
        .await
        .unwrap();
    assert_eq!(telemetry.0.retained.available_permits(), 0);
    let second = DeliveryContext::from_resolved(
        &resolved_request_context("provider-secret").await,
        &HeaderMap::new(),
        None,
    )
    .unwrap();
    telemetry.record(second, facts("project-1"));
    assert_eq!(telemetry.0.stats.dropped.load(Ordering::Relaxed), 1);
    release.notify_one();
    telemetry
        .shutdown(Instant::now() + Duration::from_secs(2))
        .await;
    assert_eq!(telemetry.0.retained.available_permits(), budget);
    assert_eq!(telemetry.0.stats.accepted.load(Ordering::Relaxed), 1);
    assert_eq!(web.calls(), 1);
}

#[tokio::test]
async fn full_input_at_capture_limit_is_uploaded() {
    let web = FakeServer::start(|_| async { response(200, "{}") }).await;
    let telemetry = Telemetry::with_uploader(
        uploader(&web.url),
        1,
        DEFAULT_RETAINED_BYTES,
        BatchPolicy::default(),
        fast_retry(),
    );
    let mut large = facts("project-1");
    large.metadata["ingestion_mode"] = json!("full");
    let quotes = (crate::capture::MAX_INPUT_CAPTURE_BYTES - 16) / 2;
    let input = json!({"input": "\"".repeat(quotes)});
    assert!(input.to_string().len() <= crate::capture::MAX_INPUT_CAPTURE_BYTES);
    large.inference.input = serde_json::value::to_raw_value(&input).ok();
    large.inference.output = Some(json!([
        "x".repeat(crate::capture::MAX_OUTPUT_CAPTURE_BYTES - 16)
    ]));
    telemetry.record(grant().await, large);
    telemetry
        .shutdown(Instant::now() + Duration::from_secs(5))
        .await;
    assert_eq!(telemetry.0.stats.dropped.load(Ordering::Relaxed), 0);
    assert_eq!(telemetry.0.stats.accepted.load(Ordering::Relaxed), 1);
    assert_eq!(web.calls(), 1);
}

#[tokio::test]
async fn input_that_does_not_fit_is_omitted_instead_of_dropping_the_generation() {
    let input_size = crate::capture::MAX_INPUT_CAPTURE_BYTES - 16;
    // The configured buffer minimum is smaller than a record carrying this input.
    for (buffer, held, reason) in [
        (4 * 1024 * 1024, 0, "record_limit"),
        (
            DEFAULT_RETAINED_BYTES,
            DEFAULT_RETAINED_BYTES - 1024 * 1024,
            "telemetry_buffer",
        ),
    ] {
        let received = Arc::new(Mutex::new(Vec::new()));
        let sink = received.clone();
        let web = FakeServer::start(move |request| {
            let sink = sink.clone();
            async move {
                let bytes = to_bytes(request.into_body(), usize::MAX).await.unwrap();
                let payload = upload_json(&bytes);
                let attributes: Map<String, Value> =
                    payload["resourceSpans"][0]["scopeSpans"][0]["spans"][0]["attributes"]
                        .as_array()
                        .unwrap()
                        .iter()
                        .map(|attribute| {
                            (
                                attribute["key"].as_str().unwrap().to_owned(),
                                attribute["value"]["stringValue"].clone(),
                            )
                        })
                        .collect();
                sink.lock().unwrap().push(attributes);
                response(200, "{}")
            }
        })
        .await;
        let telemetry = Telemetry::with_uploader(
            uploader(&web.url),
            1,
            buffer,
            BatchPolicy::default(),
            fast_retry(),
        );
        let held = (held > 0).then(|| {
            telemetry
                .0
                .retained
                .clone()
                .try_acquire_many_owned(u32::try_from(held).unwrap())
                .unwrap()
        });
        let mut large = facts("project-1");
        large.metadata["ingestion_mode"] = json!("full");
        large.inference.input = serde_json::value::to_raw_value(&"x".repeat(input_size)).ok();
        large.inference.output = Some(json!(["output-canary"]));
        telemetry.record(grant().await, large);
        drop(held);
        telemetry
            .shutdown(Instant::now() + Duration::from_secs(5))
            .await;
        assert_eq!(
            telemetry.0.stats.dropped.load(Ordering::Relaxed),
            0,
            "{reason}"
        );
        assert_eq!(
            telemetry.0.stats.accepted.load(Ordering::Relaxed),
            1,
            "{reason}"
        );
        let received = received.lock().unwrap();
        let attributes = &received[0];
        assert!(!attributes.contains_key("langfuse.observation.input"));
        assert!(
            attributes["langfuse.observation.output"]
                .as_str()
                .unwrap()
                .contains("output-canary")
        );
        let metadata: Value = serde_json::from_str(
            attributes["langfuse.observation.metadata"]
                .as_str()
                .unwrap(),
        )
        .unwrap();
        assert_eq!(metadata["langfuse.gateway.request.input_omitted"], reason);
    }
}

#[tokio::test]
async fn content_that_does_not_fit_leaves_a_usage_only_generation() {
    for (buffer, held, reason) in [
        (512 * 1024, 0, "record_limit"),
        (
            DEFAULT_RETAINED_BYTES,
            DEFAULT_RETAINED_BYTES - 1024 * 1024,
            "telemetry_buffer",
        ),
    ] {
        let received = Arc::new(Mutex::new(Vec::new()));
        let sink = received.clone();
        let web = FakeServer::start(move |request| {
            let sink = sink.clone();
            async move {
                let bytes = to_bytes(request.into_body(), usize::MAX).await.unwrap();
                let payload = upload_json(&bytes);
                let attributes: Map<String, Value> =
                    payload["resourceSpans"][0]["scopeSpans"][0]["spans"][0]["attributes"]
                        .as_array()
                        .unwrap()
                        .iter()
                        .map(|attribute| {
                            (
                                attribute["key"].as_str().unwrap().to_owned(),
                                attribute["value"]["stringValue"].clone(),
                            )
                        })
                        .collect();
                sink.lock().unwrap().push(attributes);
                response(200, "{}")
            }
        })
        .await;
        let telemetry = Telemetry::with_uploader(
            uploader(&web.url),
            1,
            buffer,
            BatchPolicy::default(),
            fast_retry(),
        );
        let held = (held > 0).then(|| {
            telemetry
                .0
                .retained
                .clone()
                .try_acquire_many_owned(u32::try_from(held).unwrap())
                .unwrap()
        });
        let mut large = facts("project-1");
        large.metadata["ingestion_mode"] = json!("full");
        large.inference.input = serde_json::value::to_raw_value(
            &"x".repeat(crate::capture::MAX_INPUT_CAPTURE_BYTES - 16),
        )
        .ok();
        large.inference.output = Some(json!([
            "x".repeat(crate::capture::MAX_OUTPUT_CAPTURE_BYTES - 16)
        ]));
        large.inference.usage_details =
            Some(json!({"input_tokens": 10, "output_tokens": 5, "total_tokens": 15}));
        telemetry.record(grant().await, large);
        drop(held);
        telemetry
            .shutdown(Instant::now() + Duration::from_secs(5))
            .await;
        assert_eq!(
            telemetry.0.stats.dropped.load(Ordering::Relaxed),
            0,
            "{reason}"
        );
        let received = received.lock().unwrap();
        let attributes = &received[0];
        assert!(!attributes.contains_key("langfuse.observation.input"));
        assert!(!attributes.contains_key("langfuse.observation.output"));
        assert!(attributes.contains_key("langfuse.observation.usage_details"));
        let metadata: Value = serde_json::from_str(
            attributes["langfuse.observation.metadata"]
                .as_str()
                .unwrap(),
        )
        .unwrap();
        assert_eq!(metadata["langfuse.gateway.response.output_omitted"], reason);
    }
}

#[tokio::test]
async fn oversized_records_are_dropped_before_admission() {
    let web = FakeServer::start(|_| async { response(200, "{}") }).await;
    let telemetry = Telemetry::with_uploader(
        uploader(&web.url),
        1,
        DEFAULT_RETAINED_BYTES,
        BatchPolicy::default(),
        fast_retry(),
    );
    let mut oversized = facts("project-1");
    oversized.metadata["key_metadata"] = json!({"oversized": "x".repeat(MAX_RECORD_BYTES)});
    telemetry.record(grant().await, oversized);
    assert_eq!(telemetry.0.stats.dropped.load(Ordering::Relaxed), 1);
    assert_eq!(
        telemetry.0.retained.available_permits(),
        DEFAULT_RETAINED_BYTES
    );
    telemetry
        .shutdown(Instant::now() + Duration::from_secs(2))
        .await;
    assert_eq!(web.calls(), 0);
}
