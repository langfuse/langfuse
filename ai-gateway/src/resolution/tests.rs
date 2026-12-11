use super::*;
use axum::{
    Router,
    body::{Body, to_bytes},
    http::{Request, Response, StatusCode, header},
    routing::any,
};
use futures_util::{StreamExt, stream};
use serde_json::{Value, json};
use std::{
    convert::Infallible,
    future::Future,
    sync::{
        Arc,
        atomic::{AtomicUsize, Ordering},
    },
};
use tokio::{net::TcpListener, task::JoinHandle};

use crate::test_support::ingestion_token;

const NOW: u64 = 1_800_000_000;
const NOW_TIME: Duration = Duration::from_secs(NOW);
const SERVICE_KEY: &str = "gateway-web-test-secret-not-for-production";
const GATEWAY_KEY: &str = "gw_test_alice";
const REQUEST_ID: &str = "0b0c3b5e-6d7a-4f1e-9c2d-8a1b2c3d4e5f";

struct FakeWeb {
    url: String,
    calls: Arc<AtomicUsize>,
    task: JoinHandle<()>,
}

impl Drop for FakeWeb {
    fn drop(&mut self) {
        self.task.abort();
    }
}

impl FakeWeb {
    async fn start<F, Fut>(handler: F) -> Self
    where
        F: Fn(Request<Body>) -> Fut + Clone + Send + Sync + 'static,
        Fut: Future<Output = Response<Body>> + Send + 'static,
    {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let calls = Arc::new(AtomicUsize::new(0));
        let count = calls.clone();
        let app = Router::new().fallback(any(move |request| {
            count.fetch_add(1, Ordering::SeqCst);
            handler(request)
        }));
        let task = tokio::spawn(async move {
            axum::serve(listener, app).await.unwrap();
        });
        Self { url, calls, task }
    }

    fn control_plane(&self) -> ControlPlaneClient {
        self.control_plane_with_resolve_limits(Duration::from_secs(2), 256 * 1024)
    }

    fn control_plane_with_resolve_limits(
        &self,
        timeout: Duration,
        max_response_bytes: usize,
    ) -> ControlPlaneClient {
        let mut config = ControlPlaneConfig::new(&self.url, SERVICE_KEY).unwrap();
        config.resolve_limits = ControlPlaneLimits {
            timeout,
            max_response_bytes,
        };
        ControlPlaneClient::new(config).unwrap()
    }

    fn calls(&self) -> usize {
        self.calls.load(Ordering::SeqCst)
    }
}

#[expect(
    clippy::needless_pass_by_value,
    reason = "Response fixtures consume their JSON values, including inline json! expressions"
)]
fn response(value: Value) -> Response<Body> {
    Response::builder()
        .header(CONTENT_TYPE, "application/json")
        .body(Body::from(value.to_string()))
        .unwrap()
}

fn success(project: &str, provider_token: &str) -> Value {
    json!({
        "version": 1,
        "connection": {
            "id": "connection-1",
            "name": "Primary OpenAI",
            "provider": "openai",
            "provider_model": "gpt-4.1",
            "api_format": "openai.responses",
            "base_url": "https://api.openai.com/v1",
            "auth": {"type": "Bearer", "token": provider_token},
            "extra_headers": {}
        },
        "attribution": {
            "organization_id": "org-1",
            "project_id": project,
            "key_id": "key-1",
            "user_id": "user-1",
            "key_metadata": {"customer": "private-customer-label", "enabled": true, "number": 42},
            "provider_connection_id": "connection-1"
        },
        "ingestion_mode": "usage",
        "ingestion": {"access_token": ingestion_token("org-1", project), "token_type": "Bearer", "expires_at": NOW + 300}
    })
}

#[tokio::test]
async fn signs_the_exact_key_and_sends_api_format_and_model() {
    let web = FakeWeb::start(|request| async move {
        assert_eq!(request.method(), "POST");
        assert_eq!(request.uri(), "/api/internal/ai-gateway/v1/resolve");
        assert_eq!(request.headers()[AUTHORIZATION], "Bearer gw_test_alice");
        assert_eq!(request.headers()[CONTENT_TYPE], "application/json");
        assert_eq!(request.headers()["langfuse-gateway-request-id"], REQUEST_ID);
        assert_eq!(request.headers()["langfuse-gateway-resolve-version"], "3");
        assert_eq!(request.headers()["langfuse-gateway-authorization"],
            "HMAC timestamp=1800000000,signature=e104b6baa50d9b766b036e27876683aa1f4bff7f31bb6af66dce6b636a53b2bd");
        assert_eq!(to_bytes(request.into_body(), 1024).await.unwrap(),
            r#"{"apiFormat":"openai.responses","model":"primary:gpt-4.1","requestBytes":0}"#);
        response(success("project-1", "private-provider-token"))
    }).await;

    let context = web
        .control_plane()
        .resolve_at(
            GATEWAY_KEY,
            ApiFormat::OpenAiResponses,
            "primary:gpt-4.1",
            0,
            NOW_TIME,
            REQUEST_ID,
        )
        .await
        .unwrap();
    assert_eq!(context.connection().id(), "connection-1");
    assert_eq!(context.connection().name(), Some("Primary OpenAI"));
    assert_eq!(context.connection().provider(), Provider::OpenAi);
    assert_eq!(context.connection().provider().as_str(), "openai");
    assert_eq!(context.connection().provider_model(), "gpt-4.1");
    assert!(matches!(
        context.connection().credential(),
        ProviderCredential::Bearer("private-provider-token")
    ));
    assert_eq!(
        context.attribution().project_id().map(ProjectId::as_str),
        Some("project-1")
    );
    assert_eq!(
        context.attribution().provider_connection_id(),
        "connection-1"
    );
    assert_eq!(context.attribution().user_id(), Some("user-1"));
    assert_eq!(
        context.ingestion().unwrap().access_token().expose_secret(),
        ingestion_token("org-1", "project-1")
    );
    let debug = format!("{context:?}");
    for sensitive in [
        SERVICE_KEY,
        GATEWAY_KEY,
        "private-provider-token",
        "private-ingestion-token",
        "private-customer-label",
    ] {
        assert!(
            !debug.contains(sensitive),
            "execution context leaked a secret"
        );
    }
    assert_eq!(web.calls(), 1);
}

#[tokio::test]
async fn fetches_models_from_the_control_plane() {
    let web = FakeWeb::start(|request| async move {
        assert_eq!(request.method(), "GET");
        assert_eq!(
            request.uri(),
            "/api/internal/ai-gateway/v1/models?api_format=openai.responses"
        );
        assert_eq!(request.headers()[AUTHORIZATION], "Bearer gw_test_alice");
        assert!(
            request
                .headers()
                .contains_key("langfuse-gateway-authorization")
        );
        assert_eq!(request.headers()["langfuse-gateway-request-id"], REQUEST_ID);
        assert!(
            to_bytes(request.into_body(), 1024)
                .await
                .unwrap()
                .is_empty()
        );
        response(json!({
            "data": [{
                "id": "Primary OpenAI:gpt-4.1",
                "provider": "OPENAI"
            }]
        }))
    })
    .await;

    let body = web
        .control_plane()
        .models(
            GATEWAY_KEY,
            ApiFormat::OpenAiResponses,
            REQUEST_ID,
            &mut |_| Ok(()),
        )
        .await
        .unwrap();
    assert_eq!(
        serde_json::from_slice::<Value>(&body).unwrap()["data"][0]["id"],
        "Primary OpenAI:gpt-4.1"
    );
}

#[tokio::test]
async fn reports_reached_spend_limits_to_the_control_plane() {
    let web = FakeWeb::start(|request| async move {
        assert_eq!(request.method(), "POST");
        assert_eq!(
            request.uri(),
            "/api/internal/ai-gateway/v1/spend-limit-alerts"
        );
        assert_eq!(request.headers()[AUTHORIZATION], "Bearer gw_test_alice");
        assert!(
            request
                .headers()
                .contains_key("langfuse-gateway-authorization")
        );
        assert_eq!(request.headers()["langfuse-gateway-request-id"], REQUEST_ID);
        assert_eq!(
            to_bytes(request.into_body(), 1024).await.unwrap(),
            concat!(
                r#"{"limits":[{"countingStartedAt":1700000000123,"limitId":"limit-1","windowStart":1767225600000},"#,
                r#"{"countingStartedAt":1700000000456,"limitId":"limit-2","thresholdPercent":85,"windowStart":1767225600000}]}"#
            )
        );
        response(json!({}))
    })
    .await;

    web.control_plane()
        .report_spend_limits_reached(
            GATEWAY_KEY,
            &[
                ReachedSpendLimit {
                    limit_id: "limit-1",
                    counting_started_at: 1_700_000_000_123,
                    window_start: 1_767_225_600_000,
                    threshold_percent: None,
                },
                ReachedSpendLimit {
                    limit_id: "limit-2",
                    counting_started_at: 1_700_000_000_456,
                    window_start: 1_767_225_600_000,
                    threshold_percent: Some(85),
                },
            ],
            REQUEST_ID,
        )
        .await
        .unwrap();
    assert_eq!(web.calls(), 1);
}

#[tokio::test]
async fn reads_a_total_limit_recorded_spend_from_the_control_plane() {
    let web = FakeWeb::start(|request| async move {
        assert_eq!(request.method(), "POST");
        assert_eq!(request.uri(), "/api/internal/ai-gateway/v1/spend-limit-usage");
        assert_eq!(request.headers()[AUTHORIZATION], "Bearer gw_test_alice");
        assert!(
            request
                .headers()
                .contains_key("langfuse-gateway-authorization")
        );
        assert_eq!(
            to_bytes(request.into_body(), 1024).await.unwrap(),
            r#"{"apiFormat":"openai.responses","countingStartedAt":1700000000123,"limitId":"limit-1"}"#
        );
        response(json!({ "spentUsd": 12.5 }))
    })
    .await;

    let spent = web
        .control_plane()
        .spend_limit_usage(
            GATEWAY_KEY,
            ApiFormat::OpenAiResponses,
            "limit-1",
            1_700_000_000_123,
            REQUEST_ID,
        )
        .await
        .unwrap();
    assert!((spent - 12.5).abs() < f64::EPSILON);
}

#[tokio::test]
async fn retries_reading_recorded_spend_once_after_web_fails() {
    let attempts = Arc::new(AtomicUsize::new(0));
    let seen = attempts.clone();
    let web = FakeWeb::start(move |_| {
        let attempt = seen.fetch_add(1, Ordering::SeqCst);
        async move {
            if attempt == 0 {
                Response::builder()
                    .status(StatusCode::SERVICE_UNAVAILABLE)
                    .body(Body::empty())
                    .unwrap()
            } else {
                response(json!({ "spentUsd": 3.0 }))
            }
        }
    })
    .await;
    let spent = web
        .control_plane()
        .spend_limit_usage(
            GATEWAY_KEY,
            ApiFormat::OpenAiResponses,
            "limit-1",
            1_700_000_000_123,
            REQUEST_ID,
        )
        .await
        .unwrap();

    assert!((spent - 3.0).abs() < f64::EPSILON);
    assert_eq!(web.calls(), 2);

    let web = FakeWeb::start(|_| async {
        Response::builder()
            .status(StatusCode::NOT_FOUND)
            .body(Body::empty())
            .unwrap()
    })
    .await;
    assert_eq!(
        web.control_plane()
            .spend_limit_usage(
                GATEWAY_KEY,
                ApiFormat::OpenAiResponses,
                "limit-1",
                1_700_000_000_123,
                REQUEST_ID,
            )
            .await
            .unwrap_err(),
        ResolutionError::NoRoute
    );
    assert_eq!(web.calls(), 1, "a rejection is not retried");
}

#[tokio::test]
async fn model_catalogs_have_a_larger_response_limit_than_resolution() {
    let body = "x".repeat(300 * 1024);
    let web = FakeWeb::start(move |_| {
        let body = body.clone();
        async move { Response::new(Body::from(body)) }
    })
    .await;
    let control_plane = web.control_plane();

    let resolution = control_plane
        .resolve_at(
            GATEWAY_KEY,
            ApiFormat::OpenAiResponses,
            "primary:gpt-4.1",
            0,
            NOW_TIME,
            REQUEST_ID,
        )
        .await;
    assert!(matches!(resolution, Err(ResolutionError::ResponseTooLarge)));

    let models = control_plane
        .models(
            GATEWAY_KEY,
            ApiFormat::OpenAiResponses,
            REQUEST_ID,
            &mut |_| Ok(()),
        )
        .await
        .unwrap();
    assert_eq!(models.len(), 300 * 1024);
}

#[tokio::test]
async fn denied_and_failed_resolutions_are_classified_without_retries_or_body_leaks() {
    for status in [400, 401, 403, 404, 429, 500, 503, 504] {
        let web = FakeWeb::start(move |_| async move {
            Response::builder()
                .status(status)
                .body(Body::from("private-upstream-error"))
                .unwrap()
        })
        .await;
        let error = web
            .control_plane()
            .resolve_at(
                GATEWAY_KEY,
                ApiFormat::OpenAiResponses,
                "primary:gpt-4.1",
                0,
                NOW_TIME,
                REQUEST_ID,
            )
            .await
            .unwrap_err();
        assert!(match status {
            400 => matches!(error, ResolutionError::InvalidRequest),
            401 => matches!(error, ResolutionError::Authentication),
            403 => matches!(error, ResolutionError::Forbidden),
            404 => matches!(error, ResolutionError::NoRoute),
            _ => matches!(error, ResolutionError::Unavailable),
        });
        assert!(!format!("{error:?} {error}").contains("private-upstream-error"));
        assert_eq!(web.calls(), 1);
    }
}

async fn resolve_against(web: &FakeWeb) -> Result<ResolvedRequestContext, ResolutionError> {
    web.control_plane()
        .resolve_at(
            GATEWAY_KEY,
            ApiFormat::OpenAiResponses,
            "primary:gpt-4.1",
            0,
            NOW_TIME,
            REQUEST_ID,
        )
        .await
}

#[tokio::test]
async fn retries_a_bad_gateway_once_and_then_gives_up() {
    let attempts = Arc::new(AtomicUsize::new(0));
    let seen = attempts.clone();
    let web = FakeWeb::start(move |_| {
        let attempt = seen.fetch_add(1, Ordering::SeqCst);
        async move {
            if attempt == 0 {
                Response::builder()
                    .status(StatusCode::BAD_GATEWAY)
                    .body(Body::empty())
                    .unwrap()
            } else {
                response(success("project-1", "private-provider-token"))
            }
        }
    })
    .await;
    let context = resolve_against(&web).await.unwrap();
    assert_eq!(context.connection().id(), "connection-1");
    assert_eq!(web.calls(), 2);

    let web = FakeWeb::start(|_| async {
        Response::builder()
            .status(StatusCode::BAD_GATEWAY)
            .body(Body::empty())
            .unwrap()
    })
    .await;
    assert_eq!(
        resolve_against(&web).await.unwrap_err(),
        ResolutionError::Unavailable
    );
    assert_eq!(web.calls(), 2);
}

#[tokio::test]
async fn retries_once_when_web_closes_the_connection_without_answering() {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let connections = Arc::new(AtomicUsize::new(0));
    let accepted = connections.clone();
    let body = success("project-1", "private-provider-token").to_string();
    let server = tokio::spawn(async move {
        loop {
            let (mut socket, _) = listener.accept().await.unwrap();
            let connection = accepted.fetch_add(1, Ordering::SeqCst);
            let mut request = vec![0; 16 * 1024];
            let _ = socket.read(&mut request).await.unwrap();
            if connection == 0 {
                continue;
            }
            let reply = format!(
                "HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}",
                body.len()
            );
            socket.write_all(reply.as_bytes()).await.unwrap();
        }
    });
    let config = ControlPlaneConfig::new(&url, SERVICE_KEY).unwrap();
    let context = ControlPlaneClient::new(config)
        .unwrap()
        .resolve_at(
            GATEWAY_KEY,
            ApiFormat::OpenAiResponses,
            "primary:gpt-4.1",
            0,
            NOW_TIME,
            REQUEST_ID,
        )
        .await
        .unwrap();
    server.abort();
    assert_eq!(context.connection().id(), "connection-1");
    assert_eq!(connections.load(Ordering::SeqCst), 2);
}

#[tokio::test]
async fn timeouts_are_not_retried() {
    let web = FakeWeb::start(|_| async {
        tokio::time::sleep(Duration::from_secs(1)).await;
        response(success("project-1", "private-provider-token"))
    })
    .await;
    let error = web
        .control_plane_with_resolve_limits(Duration::from_millis(100), 256 * 1024)
        .resolve_at(
            GATEWAY_KEY,
            ApiFormat::OpenAiResponses,
            "primary:gpt-4.1",
            0,
            NOW_TIME,
            REQUEST_ID,
        )
        .await
        .unwrap_err();
    assert_eq!(error, ResolutionError::Timeout);
    assert_eq!(web.calls(), 1);
}

#[tokio::test]
async fn model_policy_rejections_are_distinct_from_other_forbidden_responses() {
    let web = FakeWeb::start(|_| async {
        Response::builder()
            .status(StatusCode::FORBIDDEN)
            .header("langfuse-gateway-error-code", "model_not_allowed")
            .body(Body::from("private-upstream-error"))
            .unwrap()
    })
    .await;

    let error = web
        .control_plane()
        .resolve_at(
            GATEWAY_KEY,
            ApiFormat::OpenAiResponses,
            "primary:gpt-4.1",
            0,
            NOW_TIME,
            REQUEST_ID,
        )
        .await
        .unwrap_err();

    assert!(matches!(error, ResolutionError::ModelNotAllowed));
    assert!(!format!("{error:?} {error}").contains("private-upstream-error"));
}

#[tokio::test]
async fn organization_rate_limits_carry_web_message_and_retry_after() {
    let web = FakeWeb::start(|_| async {
        Response::builder()
            .status(StatusCode::TOO_MANY_REQUESTS)
            .header("retry-after", "17")
            .header("langfuse-gateway-error-code", "rate_limit_exceeded")
            .body(Body::from(
                r#"{"error":"Langfuse AI Gateway rate limit exceeded: bytes","limit":"bytes","organizationId":"org-1"}"#,
            ))
            .unwrap()
    })
    .await;

    let error = web
        .control_plane()
        .resolve_at(
            GATEWAY_KEY,
            ApiFormat::OpenAiResponses,
            "primary:gpt-4.1",
            4096,
            NOW_TIME,
            REQUEST_ID,
        )
        .await
        .unwrap_err();

    let ResolutionError::RateLimited(limit) = error else {
        panic!("expected a rate limit, got {error:?}");
    };
    assert_eq!(limit.kind(), RateLimitKind::Bytes);
    assert_eq!(limit.retry_after_secs(), 17);
    assert_eq!(
        limit.message(),
        "Langfuse AI Gateway rate limit exceeded: bytes"
    );
    assert_eq!(limit.organization_id(), Some("org-1"));
    assert_eq!(web.calls(), 1);
}

#[tokio::test]
async fn unreadable_rate_limit_bodies_fall_back_to_a_langfuse_message() {
    let web = FakeWeb::start(|_| async {
        Response::builder()
            .status(StatusCode::TOO_MANY_REQUESTS)
            .header("langfuse-gateway-error-code", "rate_limit_exceeded")
            .body(Body::from("private-upstream-error"))
            .unwrap()
    })
    .await;

    let error = web
        .control_plane()
        .resolve_at(
            GATEWAY_KEY,
            ApiFormat::OpenAiResponses,
            "primary:gpt-4.1",
            0,
            NOW_TIME,
            REQUEST_ID,
        )
        .await
        .unwrap_err();

    let ResolutionError::RateLimited(limit) = error else {
        panic!("expected a rate limit, got {error:?}");
    };
    assert_eq!(limit.kind(), RateLimitKind::Requests);
    assert_eq!(limit.retry_after_secs(), 1);
    assert!(
        limit
            .message()
            .starts_with("Langfuse AI Gateway rate limit exceeded")
    );
    assert!(!limit.message().contains("private-upstream-error"));
}

/// A rejected gateway signature means the service keys disagree, which is the
/// gateway's fault, not the caller's.
#[tokio::test]
async fn rejected_gateway_signatures_are_configuration_errors() {
    let web = FakeWeb::start(|_| async {
        Response::builder()
            .status(StatusCode::UNAUTHORIZED)
            .header(
                "langfuse-gateway-error-code",
                "invalid_gateway_authorization",
            )
            .body(Body::empty())
            .unwrap()
    })
    .await;

    let error = web
        .control_plane()
        .resolve_at(
            GATEWAY_KEY,
            ApiFormat::OpenAiResponses,
            "primary:gpt-4.1",
            0,
            NOW_TIME,
            REQUEST_ID,
        )
        .await
        .unwrap_err();

    assert!(matches!(error, ResolutionError::Configuration));
}

#[tokio::test]
async fn never_follows_redirects_with_credentials() {
    let destination =
        FakeWeb::start(|_| async { response(success("project-1", "provider-token")) }).await;
    let location = destination.url.clone();
    let web = FakeWeb::start(move |_| {
        let location = location.clone();
        async move {
            Response::builder()
                .status(StatusCode::TEMPORARY_REDIRECT)
                .header(header::LOCATION, location)
                .body(Body::empty())
                .unwrap()
        }
    })
    .await;
    assert!(
        web.control_plane()
            .resolve_at(
                GATEWAY_KEY,
                ApiFormat::OpenAiResponses,
                "primary:gpt-4.1",
                0,
                NOW_TIME,
                REQUEST_ID
            )
            .await
            .is_err()
    );
    assert_eq!(web.calls(), 1);
    assert_eq!(destination.calls(), 0);
}

#[tokio::test]
async fn rejects_oversized_declared_and_chunked_responses() {
    for declared in [true, false] {
        let web = FakeWeb::start(move |_| async move {
            if declared {
                Response::builder()
                    .header(header::CONTENT_LENGTH, "4096")
                    .body(Body::from("x".repeat(4096)))
                    .unwrap()
            } else {
                let chunks =
                    stream::iter([Ok::<_, Infallible>(vec![b'x'; 80]), Ok(vec![b'y'; 80])]);
                Response::new(Body::from_stream(chunks))
            }
        })
        .await;
        let result = web
            .control_plane_with_resolve_limits(Duration::from_secs(2), 128)
            .resolve_at(
                GATEWAY_KEY,
                ApiFormat::OpenAiResponses,
                "primary:gpt-4.1",
                0,
                NOW_TIME,
                REQUEST_ID,
            )
            .await;
        assert!(matches!(result, Err(ResolutionError::ResponseTooLarge)));
        assert_eq!(web.calls(), 1);
    }
}

#[tokio::test]
async fn deadline_covers_response_headers_and_body() {
    for delay_headers in [true, false] {
        let web = FakeWeb::start(move |_| async move {
            if delay_headers {
                tokio::time::sleep(Duration::from_secs(1)).await;
                response(success("project-1", "provider-token"))
            } else {
                let first = stream::iter([Ok::<_, Infallible>("{")]);
                let rest = stream::once(async {
                    tokio::time::sleep(Duration::from_secs(1)).await;
                    Ok::<_, Infallible>("}")
                });
                Response::new(Body::from_stream(first.chain(rest)))
            }
        })
        .await;
        let result = tokio::time::timeout(
            Duration::from_millis(500),
            web.control_plane_with_resolve_limits(Duration::from_millis(30), 256 * 1024)
                .resolve_at(
                    GATEWAY_KEY,
                    ApiFormat::OpenAiResponses,
                    "primary:gpt-4.1",
                    0,
                    NOW_TIME,
                    REQUEST_ID,
                ),
        )
        .await
        .expect("resolver must enforce its deadline");
        assert!(matches!(result, Err(ResolutionError::Timeout)));
        assert_eq!(web.calls(), 1);
    }
}

#[tokio::test]
async fn malformed_credentials_never_reach_web() {
    let web = FakeWeb::start(|_| async { response(success("project-1", "provider-token")) }).await;
    for key in ["", "has space", "has\r\nheader", "has\ttab"] {
        let result = web
            .control_plane()
            .resolve_at(
                key,
                ApiFormat::OpenAiResponses,
                "primary:gpt-4.1",
                0,
                NOW_TIME,
                REQUEST_ID,
            )
            .await;
        assert!(matches!(result, Err(ResolutionError::InvalidCredential)));
    }
    assert_eq!(web.calls(), 0);
}

#[tokio::test]
async fn rejects_a_grant_that_expires_while_resolving_across_a_second_boundary() {
    let web = FakeWeb::start(|_| async {
        tokio::time::sleep(Duration::from_millis(150)).await;
        let mut body = success("project-1", "provider-token");
        body["ingestion"]["expires_at"] = json!(NOW + 1);
        response(body)
    })
    .await;
    let result = web
        .control_plane()
        .resolve_at(
            GATEWAY_KEY,
            ApiFormat::OpenAiResponses,
            "primary:gpt-4.1",
            0,
            NOW_TIME + Duration::from_millis(900),
            REQUEST_ID,
        )
        .await;
    assert!(matches!(result, Err(ResolutionError::InvalidResponse)));
}

#[tokio::test]
async fn concurrent_resolutions_keep_credentials_and_contexts_isolated() {
    let web = FakeWeb::start(|request| async move {
        let key = request.headers()[AUTHORIZATION].to_str().unwrap();
        match key {
            "Bearer gw_test_alice" => {
                tokio::time::sleep(Duration::from_millis(20)).await;
                response(success("project-alice", "token-alice"))
            }
            "Bearer gw_test_bob" => response(success("project-bob", "token-bob")),
            _ => panic!("unexpected request credential"),
        }
    })
    .await;
    let control_plane = web.control_plane();
    let (alice, bob) = tokio::join!(
        control_plane.resolve_at(
            "gw_test_alice",
            ApiFormat::OpenAiResponses,
            "primary:gpt-4.1",
            0,
            NOW_TIME,
            REQUEST_ID
        ),
        control_plane.resolve_at(
            "gw_test_bob",
            ApiFormat::OpenAiResponses,
            "primary:gpt-4.1",
            0,
            NOW_TIME,
            REQUEST_ID
        ),
    );
    let alice = alice.unwrap();
    let bob = bob.unwrap();
    assert_eq!(
        alice.attribution().project_id().map(ProjectId::as_str),
        Some("project-alice")
    );
    assert!(matches!(
        alice.connection().credential(),
        ProviderCredential::Bearer("token-alice")
    ));
    assert_eq!(
        bob.attribution().project_id().map(ProjectId::as_str),
        Some("project-bob")
    );
    assert!(matches!(
        bob.connection().credential(),
        ProviderCredential::Bearer("token-bob")
    ));
    assert_eq!(web.calls(), 2);
}

fn anthropic_success(provider_key: &str) -> Value {
    let mut body = success("project-1", "unused");
    body["connection"] = json!({
        "id": "connection-anthropic",
        "provider": "anthropic",
        "provider_model": "claude-sonnet-4-5",
        "api_format": "anthropic.messages",
        "base_url": "https://api.anthropic.com/v1",
        "auth": {"type": "x-api-key", "header": "x-api-key", "value": provider_key}
    });
    body["attribution"]["provider_connection_id"] = json!("connection-anthropic");
    body
}

#[tokio::test]
async fn resolves_anthropic_messages_with_the_native_credential_scheme() {
    let web = FakeWeb::start(|request| async move {
        assert_eq!(
            to_bytes(request.into_body(), 1024).await.unwrap(),
            r#"{"apiFormat":"anthropic.messages","model":"primary:claude-sonnet-4-5","requestBytes":0}"#
        );
        response(anthropic_success("private-anthropic-key"))
    })
    .await;

    let context = web
        .control_plane()
        .resolve_at(
            GATEWAY_KEY,
            ApiFormat::AnthropicMessages,
            "primary:claude-sonnet-4-5",
            0,
            NOW_TIME,
            REQUEST_ID,
        )
        .await
        .unwrap();
    assert_eq!(context.connection().id(), "connection-anthropic");
    // Web deployments that predate connection names omit the field.
    assert_eq!(context.connection().name(), None);
    assert_eq!(context.connection().provider(), Provider::Anthropic);
    assert_eq!(context.connection().provider().as_str(), "anthropic");
    assert_eq!(
        context.connection().api_format(),
        ApiFormat::AnthropicMessages
    );
    assert_eq!(
        context.connection().base_url(),
        "https://api.anthropic.com/v1"
    );
    assert!(matches!(
        context.connection().credential(),
        ProviderCredential::XApiKey("private-anthropic-key")
    ));
    assert!(
        !format!("{context:?}").contains("private-anthropic-key"),
        "execution context leaked the provider key"
    );
    assert_eq!(web.calls(), 1);
}

#[tokio::test]
async fn chat_completions_resolve_only_an_openai_connection_for_that_format() {
    let mut chat = success("project-1", "provider-token");
    chat["connection"]["api_format"] = json!("openai.chat-completions");
    let body = chat.clone();
    let web = FakeWeb::start(move |request| {
        let body = body.clone();
        async move {
            assert_eq!(
                to_bytes(request.into_body(), 1024).await.unwrap(),
                r#"{"apiFormat":"openai.chat-completions","model":"primary:gpt-4.1","requestBytes":0}"#
            );
            response(body)
        }
    })
    .await;
    let context = web
        .control_plane()
        .resolve_at(
            GATEWAY_KEY,
            ApiFormat::OpenAiChatCompletions,
            "primary:gpt-4.1",
            0,
            NOW_TIME,
            REQUEST_ID,
        )
        .await
        .unwrap();
    assert_eq!(context.connection().provider(), Provider::OpenAi);
    assert_eq!(
        context.connection().api_format(),
        ApiFormat::OpenAiChatCompletions
    );
    assert!(matches!(
        context.connection().credential(),
        ProviderCredential::Bearer("provider-token")
    ));

    // A Responses connection does not serve a Chat Completions request, or vice versa.
    assert_invalid_context_for(
        success("project-1", "provider-token"),
        ApiFormat::OpenAiChatCompletions,
    )
    .await;
    assert_invalid_context_for(chat.clone(), ApiFormat::OpenAiResponses).await;
    let mut anthropic = anthropic_success("provider-key");
    anthropic["connection"]["api_format"] = json!("openai.chat-completions");
    assert_invalid_context_for(anthropic, ApiFormat::OpenAiChatCompletions).await;
}

#[tokio::test]
async fn rejects_connections_whose_provider_format_origin_and_credential_disagree() {
    // Web returned an Anthropic connection for an OpenAI Responses request, or the
    // OpenAI connection with Anthropic's credential scheme.
    assert_invalid_context_for(
        anthropic_success("provider-key"),
        ApiFormat::OpenAiResponses,
    )
    .await;
    let mut body = success("project-1", "provider-token");
    body["connection"]["auth"] =
        json!({"type": "x-api-key", "header": "x-api-key", "value": "provider-key"});
    assert_invalid_context_for(body, ApiFormat::OpenAiResponses).await;

    // Every single-field deviation from the official Anthropic pairing.
    let mutations = [
        ("/connection/provider", json!("openai")),
        ("/connection/api_format", json!("openai.responses")),
        (
            "/connection/base_url",
            json!("https://user:secret@proxy.example/v1"),
        ),
        ("/connection/base_url", json!("ftp://proxy.example/v1")),
        (
            "/connection/auth",
            json!({"type": "Bearer", "token": "provider-key"}),
        ),
        (
            "/connection/auth",
            json!({"type": "x-api-key", "header": "authorization", "value": "provider-key"}),
        ),
        (
            "/connection/auth",
            json!({"type": "x-api-key", "value": "provider-key"}),
        ),
        (
            "/connection/auth",
            json!({"type": "x-api-key", "header": "x-api-key", "value": "provider-key", "token": "extra"}),
        ),
        ("/connection/auth/value", json!("")),
        ("/connection/auth/value", json!("bad\r\nheader")),
    ];
    for (pointer, value) in mutations {
        let mut body = anthropic_success("provider-key");
        *body.pointer_mut(pointer).unwrap() = value;
        assert_invalid_context_for(body, ApiFormat::AnthropicMessages).await;
    }
    // A valid OpenAI connection never satisfies an Anthropic request either.
    assert_invalid_context_for(
        success("project-1", "provider-token"),
        ApiFormat::AnthropicMessages,
    )
    .await;
}

fn bedrock_success(api_format: &str, base_url: &str, auth: &Value) -> Value {
    let mut body = success("project-1", "unused");
    body["connection"] = json!({
        "id": "connection-bedrock",
        "provider": "bedrock",
        "provider_model": "us.anthropic.claude-sonnet-4-5-20250929-v1:0",
        "api_format": api_format,
        "base_url": base_url,
        "auth": auth
    });
    body["attribution"]["provider_connection_id"] = json!("connection-bedrock");
    body
}

#[tokio::test]
async fn bedrock_connections_only_reach_the_regional_runtime_path_of_their_format() {
    let bearer = json!({"type": "Bearer", "token": "bedrock-key"});
    let x_api_key = json!({"type": "x-api-key", "header": "x-api-key", "value": "bedrock-key"});
    for (api_format, base_url, auth) in [
        (
            ApiFormat::OpenAiResponses,
            "https://bedrock-runtime.us-east-1.amazonaws.com/openai/v1",
            bearer.clone(),
        ),
        (
            ApiFormat::AnthropicMessages,
            "https://bedrock-runtime.us-gov-west-1.amazonaws.com/anthropic/v1",
            x_api_key.clone(),
        ),
    ] {
        let body = bedrock_success(api_format.as_str(), base_url, &auth);
        let web = FakeWeb::start(move |_| {
            let body = body.clone();
            async move { response(body) }
        })
        .await;
        let context = web
            .control_plane()
            .resolve_at(
                GATEWAY_KEY,
                api_format,
                "bedrock:model",
                0,
                NOW_TIME,
                REQUEST_ID,
            )
            .await
            .unwrap();
        assert_eq!(context.connection().provider().as_str(), "bedrock");
        assert_eq!(context.connection().base_url(), base_url);
    }

    // Wrong path for the format, wrong credential scheme, or a host outside AWS.
    for (base_url, auth) in [
        (
            "https://bedrock-runtime.us-east-1.amazonaws.com/anthropic/v1",
            &bearer,
        ),
        (
            "https://bedrock-runtime.us-east-1.amazonaws.com/openai/v1",
            &x_api_key,
        ),
        (
            "https://bedrock-runtime.attacker.example/x.amazonaws.com/openai/v1",
            &bearer,
        ),
        (
            "https://bedrock-runtime.us-east-1.attacker.amazonaws.com/openai/v1",
            &bearer,
        ),
        (
            "https://bedrock-runtime.us-east-1.amazonaws.com/openai/v1/",
            &bearer,
        ),
        (
            "http://bedrock-runtime.us-east-1.amazonaws.com/openai/v1",
            &bearer,
        ),
    ] {
        assert_invalid_context_for(
            bedrock_success("openai.responses", base_url, auth),
            ApiFormat::OpenAiResponses,
        )
        .await;
    }
}

fn bedrock_sigv4_auth(region: &str) -> Value {
    json!({
        "type": "aws-sigv4",
        "access_key_id": "ASIA-SIGV4-KEY-ID",
        "secret_access_key": "sigv4-secret-access-key",
        "session_token": "sigv4-session-token",
        "region": region,
        "service": "bedrock"
    })
}

#[tokio::test]
async fn bedrock_connections_and_guardrails_accept_aws_sigv4_auth() {
    for (api_format, base_url, region) in [
        (
            ApiFormat::OpenAiResponses,
            "https://bedrock-runtime.us-east-1.amazonaws.com/openai/v1",
            "us-east-1",
        ),
        (
            ApiFormat::OpenAiChatCompletions,
            "https://bedrock-runtime.eu-central-1.amazonaws.com/openai/v1",
            "eu-central-1",
        ),
        (
            ApiFormat::AnthropicMessages,
            "https://bedrock-runtime.us-gov-west-1.amazonaws.com/anthropic/v1",
            "us-gov-west-1",
        ),
    ] {
        let mut body = bedrock_success(api_format.as_str(), base_url, &bedrock_sigv4_auth(region));
        body["guardrails"] = json!([{
            "id": "gr-bedrock-role",
            "name": "Bedrock role guardrail",
            "type": "bedrock",
            "action": "enforce",
            "scope": "last_turn",
            "patterns": [],
            "guardrail_id": "abc123def",
            "guardrail_version": "1",
            "region": region,
            "auth": bedrock_sigv4_auth(region)
        }]);
        let web = FakeWeb::start(move |_| {
            let body = body.clone();
            async move { response(body) }
        })
        .await;
        let context = web
            .control_plane()
            .resolve_at(
                GATEWAY_KEY,
                api_format,
                "bedrock:model",
                0,
                NOW_TIME,
                REQUEST_ID,
            )
            .await
            .unwrap();
        assert!(matches!(
            context.connection().credential(),
            ProviderCredential::AwsSigV4(_)
        ));
        let debug = format!("{context:?}");
        for secret in [
            "ASIA-SIGV4-KEY-ID",
            "sigv4-secret-access-key",
            "sigv4-session-token",
        ] {
            assert!(!debug.contains(secret), "context debug leaked {secret}");
        }
    }
}

#[tokio::test]
async fn bedrock_sigv4_rejects_mismatched_regions_services_and_ambiguous_guardrails() {
    let us_east = "https://bedrock-runtime.us-east-1.amazonaws.com/openai/v1";
    let mut wrong_service = bedrock_sigv4_auth("us-east-1");
    wrong_service["service"] = json!("s3");
    let mut empty_token = bedrock_sigv4_auth("us-east-1");
    empty_token["session_token"] = json!("");
    let mut unknown_field = bedrock_sigv4_auth("us-east-1");
    unknown_field["extra"] = json!(true);

    for invalid in [
        bedrock_success(
            "openai.responses",
            us_east,
            &bedrock_sigv4_auth("us-west-2"),
        ),
        bedrock_success("openai.responses", us_east, &wrong_service),
        bedrock_success("openai.responses", us_east, &empty_token),
        bedrock_success("openai.responses", us_east, &unknown_field),
        {
            let mut openai = success("project-1", "unused");
            openai["connection"]["auth"] = bedrock_sigv4_auth("us-east-1");
            openai
        },
        {
            let mut body = success("project-1", "provider-token");
            body["guardrails"] = json!([{
                "id": "gr-bad-region",
                "name": "Bad region",
                "type": "bedrock",
                "action": "enforce",
                "patterns": [],
                "guardrail_id": "abc123",
                "guardrail_version": "1",
                "region": "us-east-1",
                "auth": bedrock_sigv4_auth("eu-west-1")
            }]);
            body
        },
        {
            let mut body = success("project-1", "provider-token");
            body["guardrails"] = json!([{
                "id": "gr-both",
                "name": "Both",
                "type": "bedrock",
                "action": "enforce",
                "patterns": [],
                "guardrail_id": "abc123",
                "guardrail_version": "1",
                "region": "us-east-1",
                "api_key": "bearer-key",
                "auth": bedrock_sigv4_auth("us-east-1")
            }]);
            body
        },
    ] {
        assert_invalid_context_for(invalid, ApiFormat::OpenAiResponses).await;
    }
}

fn openrouter_success(api_format: &str, base_url: &str, auth: &Value) -> Value {
    let mut body = bedrock_success(api_format, base_url, auth);
    body["connection"]["provider"] = json!("openrouter");
    body
}

#[tokio::test]
async fn openrouter_connections_serve_every_format_with_bearer_auth_from_their_base_url() {
    const OPENROUTER: &str = "https://openrouter.ai/api/v1";
    const OPENROUTER_EU: &str = "https://eu.openrouter.ai/api/v1";
    let bearer = json!({"type": "Bearer", "token": "openrouter-key"});
    for api_format in [
        ApiFormat::OpenAiResponses,
        ApiFormat::OpenAiChatCompletions,
        ApiFormat::AnthropicMessages,
    ] {
        let body = openrouter_success(api_format.as_str(), OPENROUTER, &bearer);
        let web = FakeWeb::start(move |_| {
            let body = body.clone();
            async move { response(body) }
        })
        .await;
        let context = web
            .control_plane()
            .resolve_at(
                GATEWAY_KEY,
                api_format,
                "openrouter:model",
                0,
                NOW_TIME,
                REQUEST_ID,
            )
            .await
            .unwrap();
        assert_eq!(context.connection().provider().as_str(), "openrouter");
        assert_eq!(context.connection().base_url(), OPENROUTER);
        assert!(!context.connection().has_custom_base_url());
    }

    let web = FakeWeb::start(move |_| async move {
        response(openrouter_success(
            "openai.chat-completions",
            OPENROUTER_EU,
            &json!({"type": "Bearer", "token": "openrouter-key"}),
        ))
    })
    .await;
    let context = web
        .control_plane()
        .resolve_at(
            GATEWAY_KEY,
            ApiFormat::OpenAiChatCompletions,
            "openrouter:model",
            0,
            NOW_TIME,
            REQUEST_ID,
        )
        .await
        .unwrap();
    assert_eq!(context.connection().base_url(), OPENROUTER_EU);
    assert!(context.connection().has_custom_base_url());

    let x_api_key = json!({"type": "x-api-key", "header": "x-api-key", "value": "openrouter-key"});
    for (base_url, auth) in [
        (OPENROUTER, &x_api_key),
        ("ftp://eu.openrouter.ai/api/v1", &bearer),
        ("https://user:pass@eu.openrouter.ai/api/v1", &bearer),
    ] {
        assert_invalid_context_for(
            openrouter_success("anthropic.messages", base_url, auth),
            ApiFormat::AnthropicMessages,
        )
        .await;
    }
}

fn xai_success(api_format: &str, base_url: &str, auth: &Value) -> Value {
    let mut body = bedrock_success(api_format, base_url, auth);
    body["connection"]["provider"] = json!("xai");
    body
}

#[tokio::test]
async fn xai_connections_serve_the_openai_formats_from_its_hosted_api_with_bearer_auth() {
    const XAI: &str = "https://api.x.ai/v1";
    let bearer = json!({"type": "Bearer", "token": "xai-key"});
    for api_format in [ApiFormat::OpenAiResponses, ApiFormat::OpenAiChatCompletions] {
        let body = xai_success(api_format.as_str(), XAI, &bearer);
        let web = FakeWeb::start(move |_| {
            let body = body.clone();
            async move { response(body) }
        })
        .await;
        let context = web
            .control_plane()
            .resolve_at(GATEWAY_KEY, api_format, "xai:grok", 0, NOW_TIME, REQUEST_ID)
            .await
            .unwrap();
        assert_eq!(context.connection().provider().as_str(), "xai");
        assert_eq!(context.connection().base_url(), XAI);
    }

    let x_api_key = json!({"type": "x-api-key", "header": "x-api-key", "value": "xai-key"});
    for (api_format, base_url, auth) in [
        (ApiFormat::AnthropicMessages, XAI, &x_api_key),
        (ApiFormat::AnthropicMessages, XAI, &bearer),
        (
            ApiFormat::OpenAiResponses,
            "https://us.api.x.ai/v1",
            &bearer,
        ),
        (
            ApiFormat::OpenAiResponses,
            "https://proxy.example/v1",
            &bearer,
        ),
    ] {
        assert_invalid_context_for(xai_success(api_format.as_str(), base_url, auth), api_format)
            .await;
    }
}

fn azure_success(api_format: &str, base_url: &str, auth: &Value) -> Value {
    let mut body = bedrock_success(api_format, base_url, auth);
    body["connection"]["provider"] = json!("azure");
    body
}

#[tokio::test]
async fn azure_connections_reach_their_resource_on_the_path_of_their_format() {
    const RESOURCE: &str = "https://contoso.services.ai.azure.com";
    let openai = format!("{RESOURCE}/openai/v1");
    let anthropic = format!("{RESOURCE}/anthropic/v1");
    let bearer = json!({"type": "Bearer", "token": "azure-key"});
    let x_api_key = json!({"type": "x-api-key", "header": "x-api-key", "value": "azure-key"});
    for (api_format, base_url, auth) in [
        (ApiFormat::OpenAiResponses, &openai, &bearer),
        (ApiFormat::OpenAiChatCompletions, &openai, &bearer),
        (ApiFormat::OpenAiEmbeddings, &openai, &bearer),
        (ApiFormat::AnthropicMessages, &anthropic, &x_api_key),
        (ApiFormat::AnthropicMessages, &anthropic, &bearer),
    ] {
        let body = azure_success(api_format.as_str(), base_url, auth);
        let web = FakeWeb::start(move |_| {
            let body = body.clone();
            async move { response(body) }
        })
        .await;
        let context = web
            .control_plane()
            .resolve_at(
                GATEWAY_KEY,
                api_format,
                "azure:my-deployment",
                0,
                NOW_TIME,
                REQUEST_ID,
            )
            .await
            .unwrap();
        assert_eq!(context.connection().provider().as_str(), "azure");
        assert_eq!(context.connection().base_url(), base_url.as_str());
        assert!(context.connection().has_custom_base_url());
    }

    // Decisions, the other family's path, the wrong credential scheme, or a
    // URL that is not a plain endpoint.
    for (api_format, base_url, auth) in [
        (ApiFormat::OpenAiDecisions, openai.clone(), &bearer),
        (ApiFormat::OpenAiResponses, anthropic.clone(), &bearer),
        (ApiFormat::AnthropicMessages, openai.clone(), &x_api_key),
        (ApiFormat::OpenAiResponses, openai.clone(), &x_api_key),
        (ApiFormat::OpenAiResponses, RESOURCE.to_owned(), &bearer),
        (
            ApiFormat::OpenAiResponses,
            format!("{openai}?api-version=preview"),
            &bearer,
        ),
    ] {
        assert_invalid_context_for(
            azure_success(api_format.as_str(), &base_url, auth),
            api_format,
        )
        .await;
    }
}

fn google_ai_studio_success(api_format: &str, base_url: &str, auth: &Value) -> Value {
    let mut body = bedrock_success(api_format, base_url, auth);
    body["connection"]["provider"] = json!("google_ai_studio");
    body
}

#[tokio::test]
async fn google_ai_studio_connections_serve_chat_completions_and_embeddings_with_bearer_auth() {
    const GOOGLE_AI_STUDIO: &str = "https://generativelanguage.googleapis.com/v1beta/openai";
    let bearer = json!({"type": "Bearer", "token": "gemini-key"});
    for api_format in [
        ApiFormat::OpenAiChatCompletions,
        ApiFormat::OpenAiEmbeddings,
    ] {
        let body = google_ai_studio_success(api_format.as_str(), GOOGLE_AI_STUDIO, &bearer);
        let web = FakeWeb::start(move |_| {
            let body = body.clone();
            async move { response(body) }
        })
        .await;
        let context = web
            .control_plane()
            .resolve_at(
                GATEWAY_KEY,
                api_format,
                "gemini:gemini-3.5-flash",
                0,
                NOW_TIME,
                REQUEST_ID,
            )
            .await
            .unwrap();
        assert_eq!(context.connection().provider().as_str(), "google_ai_studio");
        assert_eq!(context.connection().base_url(), GOOGLE_AI_STUDIO);
    }

    let x_api_key = json!({"type": "x-api-key", "header": "x-api-key", "value": "gemini-key"});
    for (api_format, base_url, auth) in [
        (
            ApiFormat::OpenAiChatCompletions,
            GOOGLE_AI_STUDIO,
            &x_api_key,
        ),
        (ApiFormat::OpenAiResponses, GOOGLE_AI_STUDIO, &bearer),
        (ApiFormat::AnthropicMessages, GOOGLE_AI_STUDIO, &x_api_key),
        (
            ApiFormat::OpenAiChatCompletions,
            "https://generativelanguage.googleapis.com/v1beta/openai/",
            &bearer,
        ),
        (
            ApiFormat::OpenAiChatCompletions,
            "https://proxy.example/v1",
            &bearer,
        ),
    ] {
        assert_invalid_context_for(
            google_ai_studio_success(api_format.as_str(), base_url, auth),
            api_format,
        )
        .await;
    }
}

fn vercel_success(api_format: &str, base_url: &str, auth: &Value) -> Value {
    let mut body = bedrock_success(api_format, base_url, auth);
    body["connection"]["provider"] = json!("vercel");
    body
}

#[tokio::test]
async fn vercel_connections_serve_every_format_from_its_hosted_api_with_bearer_auth() {
    const VERCEL: &str = "https://ai-gateway.vercel.sh/v1";
    let bearer = json!({"type": "Bearer", "token": "vck-key"});
    for api_format in [
        ApiFormat::OpenAiResponses,
        ApiFormat::OpenAiChatCompletions,
        ApiFormat::OpenAiDecisions,
        ApiFormat::AnthropicMessages,
    ] {
        let body = vercel_success(api_format.as_str(), VERCEL, &bearer);
        let web = FakeWeb::start(move |_| {
            let body = body.clone();
            async move { response(body) }
        })
        .await;
        let context = web
            .control_plane()
            .resolve_at(
                GATEWAY_KEY,
                api_format,
                "vercel:anthropic/claude-sonnet-5",
                0,
                NOW_TIME,
                REQUEST_ID,
            )
            .await
            .unwrap();
        assert_eq!(context.connection().provider().as_str(), "vercel");
        assert_eq!(context.connection().base_url(), VERCEL);
    }

    let x_api_key = json!({"type": "x-api-key", "header": "x-api-key", "value": "vck-key"});
    for (base_url, auth) in [
        (VERCEL, &x_api_key),
        ("https://ai-gateway.vercel.sh/v1/", &bearer),
        ("https://proxy.example/v1", &bearer),
    ] {
        assert_invalid_context_for(
            vercel_success("anthropic.messages", base_url, auth),
            ApiFormat::AnthropicMessages,
        )
        .await;
    }
}

fn vertex_success(api_format: &str, base_url: &str, auth: &Value) -> Value {
    let mut body = bedrock_success(api_format, base_url, auth);
    body["connection"]["provider"] = json!("vertex");
    body
}

#[tokio::test]
async fn vertex_connections_only_reach_the_openai_compatible_endpoint_of_their_location() {
    const GLOBAL: &str = "https://aiplatform.googleapis.com/v1/projects/my-project/locations/global/endpoints/openapi";
    let bearer = json!({"type": "Bearer", "token": "vertex-access-token"});
    for base_url in [
        GLOBAL,
        "https://aiplatform.us.rep.googleapis.com/v1/projects/my-project/locations/us/endpoints/openapi",
        "https://aiplatform.eu.rep.googleapis.com/v1/projects/my-project/locations/eu/endpoints/openapi",
        "https://europe-west4-aiplatform.googleapis.com/v1/projects/my-project/locations/europe-west4/endpoints/openapi",
    ] {
        let body = vertex_success("openai.chat-completions", base_url, &bearer);
        let web = FakeWeb::start(move |_| {
            let body = body.clone();
            async move { response(body) }
        })
        .await;
        let context = web
            .control_plane()
            .resolve_at(
                GATEWAY_KEY,
                ApiFormat::OpenAiChatCompletions,
                "vertex:google/gemini-3.5-flash",
                0,
                NOW_TIME,
                REQUEST_ID,
            )
            .await
            .unwrap();
        assert_eq!(context.connection().provider().as_str(), "vertex");
        assert_eq!(context.connection().base_url(), base_url);
    }

    let x_api_key =
        json!({"type": "x-api-key", "header": "x-api-key", "value": "vertex-access-token"});
    for (api_format, auth) in [
        (ApiFormat::OpenAiChatCompletions, &x_api_key),
        (ApiFormat::OpenAiResponses, &bearer),
        (ApiFormat::AnthropicMessages, &bearer),
    ] {
        let body = vertex_success(api_format.as_str(), GLOBAL, auth);
        assert_invalid_context_for(body, api_format).await;
    }

    // The host's location must match the path's.
    for base_url in [
        "https://us-central1-aiplatform.googleapis.com/v1/projects/my-project/locations/europe-west4/endpoints/openapi",
        "https://aiplatform.googleapis.com/v1/projects/my-project/locations/us-central1/endpoints/openapi",
        "https://aiplatform.googleapis.com/v1/projects/my-project/locations/us/endpoints/openapi",
        "https://aiplatform.us.rep.googleapis.com/v1/projects/my-project/locations/eu/endpoints/openapi",
        "https://us-aiplatform.googleapis.com/v1/projects/my-project/locations/us/endpoints/openapi",
        "https://eu-aiplatform.googleapis.com/v1/projects/my-project/locations/eu/endpoints/openapi",
        "https://aiplatform.us-central1.rep.googleapis.com/v1/projects/my-project/locations/us-central1/endpoints/openapi",
        "https://aiplatform.ap.rep.googleapis.com/v1/projects/my-project/locations/ap/endpoints/openapi",
        "https://attacker.example/x-aiplatform.googleapis.com/v1/projects/my-project/locations/x/endpoints/openapi",
        "https://aiplatform.googleapis.com/v1/projects/my-project/locations/global/endpoints/openapi/",
        "https://aiplatform.googleapis.com/v1/projects/a/b/locations/global/endpoints/openapi",
        "http://aiplatform.googleapis.com/v1/projects/my-project/locations/global/endpoints/openapi",
    ] {
        let body = vertex_success("openai.chat-completions", base_url, &bearer);
        assert_invalid_context_for(body, ApiFormat::OpenAiChatCompletions).await;
    }
}

fn alibaba_cloud_success(api_format: &str, base_url: &str, auth: &Value) -> Value {
    let mut body = bedrock_success(api_format, base_url, auth);
    body["connection"]["provider"] = json!("alibaba_cloud");
    body
}

#[tokio::test]
async fn alibaba_cloud_connections_route_legacy_and_workspace_hosts_per_format() {
    let bearer = json!({"type": "Bearer", "token": "sk-alibaba-test"});
    let x_api_key = json!({"type": "x-api-key", "header": "x-api-key", "value": "sk-alibaba-test"});
    for (api_format, base_url, auth) in [
        (
            ApiFormat::OpenAiResponses,
            "https://dashscope-intl.aliyuncs.com/compatible-mode/v1",
            &bearer,
        ),
        (
            ApiFormat::OpenAiChatCompletions,
            "https://dashscope.aliyuncs.com/compatible-mode/v1",
            &bearer,
        ),
        (
            ApiFormat::OpenAiEmbeddings,
            "https://dashscope-us.aliyuncs.com/compatible-mode/v1",
            &bearer,
        ),
        (
            ApiFormat::OpenAiChatCompletions,
            "https://cn-hongkong.dashscope.aliyuncs.com/compatible-mode/v1",
            &bearer,
        ),
        (
            ApiFormat::OpenAiResponses,
            "https://llm-abc123.eu-central-1.maas.aliyuncs.com/compatible-mode/v1",
            &bearer,
        ),
        (
            ApiFormat::OpenAiChatCompletions,
            "https://llm-abc123.ap-northeast-1.maas.aliyuncs.com/compatible-mode/v1",
            &bearer,
        ),
        (
            ApiFormat::AnthropicMessages,
            "https://dashscope-intl.aliyuncs.com/apps/anthropic/v1",
            &x_api_key,
        ),
        (
            ApiFormat::AnthropicMessages,
            "https://llm-abc123.ap-southeast-1.maas.aliyuncs.com/apps/anthropic/v1",
            &x_api_key,
        ),
    ] {
        let body = alibaba_cloud_success(api_format.as_str(), base_url, auth);
        let web = FakeWeb::start(move |_| {
            let body = body.clone();
            async move { response(body) }
        })
        .await;
        let context = web
            .control_plane()
            .resolve_at(
                GATEWAY_KEY,
                api_format,
                "alibaba:qwen4-max",
                0,
                NOW_TIME,
                REQUEST_ID,
            )
            .await
            .unwrap();
        assert_eq!(context.connection().provider().as_str(), "alibaba_cloud");
        assert_eq!(context.connection().base_url(), base_url);
        assert!(!context.connection().has_custom_base_url());
    }
}

#[tokio::test]
async fn alibaba_cloud_connections_reject_invalid_formats_hosts_and_auth() {
    let bearer = json!({"type": "Bearer", "token": "sk-alibaba-test"});
    let x_api_key = json!({"type": "x-api-key", "header": "x-api-key", "value": "sk-alibaba-test"});
    for (api_format, base_url, auth) in [
        (
            ApiFormat::OpenAiDecisions,
            "https://dashscope-intl.aliyuncs.com/compatible-mode/v1",
            &bearer,
        ),
        (
            ApiFormat::OpenAiChatCompletions,
            "https://dashscope-intl.aliyuncs.com/apps/anthropic/v1",
            &bearer,
        ),
        (
            ApiFormat::AnthropicMessages,
            "https://dashscope-intl.aliyuncs.com/compatible-mode/v1",
            &x_api_key,
        ),
        (
            ApiFormat::AnthropicMessages,
            "https://dashscope-intl.aliyuncs.com/apps/anthropic/v1",
            &bearer,
        ),
        (
            ApiFormat::OpenAiChatCompletions,
            "https://dashscope-intl.aliyuncs.com/compatible-mode/v1",
            &x_api_key,
        ),
        (
            ApiFormat::OpenAiChatCompletions,
            "https://eu-central-1.dashscope.aliyuncs.com/compatible-mode/v1",
            &bearer,
        ),
        (
            ApiFormat::OpenAiChatCompletions,
            "https://llm-abc123.us-west-1.maas.aliyuncs.com/compatible-mode/v1",
            &bearer,
        ),
        (
            ApiFormat::OpenAiChatCompletions,
            "https://-bad.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1",
            &bearer,
        ),
        (
            ApiFormat::OpenAiChatCompletions,
            "https://a.b.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1",
            &bearer,
        ),
        (
            ApiFormat::OpenAiChatCompletions,
            "https://attacker.example/dashscope-intl.aliyuncs.com/compatible-mode/v1",
            &bearer,
        ),
        (
            ApiFormat::OpenAiChatCompletions,
            "http://dashscope-intl.aliyuncs.com/compatible-mode/v1",
            &bearer,
        ),
    ] {
        let body = alibaba_cloud_success(api_format.as_str(), base_url, auth);
        assert_invalid_context_for(body, api_format).await;
    }
}

#[tokio::test]
async fn rejects_incompatible_or_incomplete_execution_contexts() {
    let mutations = [
        ("/version", json!(2)),
        ("/connection/provider", json!({"openai": null})),
        ("/connection/api_format", json!({"openai.responses": null})),
        ("/connection/auth/type", json!({"Bearer": null})),
        ("/ingestion/token_type", json!({"Bearer": null})),
        ("/ingestion_mode", json!({"usage": null})),
        ("/connection/provider", json!("anthropic")),
        ("/connection/api_format", json!("openai.chatcompletions")),
        ("/connection/base_url", json!("api.openai.com/v1")),
        ("/connection/base_url", json!("file:///etc/passwd")),
        (
            "/connection/base_url",
            json!("https://api.openai.com/v1?redirect=elsewhere"),
        ),
        (
            "/connection/base_url",
            json!("https://proxy.example/v1#part"),
        ),
        (
            "/connection/extra_headers",
            json!({"authorization": "Bearer other"}),
        ),
        ("/connection/extra_headers", json!({"Host": "elsewhere"})),
        (
            "/connection/extra_headers",
            json!({"proxy-anything": "value"}),
        ),
        ("/connection/extra_headers", json!({"bad header": "value"})),
        (
            "/connection/extra_headers",
            json!({"x-team": "bad\r\nvalue"}),
        ),
        ("/connection/extra_headers", json!({"x-team": 42})),
        ("/connection/auth/type", json!("Basic")),
        ("/connection/auth/token", json!("")),
        ("/connection/auth/token", json!("bad\r\nheader")),
        ("/connection/id", json!("")),
        ("/connection/provider_model", json!("")),
        ("/attribution/project_id", json!("")),
        ("/attribution/provider_connection_id", json!("")),
        ("/attribution/user_id", json!("")),
        ("/attribution/user_id", json!(42)),
        (
            "/attribution/key_metadata",
            json!({"nested": {"key": "value"}}),
        ),
        ("/attribution/key_metadata", json!({"null": null})),
        ("/ingestion_mode", json!("off")),
        ("/ingestion/access_token", json!("")),
        ("/ingestion/token_type", json!("Basic")),
        ("/ingestion/expires_at", json!(NOW)),
    ];
    for (pointer, value) in mutations {
        let mut body = success("project-1", "provider-token");
        *body.pointer_mut(pointer).unwrap() = value;
        assert_invalid_context(body).await;
    }
    for field in [
        "version",
        "connection",
        "attribution",
        "ingestion_mode",
        "ingestion",
    ] {
        let mut body = success("project-1", "provider-token");
        body.as_object_mut().unwrap().remove(field);
        assert_invalid_context(body).await;
    }
}

#[tokio::test]
async fn accepts_custom_base_urls_and_extra_headers() {
    let mut body = success("project-1", "provider-token");
    body["connection"]["base_url"] = json!("http://llm-proxy.example:8080/openai/v1");
    body["connection"]["extra_headers"] = json!({"x-team": "research", "api-key": "proxy"});
    let web = FakeWeb::start(move |_| {
        let body = body.clone();
        async move { response(body) }
    })
    .await;
    let context = web
        .control_plane()
        .resolve_at(
            GATEWAY_KEY,
            ApiFormat::OpenAiResponses,
            "primary:provider-model",
            0,
            NOW_TIME,
            REQUEST_ID,
        )
        .await
        .unwrap();
    assert_eq!(
        context.connection().base_url(),
        "http://llm-proxy.example:8080/openai/v1"
    );
    assert_eq!(
        context.connection().extra_headers().collect::<Vec<_>>(),
        [("api-key", "proxy"), ("x-team", "research")]
    );
}

#[tokio::test]
async fn accepts_unknown_response_fields_outside_provider_auth() {
    let mut body = success("project-1", "provider-token");
    body["unexpected"] = json!(true);
    body["connection"]["unexpected"] = json!({"nested": true});
    body["attribution"]["unexpected"] = json!("value");
    body["ingestion"]["unexpected"] = json!(1);
    body["attribution"]["key_name"] = json!("CI key");
    body["attribution"]["user_name"] = json!("Alice");
    body["attribution"]["user_email"] = json!("alice@example.com");
    let web = FakeWeb::start(move |_| {
        let body = body.clone();
        async move { response(body) }
    })
    .await;
    let context = web
        .control_plane()
        .resolve_at(
            GATEWAY_KEY,
            ApiFormat::OpenAiResponses,
            "primary:gpt-4.1",
            0,
            NOW_TIME,
            REQUEST_ID,
        )
        .await
        .unwrap();
    let attribution = context.attribution();
    assert_eq!(attribution.key_name(), Some("CI key"));
    assert_eq!(attribution.user_id(), Some("user-1"));
    assert_eq!(attribution.user_name(), Some("Alice"));
    assert_eq!(attribution.user_email(), Some("alice@example.com"));
}

#[tokio::test]
async fn treats_missing_or_blank_key_snapshots_as_absent() {
    for value in [None, Some(json!("")), Some(json!("  ")), Some(Value::Null)] {
        let mut body = success("project-1", "provider-token");
        if let Some(value) = value {
            for field in ["key_name", "user_name", "user_email"] {
                body["attribution"][field] = value.clone();
            }
        }
        let web = FakeWeb::start(move |_| {
            let body = body.clone();
            async move { response(body) }
        })
        .await;
        let context = web
            .control_plane()
            .resolve_at(
                GATEWAY_KEY,
                ApiFormat::OpenAiResponses,
                "primary:gpt-4.1",
                0,
                NOW_TIME,
                REQUEST_ID,
            )
            .await
            .unwrap();
        let attribution = context.attribution();
        assert_eq!(attribution.key_name(), None);
        assert_eq!(attribution.user_name(), None);
        assert_eq!(attribution.user_email(), None);
    }
}

#[tokio::test]
async fn rejects_ingestion_tokens_that_authorize_a_different_tenant() {
    use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
    let payload = |claims: Value| URL_SAFE_NO_PAD.encode(claims.to_string());
    let claims = json!({"organization_id": "org-1", "project_id": "project-1"});
    for token in [
        ingestion_token("org-1", "project-2"),
        ingestion_token("org-2", "project-1"),
        "opaque-ingestion-token".to_owned(),
        format!("header.{}.signature.extra", payload(claims.clone())),
        format!("header.{}", payload(claims.clone())),
        format!("header.{}=.signature", payload(claims)),
        format!(
            "header.{}.signature",
            payload(json!({"project_id": "project-1"}))
        ),
        format!(
            "header.{}.signature",
            payload(json!({"organization_id": "org-1", "project_id": 1}))
        ),
        "header.not-base64!.signature".to_owned(),
    ] {
        let mut body = success("project-1", "provider-token");
        body["ingestion"]["access_token"] = json!(token);
        assert_invalid_context(body).await;
    }
    let mut body = success("project-1", "provider-token");
    body["ingestion"]["access_token"] = json!(format!(
        "header.{}.signature",
        payload(json!({"organization_id": "org-1", "project_id": "project-1", "extra": true}))
    ));
    let web = FakeWeb::start(move |_| {
        let body = body.clone();
        async move { response(body) }
    })
    .await;
    assert!(
        web.control_plane()
            .resolve_at(
                GATEWAY_KEY,
                ApiFormat::OpenAiResponses,
                "primary:gpt-4.1",
                0,
                NOW_TIME,
                REQUEST_ID
            )
            .await
            .is_ok()
    );
}

#[tokio::test]
async fn resolves_none_mode_without_an_ingestion_grant_or_project() {
    let mut body = success("project-1", "provider-token");
    body["ingestion_mode"] = json!("none");
    body["ingestion"] = Value::Null;
    body["attribution"]["project_id"] = Value::Null;
    let web = FakeWeb::start(move |_| {
        let body = body.clone();
        async move { response(body) }
    })
    .await;
    let context = web
        .control_plane()
        .resolve_at(
            GATEWAY_KEY,
            ApiFormat::OpenAiResponses,
            "primary:gpt-4.1",
            0,
            NOW_TIME,
            REQUEST_ID,
        )
        .await
        .unwrap();
    assert_eq!(context.ingestion_mode(), IngestionMode::None);
    assert!(context.ingestion().is_none());
    assert!(context.attribution().project_id().is_none());
}

#[tokio::test]
async fn resolves_keys_that_are_not_bound_to_a_user() {
    let unbound: fn(&mut Value) = |body| body["attribution"]["user_id"] = Value::Null;
    let predates_field: fn(&mut Value) = |body| {
        body["attribution"]
            .as_object_mut()
            .unwrap()
            .remove("user_id");
    };
    for strip in [unbound, predates_field] {
        let mut body = success("project-1", "provider-token");
        strip(&mut body);
        let web = FakeWeb::start(move |_| {
            let body = body.clone();
            async move { response(body) }
        })
        .await;
        let context = web
            .control_plane()
            .resolve_at(
                GATEWAY_KEY,
                ApiFormat::OpenAiResponses,
                "primary:gpt-4.1",
                0,
                NOW_TIME,
                REQUEST_ID,
            )
            .await
            .unwrap();
        assert!(context.attribution().user_id().is_none());
    }
}

#[tokio::test]
async fn delivering_modes_require_an_ingestion_grant_and_project() {
    for mode in ["usage", "full"] {
        let mut body = success("project-1", "provider-token");
        body["ingestion_mode"] = json!(mode);
        body["ingestion"] = Value::Null;
        assert_invalid_context(body).await;

        let mut body = success("project-1", "provider-token");
        body["ingestion_mode"] = json!(mode);
        body["attribution"]["project_id"] = Value::Null;
        assert_invalid_context(body).await;
    }
    // A grant sent alongside NONE must still be bound to the attributed tenant.
    let mut body = success("project-1", "provider-token");
    body["ingestion_mode"] = json!("none");
    body["attribution"]["project_id"] = json!("project-2");
    assert_invalid_context(body).await;
}

async fn assert_invalid_context(body: Value) {
    assert_invalid_context_for(body, ApiFormat::OpenAiResponses).await;
}

async fn assert_invalid_context_for(body: Value, api_format: ApiFormat) {
    let web = FakeWeb::start(move |_| {
        let body = body.clone();
        async move { response(body) }
    })
    .await;
    let result = web
        .control_plane()
        .resolve_at(
            GATEWAY_KEY,
            api_format,
            "primary:provider-model",
            0,
            NOW_TIME,
            REQUEST_ID,
        )
        .await;
    assert!(matches!(result, Err(ResolutionError::InvalidResponse)));
    assert_eq!(web.calls(), 1);
}

#[tokio::test]
async fn rejects_malformed_json_without_exposing_response_contents() {
    let web = FakeWeb::start(|_| async {
        Response::new(Body::from("private-provider-secret invalid JSON"))
    })
    .await;
    let error = web
        .control_plane()
        .resolve_at(
            GATEWAY_KEY,
            ApiFormat::OpenAiResponses,
            "primary:gpt-4.1",
            0,
            NOW_TIME,
            REQUEST_ID,
        )
        .await
        .unwrap_err();
    assert!(matches!(error, ResolutionError::InvalidResponse));
    assert!(!format!("{error:?} {error}").contains("private-provider-secret"));
}

#[test]
fn web_configuration_rejects_unsafe_or_ambiguous_urls() {
    for key in ["", " \n\t"] {
        assert!(matches!(
            ControlPlaneConfig::new("https://web.example", key),
            Err(ResolutionError::Configuration)
        ));
    }
    for url in [
        "not a URL",
        "http://web.example",
        "https://user:password@web.example",
        "https://web.example?query=true",
        "https://web.example#fragment",
    ] {
        assert!(matches!(
            ControlPlaneConfig::new(url, SERVICE_KEY),
            Err(ResolutionError::Configuration)
        ));
    }
    for url in [
        "https://web.example",
        "http://127.0.0.1:3000",
        "http://[::1]:3000",
    ] {
        assert!(ControlPlaneConfig::new(url, SERVICE_KEY).is_ok());
    }
}

#[test]
fn plain_http_web_configuration_only_relaxes_the_https_requirement() {
    assert!(ControlPlaneConfig::with_plain_http("http://web.example", SERVICE_KEY).is_ok());
    for url in [
        "ftp://web.example",
        "http://user:password@web.example",
        "http://web.example?query=true",
        "http://web.example#fragment",
    ] {
        assert!(matches!(
            ControlPlaneConfig::with_plain_http(url, SERVICE_KEY),
            Err(ResolutionError::Configuration)
        ));
    }
    assert!(matches!(
        ControlPlaneConfig::with_plain_http("http://web.example", " "),
        Err(ResolutionError::Configuration)
    ));
}

#[test]
fn decodes_v2_steps_only_direct_and_virtual_model_responses() {
    let base_connection = serde_json::json!({
        "id": "connection-1",
        "name": "Primary OpenAI",
        "provider": "openai",
        "provider_model": "gpt-4.1",
        "api_format": "openai.responses",
        "base_url": "https://api.openai.com/v1",
        "extra_headers": {},
        "auth": { "type": "Bearer", "token": "private-provider-token" }
    });
    let attribution = serde_json::json!({
        "organization_id": "org-1",
        "project_id": "project-1",
        "key_id": "key-1",
        "user_id": "user-1",
        "key_metadata": {},
        "provider_connection_id": "connection-1"
    });
    let ingestion = serde_json::json!({
        "access_token": ingestion_token("org-1", "project-1"),
        "token_type": "Bearer",
        "expires_at": NOW + 300
    });

    // Direct v2 response: 1 step, 1 target, no top-level connection/pricing, no virtual_model.
    let direct_v2 = serde_json::to_vec(&serde_json::json!({
        "version": 2,
        "attribution": attribution,
        "ingestion_mode": "usage",
        "ingestion": ingestion,
        "steps": [{
            "strategy": "weighted",
            "targets": [{
                "connection": base_connection,
                "pricing": null,
                "weight": 100
            }]
        }]
    }))
    .unwrap();
    let direct = contracts::decode(&direct_v2, ApiFormat::OpenAiResponses, NOW).unwrap();
    assert!(direct.routing_plan().is_none());
    assert_eq!(direct.connection().id(), "connection-1");
    assert_eq!(direct.connection().provider_model(), "gpt-4.1");

    // Virtual model v2 response: multi-step with virtual_model, no top-level connection/pricing.
    let mut fallback_connection = base_connection.clone();
    fallback_connection["id"] = serde_json::json!("connection-2");
    fallback_connection["provider_model"] = serde_json::json!("gpt-5");
    let virtual_v2 = serde_json::to_vec(&serde_json::json!({
        "version": 2,
        "attribution": attribution,
        "ingestion_mode": "usage",
        "ingestion": ingestion,
        "virtual_model": { "id": "vm-1", "slug": "coding" },
        "steps": [
            {
                "strategy": "weighted",
                "targets": [{
                    "connection": base_connection,
                    "pricing": null,
                    "weight": 100
                }]
            },
            {
                "strategy": "weighted",
                "targets": [{
                    "connection": fallback_connection,
                    "pricing": null,
                    "weight": 100
                }]
            }
        ]
    }))
    .unwrap();
    let virtual_ctx = contracts::decode(&virtual_v2, ApiFormat::OpenAiResponses, NOW).unwrap();
    let plan = virtual_ctx
        .routing_plan()
        .expect("v2 virtual model carries routing_plan");
    assert_eq!(plan.virtual_model.slug, "coding");
    assert_eq!(plan.step_count(), 2);
    assert_eq!(virtual_ctx.connection().id(), "connection-1");
    assert_eq!(
        virtual_ctx
            .routing_target(1, 0)
            .unwrap()
            .connection
            .provider_model(),
        "gpt-5"
    );
}

fn v3_request_config_payload(version: u8, request_config: &Value) -> Vec<u8> {
    serde_json::to_vec(&serde_json::json!({
        "version": version,
        "attribution": {
            "organization_id": "org-1",
            "project_id": "project-1",
            "key_id": "key-1",
            "user_id": "user-1",
            "key_metadata": {},
            "provider_connection_id": "connection-1"
        },
        "ingestion_mode": "usage",
        "ingestion": {
            "access_token": ingestion_token("org-1", "project-1"),
            "token_type": "Bearer",
            "expires_at": NOW + 300
        },
        "virtual_model": { "id": "vm-1", "slug": "coding" },
        "steps": [{
            "strategy": "weighted",
            "targets": [{
                "connection": {
                    "id": "connection-1",
                    "name": "Primary OpenAI",
                    "provider": "openai",
                    "provider_model": "gpt-5",
                    "api_format": "openai.responses",
                    "base_url": "https://api.openai.com/v1",
                    "extra_headers": {},
                    "auth": { "type": "Bearer", "token": "private-provider-token" }
                },
                "pricing": null,
                "weight": 100,
                "request_config": request_config
            }]
        }]
    }))
    .unwrap()
}

#[test]
fn decodes_v3_request_config_and_rejects_request_config_on_v2() {
    let valid = v3_request_config_payload(
        3,
        &serde_json::json!({
            "default_params": { "max_tokens": 4096 },
            "override_params": { "temperature": 0, "output_config": { "effort": "medium" } },
            "drop_params": ["thinking", "tools[*].function.strict"],
            "timeout_ms": 15000,
            "ttft_timeout_ms": 5000,
            "retries": 2,
            "fallback_status_codes": [408, 429, 500, 503],
            "headers": {
                "set": { "anthropic-beta": "context-1m-2025-08-07" },
                "remove": ["x-legacy-flag"],
                "forward": ["x-tenant-id"]
            }
        }),
    );
    let ctx = contracts::decode(&valid, ApiFormat::OpenAiResponses, NOW).unwrap();
    let cfg = ctx
        .routing_target(0, 0)
        .unwrap()
        .request_config
        .as_ref()
        .expect("v3 request_config present");
    assert_eq!(cfg.timeout_ms, Some(15000));
    assert_eq!(cfg.ttft_timeout_ms, Some(5000));
    assert_eq!(cfg.retries, Some(2));
    assert_eq!(
        cfg.fallback_status_codes.as_deref(),
        Some(&[408, 429, 500, 503][..])
    );

    assert!(
        contracts::decode(
            &v3_request_config_payload(2, &serde_json::json!({ "timeout_ms": 15000 })),
            ApiFormat::OpenAiResponses,
            NOW,
        )
        .is_err()
    );
}

#[test]
fn drops_invalid_fallback_connection_without_rejecting_healthy_primary() {
    let payload = serde_json::to_vec(&serde_json::json!({
        "version": 3,
        "attribution": {
            "organization_id": "org-1",
            "project_id": "project-1",
            "key_id": "key-1",
            "user_id": "user-1",
            "key_metadata": {},
            "provider_connection_id": "connection-1"
        },
        "ingestion_mode": "usage",
        "ingestion": {
            "access_token": ingestion_token("org-1", "project-1"),
            "token_type": "Bearer",
            "expires_at": NOW + 300
        },
        "virtual_model": { "id": "vm-1", "slug": "coding" },
        "steps": [
            {
                "strategy": "weighted",
                "targets": [{
                    "connection": {
                        "id": "connection-1",
                        "name": "Primary OpenAI",
                        "provider": "openai",
                        "provider_model": "gpt-5",
                        "api_format": "openai.responses",
                        "base_url": "https://api.openai.com/v1",
                        "extra_headers": {},
                        "auth": { "type": "Bearer", "token": "private-provider-token" }
                    },
                    "pricing": null,
                    "weight": 100
                }]
            },
            {
                "strategy": "weighted",
                "targets": [{
                    "connection": {
                        "id": "connection-bad",
                        "name": "Broken Fallback",
                        "provider": "openai",
                        "provider_model": "gpt-4.1",
                        "api_format": "openai.responses",
                        "base_url": "ftp://invalid-scheme.example/v1",
                        "extra_headers": {},
                        "auth": { "type": "Bearer", "token": "sk-bad" }
                    },
                    "pricing": null,
                    "weight": 100
                }]
            }
        ]
    }))
    .unwrap();

    let ctx = contracts::decode(&payload, ApiFormat::OpenAiResponses, NOW).unwrap();
    let plan = ctx.routing_plan().expect("virtual model plan");
    assert_eq!(plan.step_count(), 1);
    assert_eq!(ctx.connection().id(), "connection-1");
}

#[test]
fn rejects_v3_forbidden_headers_reserved_params_and_invalid_bounds() {
    for forbidden in [
        "authorization",
        "x-api-key",
        "api-key",
        "x-goog-api-key",
        "x-amz-security-token",
        "langfuse-session-id",
        "x-langfuse-trace-id",
        "host",
        "content-length",
        "content-type",
        "proxy-authorization",
        "metadata-flavor",
        "x-aws-ec2-metadata-token",
        "cookie",
    ] {
        for bad_headers in [
            serde_json::json!({ "set": { forbidden: "value" } }),
            serde_json::json!({ "remove": [forbidden] }),
            serde_json::json!({ "forward": [forbidden] }),
        ] {
            let payload =
                v3_request_config_payload(3, &serde_json::json!({ "headers": bad_headers }));
            assert!(
                contracts::decode(&payload, ApiFormat::OpenAiResponses, NOW).is_err(),
                "expected forbidden header {forbidden} to be rejected in {bad_headers}"
            );
        }
    }

    for invalid_config in [
        serde_json::json!({ "override_params": { "model": "other" } }),
        serde_json::json!({ "default_params": { "stream": false } }),
        serde_json::json!({ "drop_params": ["model"] }),
        serde_json::json!({ "drop_params": ["stream"] }),
        serde_json::json!({ "timeout_ms": 500 }),
        serde_json::json!({ "timeout_ms": 700_000 }),
        serde_json::json!({ "ttft_timeout_ms": 200_000 }),
        serde_json::json!({ "timeout_ms": 5_000, "ttft_timeout_ms": 10_000 }),
        serde_json::json!({ "retries": 4 }),
        serde_json::json!({ "fallback_status_codes": [] }),
        serde_json::json!({ "fallback_status_codes": [200] }),
    ] {
        let payload = v3_request_config_payload(3, &invalid_config);
        assert!(
            contracts::decode(&payload, ApiFormat::OpenAiResponses, NOW).is_err(),
            "expected invalid request_config to be rejected: {invalid_config}"
        );
    }
}
