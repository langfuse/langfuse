use super::*;
use crate::{
    config::{DEFAULT_MAX_REQUEST_BYTES as MAX_REQUEST_BYTES, ExecutionLimits, RequestLimits},
    providers::{ProviderLimits, ProviderTransport, model_list::codex::CodexModelSource},
    resolution::ApiFormat,
    test_support::{FakeServer, resolution_response, resolution_response_for},
};
use axum::body::to_bytes;
use futures_util::{StreamExt, stream};
use serde_json::json;
use std::{
    convert::Infallible,
    io::Write,
    sync::atomic::{AtomicBool, Ordering},
    time::Duration,
};
use tokio::{net::TcpListener, sync::oneshot, task::JoinHandle};
use tower::ServiceExt;

/// The budget fits one request: any held reservation leaves less than the overhead.
fn single_request_memory() -> RequestLimits {
    RequestLimits {
        max_request_bytes: MAX_REQUEST_BYTES,
        memory_budget_bytes: 2 * MAX_REQUEST_BYTES + 1,
        request_overhead_bytes: MAX_REQUEST_BYTES + 1,
    }
}

/// Declare an oversized upload without writing bytes after the gateway rejects its headers.
fn oversized_body() -> reqwest::Body {
    reqwest::Body::wrap_stream(stream::pending::<Result<&'static [u8], Infallible>>())
}

struct Gateway {
    url: String,
    shutdown: Option<oneshot::Sender<()>>,
    task: JoinHandle<std::io::Result<()>>,
    app: Router,
}

#[tokio::test]
async fn held_memory_rejects_others_until_its_holder_ends() {
    let entered = Arc::new(tokio::sync::Notify::new());
    let started = entered.clone();
    let web = FakeServer::start(move |request| {
        let started = started.clone();
        async move {
            let authorization = request.headers()[header::AUTHORIZATION].to_str().unwrap();
            if request.uri().path() == "/api/internal/ai-gateway/v1/models"
                || authorization == "Bearer stalled"
            {
                started.notify_one();
                return std::future::pending().await;
            }
            if authorization == "Bearer invalid" {
                return Response::builder()
                    .status(StatusCode::UNAUTHORIZED)
                    .body(Body::empty())
                    .unwrap();
            }
            resolution_response("provider")
        }
    })
    .await;
    let provider = FakeServer::start(|_| async { Response::new(Body::empty()) }).await;
    let gateway = Gateway::start(Some(
        InferenceService::for_test(
            web.control_plane(),
            ProviderTransport::for_test(provider.url.clone(), ProviderLimits::default()),
        )
        .with_request_limits(single_request_memory()),
    ))
    .await;
    let inference = |key: &str, body: Body| {
        Request::post("/openai/v1/responses")
            .header(header::AUTHORIZATION, key)
            .body(body)
            .unwrap()
    };
    let model = || Body::from(r#"{"model":"Production key:test"}"#);
    let stalled_upload = || {
        let entered = entered.clone();
        Body::from_stream(stream::once(async move {
            entered.notify_one();
            std::future::pending::<Result<Bytes, Infallible>>().await
        }))
    };
    let holders = [
        ("resolution", inference("Bearer stalled", model())),
        ("upload", inference("Bearer upload", stalled_upload())),
        (
            "model catalog",
            Request::get("/openai/v1/models")
                .header(header::AUTHORIZATION, "Bearer models")
                .body(Body::empty())
                .unwrap(),
        ),
    ];

    for (calls, (holder, request)) in (1..).zip(holders) {
        let mut held = Box::pin(gateway.app.clone().oneshot(request));
        tokio::time::timeout(Duration::from_secs(2), async {
            tokio::select! {
                () = entered.notified() => {},
                _ = &mut held => panic!("{holder} should remain pending"),
            }
        })
        .await
        .unwrap();
        let body_polled = Arc::new(AtomicBool::new(false));
        let observed = body_polled.clone();
        let body = Body::from_stream(stream::once(async move {
            observed.store(true, Ordering::SeqCst);
            Ok::<_, Infallible>(Bytes::from_static(br#"{"model":"Production key:test"}"#))
        }));
        let busy = gateway
            .app
            .clone()
            .oneshot(inference("Bearer valid", body))
            .await
            .unwrap();
        assert_eq!(busy.status(), StatusCode::SERVICE_UNAVAILABLE, "{holder}");
        assert!(!body_polled.load(Ordering::SeqCst), "{holder}");

        drop(held);
        // A rejected request must release its memory too, or the next call gets 503.
        for (key, status) in [
            ("Bearer invalid", StatusCode::UNAUTHORIZED),
            ("Bearer valid", StatusCode::OK),
        ] {
            let response = gateway
                .app
                .clone()
                .oneshot(inference(key, model()))
                .await
                .unwrap();
            assert_eq!(response.status(), status, "{holder}");
        }
        assert_eq!(provider.calls(), calls, "{holder}");
    }
}

#[tokio::test]
async fn model_catalog_memory_covers_the_catalog_until_it_is_read_or_stalls() {
    let entry = r#"{"id":"Production key:gpt-4.1","provider":"OPENAI","canonicalSlug":"gpt-4.1","displayName":"GPT-4.1","createdAt":"1970-01-01T00:00:10.000Z"}"#;
    let catalog = format!(r#"{{"data":[{}]}}"#, vec![entry; 2000].join(","));
    let catalog_bytes = catalog.len();
    let web = FakeServer::start(move |_| {
        let catalog = catalog.clone();
        async move {
            Response::builder()
                .header("content-type", "application/json")
                .body(Body::from(catalog))
                .unwrap()
        }
    })
    .await;
    let provider = FakeServer::start(|_| async { Response::new(Body::empty()) }).await;
    let overhead = 1024;
    let gateway = Gateway::start(Some(
        InferenceService::for_test(
            web.control_plane(),
            ProviderTransport::for_test(
                provider.url.clone(),
                ProviderLimits {
                    execution: ExecutionLimits {
                        stall_timeout: Duration::from_millis(500),
                        ..ExecutionLimits::default()
                    },
                },
            ),
        )
        .with_request_limits(RequestLimits {
            max_request_bytes: MAX_REQUEST_BYTES,
            memory_budget_bytes: 2 * overhead + 3 * catalog_bytes - 1,
            request_overhead_bytes: overhead,
        }),
    ))
    .await;
    let catalog_request = || {
        gateway.app.clone().oneshot(
            Request::get("/openai/v1/models")
                .header(header::AUTHORIZATION, "Bearer models")
                .body(Body::empty())
                .unwrap(),
        )
    };

    let unread = catalog_request().await.unwrap();
    assert_eq!(unread.status(), StatusCode::OK);
    assert_eq!(
        catalog_request().await.unwrap().status(),
        StatusCode::SERVICE_UNAVAILABLE
    );
    let body = to_bytes(unread.into_body(), usize::MAX).await.unwrap();
    assert_eq!(
        serde_json::from_slice::<serde_json::Value>(&body).unwrap()["data"]
            .as_array()
            .unwrap()
            .len(),
        2000
    );

    let stalled = catalog_request().await.unwrap();
    tokio::time::sleep(Duration::from_millis(700)).await;
    assert_eq!(catalog_request().await.unwrap().status(), StatusCode::OK);
    assert!(to_bytes(stalled.into_body(), usize::MAX).await.is_err());
}

impl Gateway {
    async fn start(inference: Option<InferenceService>) -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let state = if inference.is_some() {
            GatewayLifecycleState::default()
        } else {
            GatewayLifecycleState::unconfigured()
        };
        let app = crate::server::router(state.clone()).merge(router(inference, state.clone()));
        let (shutdown, signal) = oneshot::channel();
        let task = tokio::spawn(crate::server::serve(
            listener,
            app.clone(),
            state,
            async {
                let _ = signal.await;
            },
            Duration::from_secs(1),
        ));
        let client = reqwest::Client::new();
        for _ in 0..100 {
            if client.get(format!("{url}/health")).send().await.is_ok() {
                return Self {
                    url,
                    shutdown: Some(shutdown),
                    task,
                    app,
                };
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        panic!("gateway did not start");
    }

    fn post(&self) -> reqwest::RequestBuilder {
        reqwest::Client::new().post(format!("{}/openai/v1/responses", self.url))
    }

    fn chat_completions(&self) -> reqwest::RequestBuilder {
        reqwest::Client::new().post(format!("{}/openai/v1/chat/completions", self.url))
    }

    fn compact(&self) -> reqwest::RequestBuilder {
        reqwest::Client::new().post(format!("{}/openai/v1/responses/compact", self.url))
    }

    fn models(&self) -> reqwest::RequestBuilder {
        reqwest::Client::new().get(format!("{}/openai/v1/models", self.url))
    }

    fn model_list(&self, query: &str) -> reqwest::RequestBuilder {
        reqwest::Client::new()
            .get(format!("{}/openai/v1/models{query}", self.url))
            .bearer_auth("gateway-key")
    }

    async fn listed_models(&self, query: &str) -> serde_json::Value {
        let response = self.model_list(query).send().await.unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        serde_json::from_slice(&response.bytes().await.unwrap()).unwrap()
    }

    fn messages(&self) -> reqwest::RequestBuilder {
        reqwest::Client::new().post(format!("{}/anthropic/v1/messages", self.url))
    }
}

/// Returns the response's `langfuse-request-id` after checking it is a canonical `UUIDv7`.
fn request_id(response: &reqwest::Response) -> String {
    let id = response.headers()["langfuse-request-id"]
        .to_str()
        .unwrap()
        .to_owned();
    assert_eq!(id.len(), 36, "{id}");
    for (index, byte) in id.bytes().enumerate() {
        if [8, 13, 18, 23].contains(&index) {
            assert_eq!(byte, b'-', "{id}");
        } else {
            assert!(matches!(byte, b'0'..=b'9' | b'a'..=b'f'), "{id}");
        }
    }
    assert_eq!(id.as_bytes()[14], b'7', "{id}");
    assert!(
        matches!(id.as_bytes()[19], b'8' | b'9' | b'a' | b'b'),
        "{id}"
    );
    id
}

/// A request that never reaches the provider has no generation, and names only
/// its tenant, and only if it was resolved.
fn assert_pre_upstream_headers(headers: &HeaderMap, resolved: bool) {
    assert!(!headers.contains_key("langfuse-trace-id"));
    assert!(!headers.contains_key("langfuse-observation-id"));
    for name in ["langfuse-organization-id", "langfuse-project-id"] {
        assert_eq!(headers.contains_key(name), resolved, "{name}");
    }
    for name in [
        "langfuse-provider",
        "langfuse-provider-connection-id",
        "langfuse-model",
    ] {
        assert!(!headers.contains_key(name), "{name}");
    }
}

#[tokio::test]
#[expect(
    clippy::too_many_lines,
    reason = "the table keeps native error envelope coverage in one place"
)]
async fn every_error_carries_a_fresh_request_id_in_its_header_and_native_body() {
    let web = FakeServer::start(|request| async move {
        if request.headers().get(header::AUTHORIZATION)
            == Some(&header::HeaderValue::from_static("Bearer valid"))
        {
            let body = to_bytes(request.into_body(), 1024).await.unwrap();
            let api_format =
                serde_json::from_slice::<serde_json::Value>(&body).unwrap()["apiFormat"].clone();
            return resolution_response_for(
                serde_json::from_value(api_format).unwrap(),
                "provider-secret",
            );
        }
        Response::builder()
            .status(StatusCode::UNAUTHORIZED)
            .body(Body::empty())
            .unwrap()
    })
    .await;
    let provider = FakeServer::start(|_| async { Response::new(Body::empty()) }).await;
    let unconfigured = Gateway::start(None).await;
    let configured = Gateway::start(Some(inference(&web, &provider))).await;
    let mut seen = std::collections::HashSet::new();
    for (request, status, anthropic, resolved) in [
        (
            unconfigured.post(),
            StatusCode::SERVICE_UNAVAILABLE,
            false,
            false,
        ),
        (
            unconfigured.messages(),
            StatusCode::SERVICE_UNAVAILABLE,
            true,
            false,
        ),
        (configured.post(), StatusCode::UNAUTHORIZED, false, false),
        (
            unconfigured.chat_completions(),
            StatusCode::SERVICE_UNAVAILABLE,
            false,
            false,
        ),
        (
            configured
                .chat_completions()
                .bearer_auth("rejected")
                .body(r#"{"model":"Production key:test"}"#),
            StatusCode::UNAUTHORIZED,
            false,
            false,
        ),
        (
            configured
                .chat_completions()
                .bearer_auth("valid")
                .header(header::CONTENT_LENGTH, (MAX_REQUEST_BYTES + 1).to_string())
                .body(oversized_body()),
            StatusCode::PAYLOAD_TOO_LARGE,
            false,
            false,
        ),
        (
            configured
                .post()
                .bearer_auth("rejected")
                .body(r#"{"model":"Production key:test"}"#),
            StatusCode::UNAUTHORIZED,
            false,
            false,
        ),
        (
            configured
                .messages()
                .header("x-api-key", "rejected")
                .body(r#"{"model":"Production key:test"}"#),
            StatusCode::UNAUTHORIZED,
            true,
            false,
        ),
        (
            configured
                .post()
                .bearer_auth("valid")
                .header(header::CONTENT_LENGTH, (MAX_REQUEST_BYTES + 1).to_string())
                .body(oversized_body()),
            StatusCode::PAYLOAD_TOO_LARGE,
            false,
            false,
        ),
    ] {
        let response = request
            .header("x-request-id", "client-request")
            .send()
            .await
            .unwrap();
        assert_eq!(response.status(), status);
        let id = request_id(&response);
        assert_pre_upstream_headers(response.headers(), resolved);
        let body: serde_json::Value =
            serde_json::from_slice(&response.bytes().await.unwrap()).unwrap();
        assert_eq!(body["request_id"], id.as_str());
        if anthropic {
            assert_eq!(body["type"], "error");
            assert!(body["error"]["type"].is_string());
        } else {
            assert!(body["error"]["code"].is_string());
        }
        assert!(seen.insert(id), "request IDs must be unique");
    }
    assert_eq!(provider.calls(), 0);
}

#[tokio::test]
async fn resolved_requests_name_their_tenant_and_the_provider_connection_sent_to() {
    let web = FakeServer::start(|request| async move {
        let body = to_bytes(request.into_body(), 1024).await.unwrap();
        let api_format =
            serde_json::from_slice::<serde_json::Value>(&body).unwrap()["apiFormat"].clone();
        resolution_response_for(
            serde_json::from_value(api_format).unwrap(),
            "provider-secret",
        )
    })
    .await;
    let provider = FakeServer::start(|_| async {
        Response::builder()
            .header("content-type", "application/json")
            .body(Body::from("{}"))
            .unwrap()
    })
    .await;
    let gateway = Gateway::start(Some(inference(&web, &provider))).await;
    let client = reqwest::Client::new();
    let anthropic = |path: &str, body: &'static str| {
        client
            .post(format!("{}/anthropic/v1/{path}", gateway.url))
            .header("x-api-key", "gateway-anthropic")
            .header("content-type", "application/json")
            .body(body)
    };
    for (request, provider_type) in [
        (
            anthropic(
                "messages/count_tokens",
                r#"{"messages":[],"model":"Production key:claude-opus-4-1"}"#,
            ),
            "anthropic",
        ),
        (
            anthropic(
                "messages",
                r#"{"model":"Production key:claude-opus-4-1","messages":[]}"#,
            ),
            "anthropic",
        ),
    ] {
        let response = request.send().await.unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        let headers = response.headers();
        let header = |name: &str| headers.get(name).map(|value| value.to_str().unwrap());
        assert_eq!(header("langfuse-organization-id"), Some("org-1"));
        assert_eq!(header("langfuse-project-id"), Some("project-1"));
        assert_eq!(header("langfuse-provider"), Some(provider_type));
        assert_eq!(
            header("langfuse-provider-connection-id"),
            Some("connection-1")
        );
        // The model is an operator-side span and log field only.
        assert_eq!(header("langfuse-model"), None);
    }
    assert_eq!(provider.calls(), 2);
}

impl Drop for Gateway {
    fn drop(&mut self) {
        self.task.abort();
    }
}

fn inference(web: &FakeServer, provider: &FakeServer) -> InferenceService {
    InferenceService::for_test(
        web.control_plane(),
        ProviderTransport::for_test(format!("{}/v1", provider.url), ProviderLimits::default()),
    )
}

#[tokio::test]
async fn native_json_and_sse_traverse_resolution_and_relay() {
    let web = FakeServer::start(|request| async move {
        assert_eq!(request.uri(), "/api/internal/ai-gateway/v1/resolve");
        assert!(
            request
                .headers()
                .contains_key("langfuse-gateway-authorization")
        );
        let key = request.headers()[header::AUTHORIZATION]
            .to_str()
            .unwrap()
            .to_owned();
        let body: serde_json::Value =
            serde_json::from_slice(&to_bytes(request.into_body(), 1024).await.unwrap()).unwrap();
        assert_eq!(body["apiFormat"], "openai.responses");
        assert!(matches!(
            body["model"].as_str(),
            Some("Production key:unchanged" | "Production key:anything")
        ));
        resolution_response(if key == "Bearer gateway-json" {
            "provider-json"
        } else {
            "provider-sse"
        })
    })
    .await;
    let provider = FakeServer::start(|request| async move {
        assert_eq!(request.uri(), "/v1/responses");
        assert!(!request.headers().contains_key("x-langfuse-project-id"));
        assert!(
            !request
                .headers()
                .contains_key("langfuse-gateway-authorization")
        );
        let key = request.headers()[header::AUTHORIZATION]
            .to_str()
            .unwrap()
            .to_owned();
        let body = to_bytes(request.into_body(), 4096).await.unwrap();
        if key == "Bearer provider-json" {
            assert_eq!(body, r#"{ "model":"provider-model", "unknown":true }"#);
            Response::builder()
                .header("content-type", "application/json")
                .body(Body::from("{\"output\":[]}"))
                .unwrap()
        } else {
            assert_eq!(key, "Bearer provider-sse");
            assert_eq!(body, r#"{"model":"provider-model","stream":true}"#);
            Response::builder()
                .header("content-type", "text/event-stream")
                .body(Body::from_stream(stream::iter([
                    Ok::<_, Infallible>("event: arbitrary\ndata: "),
                    Ok("hello\n\n"),
                ])))
                .unwrap()
        }
    })
    .await;
    let gateway = Gateway::start(Some(inference(&web, &provider))).await;
    let json = gateway
        .post()
        .bearer_auth("gateway-json")
        .header("x-langfuse-project-id", "attacker-project")
        .body("{ \"model\":\"Production key:unchanged\", \"unknown\":true }")
        .send();
    let sse = gateway
        .post()
        .bearer_auth("gateway-sse")
        .body(r#"{"model":"Production key:anything","stream":true}"#)
        .send();
    let (json, sse) = tokio::join!(json, sse);
    let json = json.unwrap();
    let sse = sse.unwrap();
    assert_eq!(json.status(), StatusCode::OK);
    assert_eq!(json.text().await.unwrap(), r#"{"output":[]}"#);
    assert_eq!(sse.headers()[header::CONTENT_TYPE], "text/event-stream");
    assert_eq!(
        sse.text().await.unwrap(),
        "event: arbitrary\ndata: hello\n\n"
    );
    assert_eq!(web.calls(), 2);
    assert_eq!(provider.calls(), 2);
}

#[tokio::test]
async fn compact_rewrites_model_and_models_come_from_the_control_plane() {
    let web = FakeServer::start(|request| async move {
        if request.uri().path() == "/api/internal/ai-gateway/v1/models" {
            assert_eq!(request.uri().query(), Some("api_format=openai.responses"));
            return Response::builder()
                .header("content-type", "application/json")
                .body(Body::from(
                    r#"{"data":[{"id":"Production key:gpt-4.1","provider":"OPENAI","canonicalSlug":"gpt-4.1","displayName":"GPT-4.1","createdAt":"1970-01-01T00:00:10.000Z"}]}"#,
                ))
                .unwrap();
        }
        resolution_response("provider-secret")
    })
    .await;
    let provider = FakeServer::start(|request| async move {
        let method = request.method().clone();
        let uri = request.uri().to_string();
        let body = to_bytes(request.into_body(), 4096).await.unwrap();
        match (method.as_str(), uri.as_str()) {
            ("POST", "/v1/responses/compact") => {
                assert_eq!(
                    body,
                    r#"{"model":"provider-model","encrypted_content":"opaque-ciphertext"}"#
                );
                Response::builder()
                    .header("content-type", "application/json")
                    .body(Body::from(
                        r#"{"id":"comp_1","object":"response.compaction","encrypted_content":"opaque-ciphertext"}"#,
                    ))
                    .unwrap()
            }
            other => panic!("unexpected provider request {other:?}"),
        }
    })
    .await;
    let gateway = Gateway::start(Some(inference(&web, &provider))).await;
    let compact = gateway
        .compact()
        .bearer_auth("gateway-key")
        .body(r#"{"model":"Production key:gpt-4.1","encrypted_content":"opaque-ciphertext"}"#)
        .send()
        .await
        .unwrap();
    assert_eq!(compact.status(), StatusCode::OK);
    assert_eq!(
        compact.text().await.unwrap(),
        r#"{"id":"comp_1","object":"response.compaction","encrypted_content":"opaque-ciphertext"}"#
    );
    let models = reqwest::Client::new()
        .get(format!(
            "{}/openai/v1/models?secret=query-canary",
            gateway.url
        ))
        .bearer_auth("gateway-key")
        .send()
        .await
        .unwrap();
    assert_eq!(models.status(), StatusCode::OK);
    assert_eq!(
        models.text().await.unwrap(),
        r#"{"object":"list","data":[{"id":"Production key:gpt-4.1","object":"model","created":10,"owned_by":"openai"}]}"#
    );
    assert_eq!(web.calls(), 2);
    assert_eq!(provider.calls(), 1);
}

#[tokio::test]
async fn codex_gets_the_models_it_can_use_with_their_reasoning_levels() {
    let limits = json!({ "allow_fast_mode": true, "max_reasoning_level": null });
    let entry =
        |id: &str, created: &str, targets: serde_json::Value, limits: &serde_json::Value| {
            catalog_entry(
                id,
                created,
                Some(json!({ "targets": targets, "requestLimits": limits })),
            )
        };
    let catalog = json!({ "data": [
        entry("router:new-model", "2026-02-01", json!([{ "provider": "OPENROUTER", "model": "vendor/new-model" }]), &limits),
        entry("xai:grok", "2026-01-01", json!([{
            "provider": "XAI", "model": "grok",
            "reasoningLevels": ["high", "none", "low"], "defaultReasoningLevel": "high",
        }]), &limits),
        entry("bedrock:openai.gpt-6-luna", "2026-01-01", json!([{ "provider": "BEDROCK", "model": "openai.gpt-6-luna" }]), &limits),
        entry("openai:gpt-6-luna", "2025-01-01", json!([{ "provider": "OPENAI", "model": "gpt-6-luna" }]), &limits),
        entry("openai-eu:gpt-6-luna", "2024-01-01", json!([{ "provider": "OPENAI", "model": "gpt-6-luna" }]), &limits),
        entry("bedrock:us.openai.gpt-6.1-sol", "2025-01-01", json!([{ "provider": "BEDROCK", "model": "us.openai.gpt-6.1-sol" }]),
            &json!({ "allow_fast_mode": true, "max_reasoning_level": "medium" })),
        entry("route:mixed", "2024-01-01", json!([
            { "provider": "OPENAI", "model": "gpt-6-luna" },
            { "provider": "VERCEL", "model": "vendor/other", "reasoningLevels": ["high", "minimal", "medium"] },
        ]), &limits),
        entry("openai:gpt-daybreak-blue-latest", "2026-01-01", json!([{ "provider": "OPENAI", "model": "gpt-daybreak-blue-latest" }]), &limits),
        entry("openai:codex-auto-review", "2026-01-01", json!([{ "provider": "OPENAI", "model": "codex-auto-review" }]), &limits),
        entry("openai:gpt-image", "2026-01-01", json!([{ "provider": "OPENAI", "model": "gpt-image" }]), &limits),
        catalog_entry("vertex:chat-only", "2026-01-01", None),
    ]});
    let web = serve_catalog(catalog.to_string()).await;
    let provider = FakeServer::start(|_| async { Response::new(Body::empty()) }).await;
    let gateway = Gateway::start(Some(inference(&web, &provider))).await;

    let codex = gateway.listed_models("?client_version=0.180.0").await;
    let listed: Vec<_> = codex["models"]
        .as_array()
        .unwrap()
        .iter()
        .map(|model| {
            let efforts: Vec<_> = model["supported_reasoning_levels"]
                .as_array()
                .unwrap()
                .iter()
                .map(|level| level["effort"].as_str().unwrap())
                .collect();
            json!([
                model["slug"],
                efforts.join(" "),
                model["default_reasoning_level"]
            ])
        })
        .collect();
    assert_eq!(
        json!(listed),
        json!([
            ["gpt-6-luna", "low medium high xhigh max", "medium"],
            [
                "gpt-daybreak-blue-latest",
                "low medium high xhigh max ultra",
                "low"
            ],
            ["bedrock:us.openai.gpt-6.1-sol", "low medium", "low"],
            ["openai:gpt-6-luna", "low medium high xhigh max", "medium"],
            ["router:new-model", "", null],
            ["xai:grok", "low high", "high"],
            ["route:mixed", "medium high", "medium"],
            [
                "openai-eu:gpt-6-luna",
                "low medium high xhigh max",
                "medium"
            ],
            [
                "bedrock:openai.gpt-6-luna",
                "low medium high xhigh max",
                "medium"
            ],
        ])
    );
    let [unprefixed, bedrock, openai] = [0, 2, 3].map(|index| &codex["models"][index]);
    assert_eq!(bedrock["service_tiers"], json!([]));
    assert_ne!(openai["service_tiers"], json!([]));
    assert_eq!(openai["default_service_tier"], json!(null));
    assert_eq!(openai["visibility"], "list");
    let mut built_in: serde_json::Value =
        serde_json::from_str(include_str!("../providers/model_list/codex/models.json")).unwrap();
    let built_in = built_in["models"]
        .as_array_mut()
        .unwrap()
        .iter_mut()
        .find(|model| model["slug"] == "gpt-6-luna")
        .unwrap();
    built_in["visibility"] = json!("hide");
    assert_eq!(unprefixed, built_in);

    let openai = gateway.listed_models("").await;
    assert_eq!(openai["object"], "list");
    assert_eq!(openai["data"].as_array().unwrap().len(), 11);
    assert_eq!(
        openai["data"][0],
        json!({ "id": "router:new-model", "object": "model", "created": 1_769_904_000, "owned_by": "openai" })
    );
}

#[tokio::test]
async fn codex_model_list_keeps_unprefixed_names_and_the_newest_models_within_its_size_limit() {
    let entries: Vec<_> = (10..99)
        .map(|day| {
            catalog_entry(
                &format!("router:model-{day}"),
                &format!("20{day}-01-01"),
                Some(json!({
                    "targets": [{ "provider": "OPENROUTER", "model": format!("model-{day}") }],
                    "requestLimits": { "allow_fast_mode": true, "max_reasoning_level": null },
                })),
            )
        })
        .collect();
    let web =
        serve_catalog(json!({ "data": entries, "openAiListingIncomplete": true }).to_string())
            .await;
    let provider = FakeServer::start(|_| async { Response::new(Body::empty()) }).await;
    let gateway = Gateway::start(Some(inference(&web, &provider))).await;

    let codex = gateway.listed_models("?client_version=0.180.0").await;
    let size = codex.to_string().len();
    assert!((900 * 1024..=1024 * 1024).contains(&size), "{size}");
    let models = codex["models"].as_array().unwrap();
    let (unprefixed, prefixed): (Vec<_>, Vec<_>) = models
        .iter()
        .partition(|model| model["visibility"] == "hide");
    assert_eq!(unprefixed.len(), 14);
    assert_eq!(unprefixed, models.iter().take(14).collect::<Vec<_>>());
    for (index, model) in prefixed.iter().enumerate() {
        assert_eq!(model["slug"], format!("router:model-{}", 98 - index));
    }

    let full_list = "?catalog=full&client_version=0.180.0";
    // Versions that do not accept gzip may still have the size limit.
    assert_eq!(gateway.listed_models(full_list).await, codex);
    let response = gateway
        .model_list(full_list)
        .header(header::ACCEPT_ENCODING, "zstd, gzip")
        .send()
        .await
        .unwrap();
    assert_eq!(response.headers()[header::CONTENT_ENCODING], "gzip");
    let compressed = response.bytes().await.unwrap();
    let full: serde_json::Value =
        serde_json::from_reader(flate2::read::GzDecoder::new(&compressed[..])).unwrap();
    let full = full["models"].as_array().unwrap();
    assert_eq!(full.len(), 14 + 89);
    assert_eq!(&full[..models.len()], models);
}

#[tokio::test]
async fn codex_model_metadata_comes_from_the_clients_version_once_fetched() {
    let web = serve_catalog(
        json!({ "data": [catalog_entry("openai:gpt-next", "2026-01-01", Some(json!({
            "targets": [{ "provider": "OPENAI", "model": "gpt-next" }],
            "requestLimits": { "allow_fast_mode": true, "max_reasoning_level": null },
        })))] })
        .to_string(),
    )
    .await;
    let provider = FakeServer::start(|_| async { Response::new(Body::empty()) }).await;
    let github = FakeServer::start(|request| async move {
        assert_eq!(
            request.uri(),
            "/openai/codex/rust-v0.200.1/codex-rs/models-manager/models.json"
        );
        assert!(!request.headers().contains_key(header::AUTHORIZATION));
        Response::new(Body::from(
            json!({ "models": [{
                "slug": "gpt-next", "priority": 1, "visibility": "list",
                "supported_reasoning_levels": [], "new_field": "kept",
            }] })
            .to_string(),
        ))
    })
    .await;
    let gateway = Gateway::start(Some(
        inference(&web, &provider)
            .with_codex_models(CodexModelSource::with_origin(&github.url).unwrap()),
    ))
    .await;

    for invalid in ["0.200.1/../..", "main", "0.200"] {
        let query = format!("?client_version={invalid}");
        assert_eq!(gateway.listed_models(&query).await, json!({ "models": [] }));
    }
    assert_eq!(github.calls(), 0);
    let fetched = tokio::time::timeout(Duration::from_secs(5), async {
        loop {
            let codex = gateway.listed_models("?client_version=0.200.1").await;
            if codex != json!({ "models": [] }) {
                return codex;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .unwrap();
    assert_eq!(fetched["models"][1]["slug"], "openai:gpt-next");
    assert_eq!(fetched["models"][1]["new_field"], "kept");
    assert_eq!(github.calls(), 1);
}

fn catalog_entry(
    id: &str,
    created: &str,
    responses: Option<serde_json::Value>,
) -> serde_json::Value {
    let mut entry = json!({
        "id": id,
        "provider": "OPENAI",
        "canonicalSlug": id,
        "displayName": id,
        "createdAt": format!("{created}T00:00:00.000Z"),
    });
    if let Some(responses) = responses {
        entry["responses"] = responses;
    }
    entry
}

async fn serve_catalog(catalog: String) -> FakeServer {
    FakeServer::start(move |_| {
        let catalog = catalog.clone();
        async move {
            Response::builder()
                .header("content-type", "application/json")
                .body(Body::from(catalog))
                .unwrap()
        }
    })
    .await
}

#[tokio::test]
async fn model_routes_request_the_matching_control_plane_catalog() {
    let web = FakeServer::start(|request| async move {
        assert_eq!(request.uri().path(), "/api/internal/ai-gateway/v1/models");
        let api_format = request
            .uri()
            .query()
            .unwrap()
            .strip_prefix("api_format=")
            .unwrap();
        let body = match api_format {
            "openai.responses" => {
                r#"{"data":[{"id":"Production key:gpt-4.1","provider":"OPENAI","canonicalSlug":"gpt-4.1","displayName":"GPT-4.1","createdAt":"1970-01-01T00:00:10.000Z"}]}"#
            }
            "anthropic.messages" => {
                r#"{"data":[{"id":"Production key:claude-sonnet-4-5","provider":"ANTHROPIC","canonicalSlug":"claude-sonnet-4-5","displayName":"Claude Sonnet 4.5","createdAt":"2026-01-01T00:00:00.000Z"}]}"#
            }
            other => panic!("unexpected API format {other}"),
        };
        Response::builder()
            .header("content-type", "application/json")
            .body(Body::from(body))
            .unwrap()
    })
    .await;
    let provider = FakeServer::start(|request| async move {
        panic!("model catalog must not reach a provider: {}", request.uri())
    })
    .await;
    let gateway = Gateway::start(Some(inference(&web, &provider))).await;
    for (path, credential, expected) in [
        (
            "openai/v1/models",
            ("authorization", "Bearer gateway-openai"),
            r#"{"object":"list","data":[{"id":"Production key:gpt-4.1","object":"model","created":10,"owned_by":"openai"}]}"#,
        ),
        (
            "anthropic/v1/models",
            ("x-api-key", "gateway-anthropic"),
            r#"{"data":[{"type":"model","id":"Production key:claude-sonnet-4-5","display_name":"Claude Sonnet 4.5","created_at":"2026-01-01T00:00:00.000Z"}],"has_more":false,"first_id":"Production key:claude-sonnet-4-5","last_id":"Production key:claude-sonnet-4-5"}"#,
        ),
    ] {
        let response = reqwest::Client::new()
            .get(format!("{}/{path}", gateway.url))
            .header(credential.0, credential.1)
            .send()
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(response.text().await.unwrap(), expected);
    }
    assert_eq!(web.calls(), 2);
    assert_eq!(provider.calls(), 0);
}

fn header_map(pairs: &[(&'static str, &'static str)]) -> HeaderMap {
    pairs
        .iter()
        .map(|(name, value)| {
            (
                header::HeaderName::from_static(name),
                header::HeaderValue::from_static(value),
            )
        })
        .collect()
}

#[test]
fn extract_gateway_key_distinguishes_missing_and_invalid_credentials() {
    for (allow_x_api_key, pairs) in [
        (false, &[][..]),
        (false, &[("authorization", "")][..]),
        (false, &[("authorization", "   ")][..]),
        (false, &[("authorization", "Bearer")][..]),
        (false, &[("authorization", "Bearer   ")][..]),
        (true, &[("x-api-key", "")][..]),
        (true, &[("x-api-key", "   ")][..]),
        (
            true,
            &[("authorization", "Bearer \t "), ("x-api-key", "  ")][..],
        ),
    ] {
        assert!(
            matches!(
                extract_gateway_key(&header_map(pairs), allow_x_api_key),
                Err(InferenceHttpError::MissingCredential)
            ),
            "{pairs:?}"
        );
    }

    let with_empty_api_key =
        header_map(&[("x-api-key", ""), ("authorization", "Bearer valid-key")]);
    assert_eq!(
        extract_gateway_key(&with_empty_api_key, true).ok(),
        Some("valid-key")
    );
    assert!(matches!(
        extract_gateway_key(&header_map(&[("authorization", "Basic ")]), false),
        Err(InferenceHttpError::Credential)
    ));
}

const MISSING_CREDENTIAL_MESSAGE: &str =
    "No gateway credential was sent. Set your Langfuse gateway key as the API key.";
const INVALID_CREDENTIAL_MESSAGE: &str = "Invalid gateway credential";

#[tokio::test]
async fn malformed_credentials_skip_resolution_and_oversized_body_releases_memory() {
    let web = FakeServer::start(|_| async { resolution_response("provider-secret") }).await;
    let provider = FakeServer::start(|_| async { Response::new(Body::empty()) }).await;
    let service = InferenceService::for_test(
        web.control_plane(),
        ProviderTransport::for_test(provider.url.clone(), ProviderLimits::default()),
    )
    .with_request_limits(single_request_memory());
    let gateway = Gateway::start(Some(service)).await;
    let expected = |missing| {
        if missing {
            ("missing_api_key", MISSING_CREDENTIAL_MESSAGE)
        } else {
            ("invalid_api_key", INVALID_CREDENTIAL_MESSAGE)
        }
    };
    for (authorization, missing) in [
        (None, true),
        (Some(""), true),
        (Some("   "), true),
        (Some("Bearer"), true),
        (Some("Bearer "), true),
        (Some("Bearer   "), true),
        (Some("Basic abc"), false),
        (Some("Bearer key,other"), false),
        (Some("Bearer key extra"), false),
    ] {
        let mut request = gateway.post();
        if let Some(value) = authorization {
            request = request.header(header::AUTHORIZATION, value);
        }
        let response = request.send().await.unwrap();
        assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
        let body: serde_json::Value =
            serde_json::from_slice(&response.bytes().await.unwrap()).unwrap();
        let (code, message) = expected(missing);
        assert_eq!(body["error"]["code"], code);
        assert_eq!(body["error"]["message"], message);
    }
    let client = reqwest::Client::new();
    for (headers, missing) in [
        (&[][..], true),
        (&[("authorization", "Bearer ")][..], true),
        (&[("x-api-key", "   ")][..], true),
        (&[("authorization", "Basic abc")][..], false),
    ] {
        let mut request = client
            .post(format!("{}/mcp/docs", gateway.url))
            .header(header::CONTENT_TYPE, "application/json")
            .header("mcp-protocol-version", "2026-07-28")
            .body(r#"{"jsonrpc":"2.0","id":1,"method":"tools/list"}"#);
        for (name, value) in headers {
            request = request.header(*name, *value);
        }
        let response = request.send().await.unwrap();
        assert_eq!(response.status(), StatusCode::UNAUTHORIZED, "{headers:?}");
        let body: serde_json::Value =
            serde_json::from_slice(&response.bytes().await.unwrap()).unwrap();
        let (code, message) = expected(missing);
        assert_eq!(body["error"]["code"], code, "{headers:?}");
        assert_eq!(body["error"]["message"], message, "{headers:?}");
    }
    let mut headers = HeaderMap::new();
    headers.append(header::AUTHORIZATION, "Bearer one".parse().unwrap());
    headers.append(header::AUTHORIZATION, "Bearer two".parse().unwrap());
    assert_eq!(
        gateway
            .post()
            .headers(headers)
            .send()
            .await
            .unwrap()
            .status(),
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(web.calls(), 0);
    let response = gateway
        .post()
        .bearer_auth("valid-key")
        .header(header::CONTENT_LENGTH, (MAX_REQUEST_BYTES + 1).to_string())
        .body(oversized_body())
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::PAYLOAD_TOO_LARGE);
    assert_eq!(web.calls(), 0);
    assert_eq!(provider.calls(), 0);
    let next = gateway
        .post()
        .bearer_auth("valid-key")
        .body(r#"{"model":"Production key:test"}"#)
        .send()
        .await
        .unwrap();
    assert_eq!(next.status(), StatusCode::OK);
    assert_eq!(web.calls(), 1);
    assert_eq!(provider.calls(), 1);
}

#[tokio::test]
async fn compressed_request_bodies_are_explicitly_rejected() {
    let web = FakeServer::start(|_| async { resolution_response("provider-secret") }).await;
    let provider = FakeServer::start(|_| async { Response::new(Body::empty()) }).await;
    let gateway = Gateway::start(Some(inference(&web, &provider))).await;
    let mut encoder = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::default());
    encoder
        .write_all(br#"{"model":"connection:model","input":"hello"}"#)
        .unwrap();
    for (encoding, body) in [
        ("gzip", encoder.finish().unwrap()),
        (
            "zstd",
            b"encoded bytes are rejected before parsing".to_vec(),
        ),
    ] {
        let response = gateway
            .post()
            .bearer_auth("valid-key")
            .header(header::CONTENT_ENCODING, encoding)
            .header(header::CONTENT_TYPE, "application/json")
            .body(body)
            .send()
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::UNSUPPORTED_MEDIA_TYPE);
        let body: serde_json::Value =
            serde_json::from_slice(&response.bytes().await.unwrap()).unwrap();
        assert_eq!(body["error"]["code"], "unsupported_content_encoding");
    }
    assert_eq!(web.calls(), 0);
    assert_eq!(provider.calls(), 0);
}

#[tokio::test]
async fn requests_without_a_model_are_rejected_before_resolution() {
    let web = FakeServer::start(|_| async { resolution_response("provider-secret") }).await;
    let provider = FakeServer::start(|_| async { Response::new(Body::empty()) }).await;
    let gateway = Gateway::start(Some(inference(&web, &provider))).await;

    let response = gateway
        .post()
        .bearer_auth("valid-key")
        .header(header::CONTENT_TYPE, "application/json")
        .body(r#"{"prompt":{"id":"pmpt_123"}}"#)
        .send()
        .await
        .unwrap();

    assert_eq!(response.status(), StatusCode::BAD_REQUEST);
    let body: serde_json::Value = serde_json::from_slice(&response.bytes().await.unwrap()).unwrap();
    assert_eq!(body["error"]["code"], "invalid_body");
    assert_eq!(web.calls(), 0);
    assert_eq!(provider.calls(), 0);
}

#[tokio::test]
async fn resolution_failures_are_sanitized_and_never_call_provider() {
    let web = FakeServer::start(|request| async move {
        let key = request.headers()[header::AUTHORIZATION].to_str().unwrap();
        match key {
            "Bearer malformed" => Response::new(Body::from("secret malformed response")),
            "Bearer invalid-origin" => {
                let body = to_bytes(resolution_response("provider-secret").into_body(), 4096)
                    .await
                    .unwrap();
                let mut body: serde_json::Value = serde_json::from_slice(&body).unwrap();
                body["connection"]["base_url"] = "file:///etc/passwd".into();
                Response::new(Body::from(body.to_string()))
            }
            _ => {
                let status: u16 = key.strip_prefix("Bearer ").unwrap().parse().unwrap();
                Response::builder()
                    .status(status)
                    .body(Body::from("secret upstream error"))
                    .unwrap()
            }
        }
    })
    .await;
    let provider = FakeServer::start(|_| async { Response::new(Body::empty()) }).await;
    let gateway = Gateway::start(Some(inference(&web, &provider))).await;
    for (key, status) in [
        ("400", 400),
        ("401", 401),
        ("403", 403),
        ("404", 404),
        ("503", 503),
        ("malformed", 502),
        ("invalid-origin", 502),
    ] {
        let response = gateway
            .post()
            .bearer_auth(key)
            .body(r#"{"model":"Production key:test"}"#)
            .send()
            .await
            .unwrap();
        assert_eq!(response.status().as_u16(), status);
        let body = response.text().await.unwrap();
        assert!(!body.contains("secret"));
        assert!(serde_json::from_str::<serde_json::Value>(&body).unwrap()["error"].is_object());
    }
    assert_eq!(provider.calls(), 0);
}

#[tokio::test]
async fn slow_resolution_has_a_bounded_wait() {
    let web = FakeServer::start(|_| async {
        Response::new(Body::from_stream(stream::pending::<
            Result<&'static str, Infallible>,
        >()))
    })
    .await;
    let provider = FakeServer::start(|_| async { Response::new(Body::empty()) }).await;
    let gateway = Gateway::start(Some(inference(&web, &provider))).await;
    let resolution = tokio::time::timeout(
        Duration::from_secs(12),
        gateway
            .post()
            .bearer_auth("slow-resolution")
            .body(r#"{"model":"Production key:test"}"#)
            .send(),
    )
    .await
    .unwrap();
    assert_eq!(resolution.unwrap().status(), StatusCode::GATEWAY_TIMEOUT);
    assert_eq!(web.calls(), 1);
    assert_eq!(provider.calls(), 0);
}

#[tokio::test(start_paused = true)]
async fn a_stalled_request_body_times_out_at_the_read_deadline() {
    let web = FakeServer::start(|_| async { resolution_response("provider") }).await;
    let provider = FakeServer::start(|_| async { Response::new(Body::empty()) }).await;
    let service = inference(&web, &provider);
    // The 16 MiB default keeps the 10 MiB per 30 seconds minimum upload rate.
    assert_eq!(service.request_read_timeout(), Duration::from_secs(49));
    let gateway = Gateway::start(Some(service)).await;
    let stalled = Body::from_stream(stream::pending::<Result<&'static str, Infallible>>());
    let started = tokio::time::Instant::now();
    let request = gateway.app.clone().oneshot(
        Request::post("/openai/v1/responses")
            .header(header::AUTHORIZATION, "Bearer stalled-upload")
            .body(stalled)
            .unwrap(),
    );
    let response = tokio::time::timeout(Duration::from_secs(120), request)
        .await
        .expect("the router must bound the body read")
        .unwrap();
    assert_eq!(response.status(), StatusCode::REQUEST_TIMEOUT);
    assert_eq!(started.elapsed(), Duration::from_secs(49));
    let body = to_bytes(response.into_body(), 4096).await.unwrap();
    assert!(String::from_utf8_lossy(&body).contains("request_timeout"));
    assert_eq!(web.calls(), 0);
}

#[tokio::test]
async fn pre_header_provider_failures_export_the_status_returned_to_the_caller() {
    use crate::{resolution::ControlPlaneConfig, telemetry::Telemetry};
    use serde_json::Value;

    for expected in [StatusCode::GATEWAY_TIMEOUT, StatusCode::BAD_GATEWAY] {
        let (sent, mut received) = tokio::sync::mpsc::channel(1);
        let sink = FakeServer::start(move |request| {
            let sent = sent.clone();
            async move {
                let bytes = to_bytes(request.into_body(), 65536).await.unwrap();
                sent.send(crate::test_support::upload_json(&bytes))
                    .await
                    .unwrap();
                Response::new(Body::from("{}"))
            }
        })
        .await;
        let telemetry =
            Telemetry::for_test(&ControlPlaneConfig::new(&sink.url, "service-key").unwrap());
        let upstream = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let upstream_url = format!("http://{}", upstream.local_addr().unwrap());
        let upstream_task = tokio::spawn(async move {
            let (_connection, _) = upstream.accept().await.unwrap();
            if expected == StatusCode::GATEWAY_TIMEOUT {
                std::future::pending::<()>().await;
            }
        });
        let web = FakeServer::start(|_| async { resolution_response("provider-secret") }).await;
        let provider = ProviderTransport::for_test(
            upstream_url,
            ProviderLimits {
                execution: ExecutionLimits {
                    stall_timeout: Duration::from_millis(100),
                    ..ExecutionLimits::default()
                },
            },
        )
        .with_telemetry(telemetry.clone());
        let gateway = Gateway::start(Some(InferenceService::for_test(
            web.control_plane(),
            provider,
        )))
        .await;
        let response = gateway
            .post()
            .bearer_auth("gateway-key")
            .body(r#"{"model":"requested","input":"hello","stream":true}"#)
            .send()
            .await
            .unwrap();
        assert_eq!(response.status(), expected);
        let id = request_id(&response);
        let header = |name: &str| response.headers()[name].to_str().unwrap().to_owned();
        let (trace_id, observation_id) = (
            header("langfuse-trace-id"),
            header("langfuse-observation-id"),
        );
        let status = response.status();
        let body: Value = serde_json::from_slice(&response.bytes().await.unwrap()).unwrap();
        assert_eq!(body["request_id"], id.as_str());
        let payload = tokio::time::timeout(Duration::from_secs(2), received.recv())
            .await
            .unwrap()
            .unwrap();
        let span = &payload["resourceSpans"][0]["scopeSpans"][0]["spans"][0];
        assert_eq!(span["traceId"], trace_id.as_str());
        assert_eq!(span["spanId"], observation_id.as_str());
        let attrs = span["attributes"].as_array().unwrap();
        let metadata: Value = serde_json::from_str(
            attrs
                .iter()
                .find(|a| a["key"] == "langfuse.observation.metadata")
                .unwrap()["value"]["stringValue"]
                .as_str()
                .unwrap(),
        )
        .unwrap();
        assert_eq!(
            metadata["langfuse.gateway.response.status_code"],
            status.as_u16()
        );
        assert_eq!(metadata["langfuse.gateway.request.id"], id.as_str());
        assert!(
            metadata
                .get("langfuse.gateway.upstream.request.id")
                .is_none()
        );
        telemetry
            .shutdown(tokio::time::Instant::now() + Duration::from_secs(1))
            .await;
        assert_eq!(sink.calls(), 1);
        upstream_task.abort();
    }
}

#[tokio::test]
async fn chat_completions_streams_carry_the_request_and_generation_ids() {
    use crate::{resolution::ControlPlaneConfig, telemetry::Telemetry};
    use serde_json::Value;

    const CONTENT: &str = "data: {\"id\":\"chatcmpl-1\",\"choices\":[{\"index\":0,\"delta\":{\"content\":\"hi\"},\"finish_reason\":\"stop\"}],\"usage\":null}\n\n";
    const USAGE: &str = "data: {\"id\":\"chatcmpl-1\",\"choices\":[],\"usage\":{\"prompt_tokens\":2,\"completion_tokens\":1,\"total_tokens\":3}}\n\n";
    const DONE: &str = "data: [DONE]\n\n";
    let (sent, mut received) = tokio::sync::mpsc::channel(1);
    let sink = FakeServer::start(move |request| {
        let sent = sent.clone();
        async move {
            let bytes = to_bytes(request.into_body(), 65536).await.unwrap();
            sent.send(crate::test_support::upload_json(&bytes))
                .await
                .unwrap();
            Response::new(Body::from("{}"))
        }
    })
    .await;
    let telemetry =
        Telemetry::for_test(&ControlPlaneConfig::new(&sink.url, "service-key").unwrap());
    let (resolved, mut resolution_ids) = tokio::sync::mpsc::channel(1);
    let web = chat_completion_resolution_server(resolved).await;
    let provider = FakeServer::start(|request| async move {
        assert_eq!(request.uri(), "/v1/chat/completions");
        Response::builder()
            .header("content-type", "text/event-stream")
            .header("x-request-id", "req-upstream")
            .body(Body::from([CONTENT, USAGE, DONE].concat()))
            .unwrap()
    })
    .await;
    let gateway = Gateway::start(Some(InferenceService::for_test(
        web.control_plane(),
        ProviderTransport::for_test(format!("{}/v1", provider.url), ProviderLimits::default())
            .with_telemetry(telemetry.clone()),
    )))
    .await;
    let response = gateway
        .chat_completions()
        .bearer_auth("gateway-chat")
        .header("x-request-id", "client-request")
        .body(r#"{"model":"gpt-4.1-mini","messages":[],"stream":true}"#)
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let id = request_id(&response);
    let header = |name: &str| response.headers()[name].to_str().unwrap().to_owned();
    let (trace_id, observation_id) = (
        header("langfuse-trace-id"),
        header("langfuse-observation-id"),
    );
    assert_eq!(header("x-request-id"), "req-upstream");
    assert_eq!(
        response.text().await.unwrap(),
        [CONTENT, USAGE, DONE].concat()
    );
    assert_eq!(resolution_ids.recv().await.unwrap(), id);

    let payload = tokio::time::timeout(Duration::from_secs(2), received.recv())
        .await
        .unwrap()
        .unwrap();
    let span = &payload["resourceSpans"][0]["scopeSpans"][0]["spans"][0];
    assert_eq!(span["name"], "openai.chat-completions");
    assert_eq!(span["traceId"], trace_id.as_str());
    assert_eq!(span["spanId"], observation_id.as_str());
    let metadata: Value = serde_json::from_str(
        span["attributes"]
            .as_array()
            .unwrap()
            .iter()
            .find(|a| a["key"] == "langfuse.observation.metadata")
            .unwrap()["value"]["stringValue"]
            .as_str()
            .unwrap(),
    )
    .unwrap();
    assert_eq!(metadata["langfuse.gateway.request.id"], id.as_str());
    assert_eq!(
        metadata["langfuse.gateway.client.request.id"],
        "client-request"
    );
    assert_eq!(
        metadata["langfuse.gateway.upstream.request.id"],
        "req-upstream"
    );
    telemetry
        .shutdown(tokio::time::Instant::now() + Duration::from_secs(1))
        .await;
}

async fn chat_completion_resolution_server(
    resolved: tokio::sync::mpsc::Sender<String>,
) -> FakeServer {
    FakeServer::start(move |request| {
        let resolved = resolved.clone();
        async move {
            let id = request.headers()["langfuse-gateway-request-id"]
                .to_str()
                .unwrap()
                .to_owned();
            resolved.send(id).await.unwrap();
            resolution_response_for(ApiFormat::OpenAiChatCompletions, "provider-chat")
        }
    })
    .await
}

#[tokio::test]
async fn unconfigured_gateway_is_live_but_not_ready_and_inference_is_unavailable() {
    let gateway = Gateway::start(None).await;
    let client = reqwest::Client::new();
    assert_eq!(
        client
            .get(format!("{}/health", gateway.url))
            .send()
            .await
            .unwrap()
            .status(),
        StatusCode::OK
    );
    assert_eq!(
        client
            .get(format!("{}/ready", gateway.url))
            .send()
            .await
            .unwrap()
            .status(),
        StatusCode::SERVICE_UNAVAILABLE
    );
    assert_eq!(
        gateway.post().send().await.unwrap().status(),
        StatusCode::SERVICE_UNAVAILABLE
    );
    assert_eq!(
        gateway.models().send().await.unwrap().status(),
        StatusCode::SERVICE_UNAVAILABLE
    );
}

#[tokio::test]
async fn request_memory_is_held_through_stream_and_shutdown_drains_it() {
    let (release, released) = tokio::sync::watch::channel(false);
    let web = FakeServer::start(|_| async { resolution_response("provider") }).await;
    let provider = FakeServer::start(move |_| {
        let mut released = released.clone();
        async move {
            let stream = stream::once(async { Ok::<_, Infallible>("data: first\n\n") }).chain(
                stream::once(async move {
                    released.wait_for(|done| *done).await.unwrap();
                    Ok("data: last\n\n")
                }),
            );
            Response::builder()
                .header("content-type", "text/event-stream")
                .body(Body::from_stream(stream))
                .unwrap()
        }
    })
    .await;
    let service = InferenceService::for_test(
        web.control_plane(),
        ProviderTransport::for_test(provider.url.clone(), ProviderLimits::default()),
    )
    .with_request_limits(single_request_memory());
    let mut gateway = Gateway::start(Some(service)).await;
    let mut response = gateway
        .post()
        .bearer_auth("key")
        .body(r#"{"model":"Production key:test"}"#)
        .send()
        .await
        .unwrap();
    // The stream is still open, so the ID was sent with the initial headers.
    request_id(&response);
    assert_eq!(response.chunk().await.unwrap().unwrap(), "data: first\n\n");
    assert_eq!(
        gateway
            .post()
            .bearer_auth("key")
            .body(r#"{"model":"Production key:test"}"#)
            .send()
            .await
            .unwrap()
            .status(),
        StatusCode::SERVICE_UNAVAILABLE
    );
    assert_eq!(web.calls(), 1);
    assert_eq!(provider.calls(), 1);
    gateway.shutdown.take().unwrap().send(()).unwrap();
    assert!(!gateway.task.is_finished());
    release.send(true).unwrap();
    assert_eq!(response.text().await.unwrap(), "data: last\n\n");
    tokio::time::timeout(Duration::from_secs(2), &mut gateway.task)
        .await
        .unwrap()
        .unwrap()
        .unwrap();
}

#[tokio::test]
async fn client_disconnect_releases_memory_for_the_next_request() {
    let web = FakeServer::start(|_| async { resolution_response("provider") }).await;
    let provider = FakeServer::start(|_| async {
        let stream =
            stream::once(async { Ok::<_, Infallible>("data: first\n\n") }).chain(stream::pending());
        Response::builder()
            .header("content-type", "text/event-stream")
            .body(Body::from_stream(stream))
            .unwrap()
    })
    .await;
    let service = InferenceService::for_test(
        web.control_plane(),
        ProviderTransport::for_test(provider.url.clone(), ProviderLimits::default()),
    )
    .with_request_limits(single_request_memory());
    let gateway = Gateway::start(Some(service)).await;
    let mut first = gateway
        .post()
        .bearer_auth("key")
        .body(r#"{"model":"Production key:test"}"#)
        .send()
        .await
        .unwrap();
    assert_eq!(first.chunk().await.unwrap().unwrap(), "data: first\n\n");
    drop(first);
    let mut next = tokio::time::timeout(Duration::from_secs(2), async {
        loop {
            let response = gateway
                .post()
                .bearer_auth("key")
                .body(r#"{"model":"Production key:test"}"#)
                .send()
                .await
                .unwrap();
            if response.status() == StatusCode::OK {
                break response;
            }
            assert_eq!(response.status(), StatusCode::SERVICE_UNAVAILABLE);
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .unwrap();
    assert_eq!(next.chunk().await.unwrap().unwrap(), "data: first\n\n");
    assert!(web.calls() >= 2);
    assert_eq!(provider.calls(), 2);
}

fn anthropic_gateway_key(request: &Request<Body>) -> Option<String> {
    request
        .headers()
        .get(header::AUTHORIZATION)
        .and_then(|value| value.to_str().ok())
        .map(|value| value.trim_start_matches("Bearer ").to_owned())
}

#[tokio::test]
async fn anthropic_messages_accept_either_credential_header_and_relay_native_sse() {
    let web = FakeServer::start(|request| async move {
        let key = anthropic_gateway_key(&request).unwrap();
        assert_eq!(
            to_bytes(request.into_body(), 1024).await.unwrap(),
            r#"{"apiFormat":"anthropic.messages","model":"Production key:claude-sonnet-4-5","requestBytes":72}"#
        );
        if key == "gateway-anthropic" {
            resolution_response_for(ApiFormat::AnthropicMessages, "provider-anthropic")
        } else {
            Response::builder()
                .status(StatusCode::UNAUTHORIZED)
                .body(Body::empty())
                .unwrap()
        }
    })
    .await;
    let provider = FakeServer::start(|request| async move {
        assert_eq!(request.uri(), "/v1/messages");
        assert_eq!(request.headers()["x-api-key"], "provider-anthropic");
        assert_eq!(request.headers()["anthropic-version"], "2023-06-01");
        assert!(!request.headers().contains_key(header::AUTHORIZATION));
        assert_eq!(
            to_bytes(request.into_body(), 4096).await.unwrap(),
            r#"{"model":"provider-model","stream":true,"messages":[]}"#
        );
        Response::builder()
            .header("content-type", "text/event-stream")
            .header("request-id", "req_upstream")
            .body(Body::from_stream(stream::iter([
                Ok::<_, Infallible>("event: message_start\ndata: {\"type\":\"message_start\",\"message\":{\"id\":\"msg_1\",\"usage\":{\"input_tokens\":3,\"output_tokens\":1}}}\n\n"),
                Ok("event: ping\ndata: {\"type\":\"ping\"}\n\n"),
                Ok("event: message_stop\ndata: {\"type\":\"message_stop\"}\n\n"),
            ])))
            .unwrap()
    })
    .await;
    let gateway = Gateway::start(Some(inference(&web, &provider))).await;
    let client = reqwest::Client::new();
    // Claude Code sends x-api-key for ANTHROPIC_API_KEY, Authorization for
    // ANTHROPIC_AUTH_TOKEN, and both when a helper supplies one credential.
    for credential_headers in [
        vec![("x-api-key", "gateway-anthropic")],
        vec![("authorization", "Bearer gateway-anthropic")],
        vec![
            ("x-api-key", "gateway-anthropic"),
            ("authorization", "Bearer gateway-anthropic"),
        ],
    ] {
        let mut request = client
            .post(format!("{}/anthropic/v1/messages?beta=true", gateway.url))
            .header("anthropic-version", "2023-06-01")
            .header("content-type", "application/json")
            .body(r#"{"model":"Production key:claude-sonnet-4-5","stream":true,"messages":[]}"#);
        for (name, value) in credential_headers {
            request = request.header(name, value);
        }
        let response = request.send().await.unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(response.headers()["request-id"], "req_upstream");
        let body = response.text().await.unwrap();
        assert!(body.starts_with("event: message_start\n"));
        assert!(body.ends_with("event: message_stop\ndata: {\"type\":\"message_stop\"}\n\n"));
    }
    assert_eq!(web.calls(), 3);
    assert_eq!(provider.calls(), 3);
}

type EnvelopeCase = (
    &'static [(&'static str, &'static str)],
    StatusCode,
    &'static str,
    Option<&'static str>,
);

const ANTHROPIC_ENVELOPE_CASES: [EnvelopeCase; 12] = [
    (
        &[
            ("x-api-key", "real-anthropic-key"),
            ("authorization", "Bearer gateway-key"),
        ],
        StatusCode::UNAUTHORIZED,
        "authentication_error",
        Some("Conflicting gateway credentials in the Authorization and x-api-key headers"),
    ),
    (
        &[],
        StatusCode::UNAUTHORIZED,
        "authentication_error",
        Some(MISSING_CREDENTIAL_MESSAGE),
    ),
    (
        &[("authorization", "")],
        StatusCode::UNAUTHORIZED,
        "authentication_error",
        Some(MISSING_CREDENTIAL_MESSAGE),
    ),
    (
        &[("authorization", "Bearer ")],
        StatusCode::UNAUTHORIZED,
        "authentication_error",
        Some(MISSING_CREDENTIAL_MESSAGE),
    ),
    (
        &[("x-api-key", "")],
        StatusCode::UNAUTHORIZED,
        "authentication_error",
        Some(MISSING_CREDENTIAL_MESSAGE),
    ),
    (
        &[("x-api-key", "   ")],
        StatusCode::UNAUTHORIZED,
        "authentication_error",
        Some(MISSING_CREDENTIAL_MESSAGE),
    ),
    (
        &[("authorization", "Bearer "), ("x-api-key", "")],
        StatusCode::UNAUTHORIZED,
        "authentication_error",
        Some(MISSING_CREDENTIAL_MESSAGE),
    ),
    (
        &[("x-api-key", "bad key")],
        StatusCode::UNAUTHORIZED,
        "authentication_error",
        Some(INVALID_CREDENTIAL_MESSAGE),
    ),
    (
        &[("authorization", "Basic Zm9v")],
        StatusCode::UNAUTHORIZED,
        "authentication_error",
        Some(INVALID_CREDENTIAL_MESSAGE),
    ),
    (
        &[("x-api-key", "wrong-key")],
        StatusCode::UNAUTHORIZED,
        "authentication_error",
        Some(INVALID_CREDENTIAL_MESSAGE),
    ),
    (
        &[("x-api-key", "forbidden")],
        StatusCode::FORBIDDEN,
        "permission_error",
        None,
    ),
    (
        &[("x-api-key", "unrouted")],
        StatusCode::NOT_FOUND,
        "not_found_error",
        None,
    ),
];

#[tokio::test]
async fn anthropic_credential_conflicts_and_failures_use_the_native_error_envelope() {
    let web = FakeServer::start(|request| async move {
        let status = match anthropic_gateway_key(&request).as_deref() {
            Some("forbidden") => StatusCode::FORBIDDEN,
            Some("unrouted") => StatusCode::NOT_FOUND,
            _ => StatusCode::UNAUTHORIZED,
        };
        Response::builder()
            .status(status)
            .body(Body::from("private-web-body"))
            .unwrap()
    })
    .await;
    let provider = FakeServer::start(|_| async { Response::new(Body::empty()) }).await;
    let gateway = Gateway::start(Some(inference(&web, &provider))).await;
    let client = reqwest::Client::new();
    for (credential_headers, status, kind, message) in ANTHROPIC_ENVELOPE_CASES {
        let mut request = client
            .post(format!("{}/anthropic/v1/messages", gateway.url))
            .body(r#"{"model":"Production key:test"}"#);
        for (name, value) in credential_headers {
            request = request.header(*name, *value);
        }
        let response = request.send().await.unwrap();
        assert_eq!(response.status(), status, "{credential_headers:?}");
        let body: serde_json::Value =
            serde_json::from_str(&response.text().await.unwrap()).unwrap();
        assert_eq!(body["type"], "error", "{credential_headers:?}");
        assert_eq!(body["error"]["type"], kind, "{credential_headers:?}");
        assert!(body["error"]["message"].is_string());
        if let Some(message) = message {
            assert_eq!(body["error"]["message"], message);
        }
        assert!(!body.to_string().contains("private-web-body"));
    }
    // Conflicting, missing, or malformed credentials never reach Web; the three Web rejections do.
    assert_eq!(web.calls(), 3);
    assert_eq!(provider.calls(), 0);
}

#[tokio::test]
async fn model_policy_rejections_use_provider_native_permission_errors() {
    let web = FakeServer::start(|_| async {
        Response::builder()
            .status(StatusCode::FORBIDDEN)
            .header("langfuse-gateway-error-code", "model_not_allowed")
            .body(Body::from("private-web-body"))
            .unwrap()
    })
    .await;
    let provider = FakeServer::start(|_| async { Response::new(Body::empty()) }).await;
    let gateway = Gateway::start(Some(inference(&web, &provider))).await;

    let openai = gateway
        .post()
        .bearer_auth("gateway-key")
        .body(r#"{"model":"Production key:gpt-4.1"}"#)
        .send()
        .await
        .unwrap();
    assert_eq!(openai.status(), StatusCode::FORBIDDEN);
    let openai_body: serde_json::Value =
        serde_json::from_str(&openai.text().await.unwrap()).unwrap();
    assert_eq!(openai_body["error"]["type"], "permission_error");
    assert_eq!(openai_body["error"]["code"], "model_not_allowed");

    let anthropic = reqwest::Client::new()
        .post(format!("{}/anthropic/v1/messages", gateway.url))
        .header("x-api-key", "gateway-key")
        .body(r#"{"model":"Production key:claude-sonnet-4-5"}"#)
        .send()
        .await
        .unwrap();
    assert_eq!(anthropic.status(), StatusCode::FORBIDDEN);
    let anthropic_body: serde_json::Value =
        serde_json::from_str(&anthropic.text().await.unwrap()).unwrap();
    assert_eq!(anthropic_body["error"]["type"], "permission_error");
    assert_eq!(
        anthropic_body["error"]["message"],
        "Model is not allowed for this provider connection"
    );
    assert_eq!(web.calls(), 2);
    assert_eq!(provider.calls(), 0);
}

const RATE_LIMIT_MESSAGE: &str = "Langfuse AI Gateway rate limit exceeded: your organization's Hobby plan allows 100 requests per minute. Retry after 23s or upgrade your plan.";

#[tokio::test]
async fn organization_rate_limits_become_provider_native_429s_with_retry_after() {
    let web = FakeServer::start(|request| async move {
        let body: serde_json::Value =
            serde_json::from_slice(&to_bytes(request.into_body(), 1024).await.unwrap()).unwrap();
        assert_eq!(body["requestBytes"], 34);
        Response::builder()
            .status(StatusCode::TOO_MANY_REQUESTS)
            .header("retry-after", "23")
            .header("langfuse-gateway-error-code", "rate_limit_exceeded")
            .body(Body::from(
                serde_json::json!({
                    "error": RATE_LIMIT_MESSAGE,
                    "limit": "requests",
                    "organizationId": "org-1",
                })
                .to_string(),
            ))
            .unwrap()
    })
    .await;
    let provider = FakeServer::start(|_| async { Response::new(Body::empty()) }).await;
    let gateway = Gateway::start(Some(inference(&web, &provider))).await;

    let openai = gateway
        .post()
        .bearer_auth("gateway-key")
        .body(r#"{"model":"Production key:gpt-4.1"}"#)
        .send()
        .await
        .unwrap();
    assert_eq!(openai.status(), StatusCode::TOO_MANY_REQUESTS);
    assert_eq!(openai.headers()[header::RETRY_AFTER], "23");
    let openai_body: serde_json::Value =
        serde_json::from_str(&openai.text().await.unwrap()).unwrap();
    assert_eq!(openai_body["error"]["message"], RATE_LIMIT_MESSAGE);
    assert_eq!(openai_body["error"]["type"], "requests");
    assert_eq!(openai_body["error"]["code"], "rate_limit_exceeded");

    let anthropic = reqwest::Client::new()
        .post(format!("{}/anthropic/v1/messages", gateway.url))
        .header("x-api-key", "gateway-key")
        .body(r#"{"model":"Production key:gpt-4.1"}"#)
        .send()
        .await
        .unwrap();
    assert_eq!(anthropic.status(), StatusCode::TOO_MANY_REQUESTS);
    assert_eq!(anthropic.headers()[header::RETRY_AFTER], "23");
    let anthropic_body: serde_json::Value =
        serde_json::from_str(&anthropic.text().await.unwrap()).unwrap();
    assert_eq!(anthropic_body["type"], "error");
    assert_eq!(anthropic_body["error"]["type"], "rate_limit_error");
    assert_eq!(anthropic_body["error"]["message"], RATE_LIMIT_MESSAGE);
    assert_eq!(web.calls(), 2);
    assert_eq!(provider.calls(), 0);
}

/// A resolution for a key with a daily spend limit, changed by `edit`.
async fn spend_limited_resolution(edit: fn(&mut serde_json::Value)) -> Response<Body> {
    let bytes = to_bytes(resolution_response("provider-secret").into_body(), 4096)
        .await
        .unwrap();
    let mut body: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
    body["spend_limits"] = serde_json::json!([{
        "id": "limit-1", "scope": "api_key", "interval": "daily", "limit_usd": 10,
        "counting_started_at": 0,
    }]);
    body["pricing"] = serde_json::json!({
        "model_id": "model-1",
        "tiers": [{
            "id": "tier-1", "name": "Standard", "is_default": true, "priority": 0,
            "conditions": [], "prices": { "input": 0.000_001 },
        }],
    });
    edit(&mut body);
    Response::builder()
        .header("content-type", "application/json")
        .body(Body::from(body.to_string()))
        .unwrap()
}

async fn spend_limited_request(edit: fn(&mut serde_json::Value)) -> (StatusCode, String, usize) {
    spend_limited_request_with(edit, r#"{"model":"Production key:gpt-4.1"}"#).await
}

async fn spend_limited_request_with(
    edit: fn(&mut serde_json::Value),
    request_body: &'static str,
) -> (StatusCode, String, usize) {
    let web = FakeServer::start(move |_| spend_limited_resolution(edit)).await;
    let provider = FakeServer::start(|_| async { Response::new(Body::empty()) }).await;
    let gateway = Gateway::start(Some(inference(&web, &provider))).await;
    let response = gateway
        .post()
        .bearer_auth("gateway-key")
        .body(request_body)
        .send()
        .await
        .unwrap();
    let status = response.status();
    let body: serde_json::Value = serde_json::from_str(&response.text().await.unwrap()).unwrap();
    let code = body["error"]["code"].as_str().unwrap().to_owned();
    (status, code, provider.calls())
}

#[tokio::test]
async fn keys_with_spend_limits_fail_closed_without_spend_counters() {
    let (status, code, provider_calls) = spend_limited_request(|_| {}).await;
    assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!(code, "gateway_unavailable");
    assert_eq!(provider_calls, 0);
}

#[tokio::test]
async fn keys_with_spend_limits_reject_requests_they_cannot_price() {
    type Edit = fn(&mut serde_json::Value);
    let cases: [(Edit, &str); 2] = [
        (
            |body| body["pricing"] = serde_json::Value::Null,
            "spend_limit_unpriced_model",
        ),
        (
            |body| body["pricing"]["tiers"][0]["prices"] = serde_json::json!({}),
            "spend_limit_unpriced_model",
        ),
    ];
    for (edit, expected) in cases {
        let (status, code, provider_calls) = spend_limited_request(edit).await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert_eq!(code, expected);
        assert_eq!(provider_calls, 0);
    }
}

/// Moves the resolved connection into a virtual model with a target that keeps the
/// caller's parameters and a fallback target configured with `request_config`.
fn with_fallback_config(body: &mut serde_json::Value, request_config: &serde_json::Value) {
    let connection = body["connection"].take();
    let pricing = body["pricing"].take();
    let step = |request_config: &serde_json::Value| {
        serde_json::json!({
            "strategy": "weighted",
            "targets": [{
                "connection": connection, "pricing": pricing, "weight": 1,
                "request_config": request_config,
            }],
        })
    };
    body["version"] = 2.into();
    body["virtual_model"] = serde_json::json!({ "id": "vm-1", "slug": "coding" });
    body["steps"] = serde_json::json!([step(&serde_json::json!({})), step(request_config)]);
}

#[tokio::test]
async fn keys_with_spend_limits_reject_background_responses() {
    type Edit = fn(&mut serde_json::Value);
    const REJECTED: (StatusCode, &str) =
        (StatusCode::BAD_REQUEST, "spend_limit_background_request");
    // Past this check, the key fails closed on the missing spend counters.
    const PASSED: (StatusCode, &str) = (StatusCode::SERVICE_UNAVAILABLE, "gateway_unavailable");
    let direct: Edit = |_| {};
    let fallback_enables: Edit = |body| {
        with_fallback_config(
            body,
            &serde_json::json!({ "override_params": { "background": true } }),
        );
    };
    let fallback_drops: Edit = |body| {
        with_fallback_config(body, &serde_json::json!({ "drop_params": ["background"] }));
    };
    let every_target_drops: Edit = |body| {
        let drops = serde_json::json!({ "drop_params": ["background"] });
        with_fallback_config(body, &drops);
        body["steps"][0]["targets"][0]["request_config"] = drops;
    };
    let cases: [(Edit, &str, (StatusCode, &str)); 11] = [
        (direct, r#"{"model":"m","background":true}"#, REJECTED),
        (
            direct,
            r#"{"model":"m","background":true,"stream":true}"#,
            REJECTED,
        ),
        (
            direct,
            r#"{"model":"m","background":true,"background":false}"#,
            REJECTED,
        ),
        (direct, r#"{"model":"m","Background":true}"#, REJECTED),
        (direct, r#"{"model":"m","background":false}"#, PASSED),
        (direct, r#"{"model":"m","background":null}"#, PASSED),
        (fallback_enables, r#"{"model":"route:coding"}"#, REJECTED),
        (
            fallback_drops,
            r#"{"model":"route:coding","background":true}"#,
            REJECTED,
        ),
        (
            every_target_drops,
            r#"{"model":"route:coding","background":true}"#,
            PASSED,
        ),
        (
            every_target_drops,
            r#"{"model":"route:coding","Background":true}"#,
            REJECTED,
        ),
        (fallback_drops, r#"{"model":"route:coding"}"#, PASSED),
    ];
    for (edit, request, expected) in cases {
        let (status, code, provider_calls) = spend_limited_request_with(edit, request).await;
        assert_eq!((status, code.as_str()), expected, "{request}");
        assert_eq!(provider_calls, 0, "{request}");
    }
}

#[tokio::test]
async fn keys_with_spend_limits_compact_through_targets_that_enable_background() {
    let web = FakeServer::start(|_| {
        spend_limited_resolution(|body| {
            with_fallback_config(
                body,
                &serde_json::json!({ "override_params": { "background": true } }),
            );
        })
    })
    .await;
    let provider = FakeServer::start(|_| async { Response::new(Body::empty()) }).await;
    let gateway = Gateway::start(Some(inference(&web, &provider))).await;
    let response = gateway
        .compact()
        .bearer_auth("gateway-key")
        .body(r#"{"model":"route:coding"}"#)
        .send()
        .await
        .unwrap();
    // Past the background check, the key fails closed on the missing spend counters.
    assert_eq!(response.status(), StatusCode::SERVICE_UNAVAILABLE);
}

#[tokio::test]
async fn keys_without_spend_limits_forward_background_responses() {
    let web = FakeServer::start(|_| async { resolution_response("provider-secret") }).await;
    let provider = FakeServer::start(|_| async { Response::new(Body::from("{}")) }).await;
    let gateway = Gateway::start(Some(inference(&web, &provider))).await;
    let response = gateway
        .post()
        .bearer_auth("gateway-key")
        .body(r#"{"model":"m","background":true}"#)
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(provider.calls(), 1);
}

#[tokio::test]
async fn keys_with_spend_limits_charge_the_billed_cost_of_unpriced_models() {
    let (status, code, provider_calls) = spend_limited_request(|body| {
        body["pricing"] = serde_json::Value::Null;
        body["connection"]["provider"] = "openrouter".into();
    })
    .await;
    // Past the pricing check, the key fails closed on the missing spend counters.
    assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!(code, "gateway_unavailable");
    assert_eq!(provider_calls, 0);
}

#[tokio::test]
async fn keys_with_spend_limits_still_count_tokens() {
    let web = FakeServer::start(|_| async {
        let bytes = to_bytes(
            resolution_response_for(ApiFormat::AnthropicMessages, "provider-anthropic").into_body(),
            4096,
        )
        .await
        .unwrap();
        let mut body: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
        body["spend_limits"] = serde_json::json!([{
            "id": "limit-1", "scope": "api_key", "interval": "daily", "limit_usd": 10,
            "counting_started_at": 0,
        }]);
        Response::new(Body::from(body.to_string()))
    })
    .await;
    let provider = FakeServer::start(|_| async { Response::new(Body::from("{}")) }).await;
    let gateway = Gateway::start(Some(inference(&web, &provider))).await;
    let response = reqwest::Client::new()
        .post(format!(
            "{}/anthropic/v1/messages/count_tokens",
            gateway.url
        ))
        .header("x-api-key", "gateway-anthropic")
        .body(r#"{"model":"Production key:test"}"#)
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(provider.calls(), 1);
}

#[tokio::test]
async fn spend_limit_rejections_are_recorded_as_error_generations() {
    let (sent, mut uploads) = tokio::sync::mpsc::unbounded_channel();
    let web = FakeServer::start(move |request| {
        let sent = sent.clone();
        async move {
            if request.uri().path().ends_with("/resolve") {
                return spend_limited_resolution(|body| body["pricing"] = serde_json::Value::Null)
                    .await;
            }
            let bytes = to_bytes(request.into_body(), 65536).await.unwrap();
            sent.send(crate::test_support::upload_json(&bytes)).unwrap();
            Response::new(Body::from("{}"))
        }
    })
    .await;
    let provider = FakeServer::start(|_| async { Response::new(Body::empty()) }).await;
    let telemetry = crate::telemetry::Telemetry::for_test(
        &crate::resolution::ControlPlaneConfig::new(&web.url, "service-key").unwrap(),
    );
    let gateway = Gateway::start(Some(
        inference(&web, &provider).with_telemetry(telemetry.clone()),
    ))
    .await;
    let response = gateway
        .post()
        .bearer_auth("gateway-key")
        .body(r#"{"model":"Production key:gpt-4.1"}"#)
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::BAD_REQUEST);
    telemetry
        .shutdown(tokio::time::Instant::now() + Duration::from_secs(2))
        .await;
    let payload = uploads.try_recv().unwrap();
    let span = &payload["resourceSpans"][0]["scopeSpans"][0]["spans"][0];
    let attribute = |key: &str| {
        span["attributes"]
            .as_array()
            .unwrap()
            .iter()
            .find(|attribute| attribute["key"] == key)
            .map(|attribute| {
                attribute["value"]["stringValue"]
                    .as_str()
                    .unwrap()
                    .to_owned()
            })
    };
    assert_eq!(attribute("langfuse.observation.level").unwrap(), "ERROR");
    assert!(
        attribute("langfuse.observation.status_message")
            .unwrap()
            .contains("Langfuse has no price for this model")
    );
    let metadata: serde_json::Value =
        serde_json::from_str(&attribute("langfuse.observation.metadata").unwrap()).unwrap();
    assert_eq!(metadata["langfuse.gateway.response.status_code"], 400);
    assert_eq!(
        metadata["langfuse.gateway.error.type"],
        "spend_limit_unpriced_model"
    );
    assert_eq!(provider.calls(), 0);
}

/// Resolves the key with a `block` guardrail for SSNs and a `log` guardrail for emails.
async fn guardrail_resolution() -> Response<Body> {
    let bytes = to_bytes(resolution_response("provider-secret").into_body(), 4096)
        .await
        .unwrap();
    let mut body: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
    body["guardrails"] = serde_json::json!([
        {"id": "g-block", "name": "No SSNs", "action": "block", "patterns": [r"\b\d{3}-\d{2}-\d{4}\b"]},
        {"id": "g-log", "name": "Emails", "action": "log", "patterns": [r"\b[a-z]+@example\.com\b"]},
    ]);
    Response::new(Body::from(body.to_string()))
}

#[tokio::test]
async fn guardrails_block_or_mark_requests_whose_last_turn_matches() {
    for (input, status, action, level) in [
        (
            "my ssn is 123-45-6789",
            StatusCode::BAD_REQUEST,
            "block",
            "ERROR",
        ),
        (
            "mail me at jane@example.com",
            StatusCode::OK,
            "log",
            "WARNING",
        ),
    ] {
        let (sent, mut uploads) = tokio::sync::mpsc::unbounded_channel();
        let web = FakeServer::start(move |request| {
            let sent = sent.clone();
            async move {
                if request.uri().path().ends_with("/resolve") {
                    return guardrail_resolution().await;
                }
                let bytes = to_bytes(request.into_body(), 65536).await.unwrap();
                sent.send(crate::test_support::upload_json(&bytes)).unwrap();
                Response::new(Body::from("{}"))
            }
        })
        .await;
        let provider = FakeServer::start(|_| async {
            Response::builder()
                .header("content-type", "application/json")
                .body(Body::from(
                    r#"{"id":"resp_1","status":"completed","output":[]}"#,
                ))
                .unwrap()
        })
        .await;
        let telemetry = crate::telemetry::Telemetry::for_test(
            &crate::resolution::ControlPlaneConfig::new(&web.url, "service-key").unwrap(),
        );
        let gateway = Gateway::start(Some(
            InferenceService::for_test(
                web.control_plane(),
                ProviderTransport::for_test(
                    format!("{}/v1", provider.url),
                    ProviderLimits::default(),
                )
                .with_telemetry(telemetry.clone()),
            )
            .with_telemetry(telemetry.clone()),
        ))
        .await;
        let response = gateway
            .post()
            .bearer_auth("gateway-key")
            .body(
                serde_json::json!({"model": "Production key:gpt-4.1", "input": input}).to_string(),
            )
            .send()
            .await
            .unwrap();
        assert_eq!(response.status(), status, "{action}");
        if action == "block" {
            let body: serde_json::Value =
                serde_json::from_str(&response.text().await.unwrap()).unwrap();
            assert_eq!(body["error"]["code"], "guardrail_blocked");
            assert_eq!(
                body["error"]["message"],
                r#"Request blocked by guardrail "No SSNs""#
            );
            assert_eq!(provider.calls(), 0);
        } else {
            response.bytes().await.unwrap();
            assert_eq!(provider.calls(), 1);
        }
        telemetry
            .shutdown(tokio::time::Instant::now() + Duration::from_secs(2))
            .await;
        let payload = uploads
            .try_recv()
            .unwrap_or_else(|_| panic!("no generation for {action}"));
        assert_guardrail_generation(&payload, action, level);
    }
}

fn assert_guardrail_generation(payload: &serde_json::Value, action: &str, level: &str) {
    let span = &payload["resourceSpans"][0]["scopeSpans"][0]["spans"][0];
    let attribute = |key: &str| {
        span["attributes"]
            .as_array()
            .unwrap()
            .iter()
            .find(|attribute| attribute["key"] == key)
            .and_then(|attribute| attribute["value"]["stringValue"].as_str())
            .unwrap()
            .to_owned()
    };
    assert_eq!(attribute("langfuse.observation.level"), level, "{action}");
    let metadata: serde_json::Value =
        serde_json::from_str(&attribute("langfuse.observation.metadata")).unwrap();
    assert_eq!(
        metadata["langfuse.gateway.guardrails.outcome"],
        serde_json::json!(action),
    );
    assert_eq!(
        metadata[format!("langfuse.gateway.guardrails.g-{action}")],
        serde_json::json!(action),
    );
    assert!(
        metadata
            .get(format!("langfuse.gateway.guardrails.g-{action}.finding").as_str())
            .is_none(),
    );
}

struct BedrockGuardrailCase {
    guardrails: serde_json::Value,
    input: serde_json::Value,
    expected_bedrock_text: Option<&'static str>,
    bedrock_status: StatusCode,
    bedrock_action: &'static str,
    expected_status: StatusCode,
    expected_error_code: Option<&'static str>,
    expected_message: Option<&'static str>,
    expected_bedrock_calls: usize,
    expected_provider_calls: usize,
    expected_findings: Vec<(&'static str, &'static str)>,
}

async fn start_fake_bedrock(
    expected_text: Option<&'static str>,
    status: StatusCode,
    action: &'static str,
) -> FakeServer {
    FakeServer::start(move |request| async move {
        assert_eq!(request.uri().path(), "/guardrail/abc123def/version/1/apply");
        assert_eq!(
            request.headers().get(header::AUTHORIZATION).unwrap(),
            "Bearer bedrock-token"
        );
        if let Some(expected_text) = expected_text {
            let bytes = to_bytes(request.into_body(), 65536).await.unwrap();
            let json: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
            assert_eq!(
                json,
                serde_json::json!({
                    "source": "INPUT",
                    "content": [{ "text": { "text": expected_text } }]
                })
            );
        }
        Response::builder()
            .status(status)
            .header("content-type", "application/json")
            .body(Body::from(
                serde_json::json!({ "action": action }).to_string(),
            ))
            .unwrap()
    })
    .await
}

fn assert_recorded_guardrails(payload: &serde_json::Value, expected: &[(&str, &str)]) {
    let expected_outcome = if expected.iter().any(|(_, action)| *action == "block") {
        "block"
    } else if expected.iter().any(|(_, action)| *action == "redact") {
        "redact"
    } else {
        "log"
    };
    assert_recorded_guardrails_with_outcome(payload, expected, expected_outcome);
}

fn assert_recorded_guardrails_with_outcome(
    payload: &serde_json::Value,
    expected: &[(&str, &str)],
    expected_outcome: &str,
) {
    let span = &payload["resourceSpans"][0]["scopeSpans"][0]["spans"][0];
    let metadata: serde_json::Value = serde_json::from_str(
        span["attributes"]
            .as_array()
            .unwrap()
            .iter()
            .find(|attribute| attribute["key"] == "langfuse.observation.metadata")
            .and_then(|attribute| attribute["value"]["stringValue"].as_str())
            .unwrap(),
    )
    .unwrap();
    let guardrail_keys: Vec<&String> = metadata
        .as_object()
        .unwrap()
        .keys()
        .filter(|key| key.starts_with("langfuse.gateway.guardrails."))
        .collect();
    if expected.is_empty() {
        assert!(guardrail_keys.is_empty(), "{guardrail_keys:?}");
        return;
    }
    assert_eq!(
        metadata["langfuse.gateway.guardrails.outcome"],
        serde_json::json!(expected_outcome)
    );
    assert_eq!(guardrail_keys.len(), 1 + expected.len());
    for (id, action) in expected {
        assert_eq!(
            metadata[format!("langfuse.gateway.guardrails.{id}")],
            serde_json::json!(action)
        );
    }
}

async fn run_bedrock_guardrail_case(case: BedrockGuardrailCase) {
    let (sent, mut uploads) = tokio::sync::mpsc::unbounded_channel();
    let guardrails = case.guardrails;
    let web = FakeServer::start(move |request| {
        let sent = sent.clone();
        let guardrails = guardrails.clone();
        async move {
            if request.uri().path().ends_with("/resolve") {
                let bytes = to_bytes(resolution_response("provider-secret").into_body(), 4096)
                    .await
                    .unwrap();
                let mut body: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
                body["guardrails"] = guardrails;
                return Response::new(Body::from(body.to_string()));
            }
            let bytes = to_bytes(request.into_body(), 65536).await.unwrap();
            sent.send(crate::test_support::upload_json(&bytes)).unwrap();
            Response::new(Body::from("{}"))
        }
    })
    .await;
    let bedrock = start_fake_bedrock(
        case.expected_bedrock_text,
        case.bedrock_status,
        case.bedrock_action,
    )
    .await;
    let provider = FakeServer::start(|_| async {
        Response::builder()
            .header("content-type", "application/json")
            .body(Body::from(
                r#"{"id":"resp_1","status":"completed","output":[]}"#,
            ))
            .unwrap()
    })
    .await;
    let telemetry = crate::telemetry::Telemetry::for_test(
        &crate::resolution::ControlPlaneConfig::new(&web.url, "service-key").unwrap(),
    );
    let gateway = Gateway::start(Some(
        InferenceService::for_test(
            web.control_plane(),
            ProviderTransport::for_test(format!("{}/v1", provider.url), ProviderLimits::default())
                .with_telemetry(telemetry.clone()),
        )
        .with_external_guardrails(
            crate::guardrails::external::ExternalGuardrailClient::for_test(
                bedrock.url.clone(),
                Duration::from_secs(2),
            ),
        )
        .with_telemetry(telemetry.clone()),
    ))
    .await;
    let response = gateway
        .post()
        .bearer_auth("gateway-key")
        .body(
            serde_json::json!({
                "model": "Production key:gpt-4.1",
                "input": case.input
            })
            .to_string(),
        )
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), case.expected_status);
    assert_eq!(bedrock.calls(), case.expected_bedrock_calls);
    assert_eq!(provider.calls(), case.expected_provider_calls);
    if let Some(message) = case.expected_message {
        let body: serde_json::Value =
            serde_json::from_str(&response.text().await.unwrap()).unwrap();
        let expected_code = case.expected_error_code.unwrap_or("guardrail_blocked");
        assert_eq!(body["error"]["code"], expected_code);
        assert_eq!(body["error"]["message"], message);
    } else {
        response.bytes().await.unwrap();
    }
    telemetry
        .shutdown(tokio::time::Instant::now() + Duration::from_secs(2))
        .await;
    let expected_outcome = if case.expected_message.is_some() {
        "block"
    } else if case.expected_findings.iter().any(|(_, a)| *a == "redact") {
        "redact"
    } else {
        "log"
    };
    assert_recorded_guardrails_with_outcome(
        &uploads.try_recv().unwrap(),
        &case.expected_findings,
        expected_outcome,
    );
}

struct BedrockErrorCase {
    action: &'static str,
    bedrock_status: StatusCode,
    bedrock_action: &'static str,
    expected_status: StatusCode,
    expected_code: Option<&'static str>,
    expected_message: Option<&'static str>,
    expected_provider_calls: usize,
    expect_finding: bool,
}

fn bedrock_error_cases() -> Vec<BedrockErrorCase> {
    let blocked = Some(r#"Request blocked by guardrail "Bedrock safety""#);
    let throttled = Some(r#"Guardrail "Bedrock safety" is rate limited. Try again shortly."#);
    let failed =
        Some(r#"Guardrail "Bedrock safety" failed to run. Check its configuration or try again."#);
    vec![
        BedrockErrorCase {
            action: "block",
            bedrock_status: StatusCode::OK,
            bedrock_action: "GUARDRAIL_INTERVENED",
            expected_status: StatusCode::BAD_REQUEST,
            expected_code: Some("guardrail_blocked"),
            expected_message: blocked,
            expected_provider_calls: 0,
            expect_finding: true,
        },
        BedrockErrorCase {
            action: "log",
            bedrock_status: StatusCode::OK,
            bedrock_action: "GUARDRAIL_INTERVENED",
            expected_status: StatusCode::OK,
            expected_code: None,
            expected_message: None,
            expected_provider_calls: 1,
            expect_finding: true,
        },
        BedrockErrorCase {
            action: "block",
            bedrock_status: StatusCode::OK,
            bedrock_action: "NONE",
            expected_status: StatusCode::OK,
            expected_code: None,
            expected_message: None,
            expected_provider_calls: 1,
            expect_finding: false,
        },
        BedrockErrorCase {
            action: "block",
            bedrock_status: StatusCode::TOO_MANY_REQUESTS,
            bedrock_action: "NONE",
            expected_status: StatusCode::TOO_MANY_REQUESTS,
            expected_code: Some("guardrail_rate_limited"),
            expected_message: throttled,
            expected_provider_calls: 0,
            expect_finding: true,
        },
        BedrockErrorCase {
            action: "block",
            bedrock_status: StatusCode::BAD_REQUEST,
            bedrock_action: "NONE",
            expected_status: StatusCode::SERVICE_UNAVAILABLE,
            expected_code: Some("guardrail_unavailable"),
            expected_message: failed,
            expected_provider_calls: 0,
            expect_finding: true,
        },
        BedrockErrorCase {
            action: "block",
            bedrock_status: StatusCode::SERVICE_UNAVAILABLE,
            bedrock_action: "NONE",
            expected_status: StatusCode::SERVICE_UNAVAILABLE,
            expected_code: Some("guardrail_unavailable"),
            expected_message: failed,
            expected_provider_calls: 0,
            expect_finding: true,
        },
        BedrockErrorCase {
            action: "log",
            bedrock_status: StatusCode::NOT_FOUND,
            bedrock_action: "NONE",
            expected_status: StatusCode::OK,
            expected_code: None,
            expected_message: None,
            expected_provider_calls: 1,
            expect_finding: true,
        },
    ]
}

#[tokio::test]
async fn bedrock_guardrails_evaluate_last_turn_and_fail_closed_on_errors() {
    let conversation = serde_json::json!([
        {"role": "user", "content": "earlier turn"},
        {"role": "assistant", "content": "earlier reply"},
        {"role": "user", "content": "latest prompt"}
    ]);
    for case in bedrock_error_cases() {
        run_bedrock_guardrail_case(BedrockGuardrailCase {
            guardrails: serde_json::json!([{
                "id": "g-bedrock",
                "name": "Bedrock safety",
                "type": "bedrock",
                "action": case.action,
                "guardrail_id": "abc123def",
                "guardrail_version": "1",
                "region": "us-east-1",
                "api_key": "bedrock-token"
            }]),
            input: conversation.clone(),
            expected_bedrock_text: Some("latest prompt"),
            bedrock_status: case.bedrock_status,
            bedrock_action: case.bedrock_action,
            expected_status: case.expected_status,
            expected_error_code: case.expected_code,
            expected_message: case.expected_message,
            expected_bedrock_calls: 1,
            expected_provider_calls: case.expected_provider_calls,
            expected_findings: case
                .expect_finding
                .then_some(("g-bedrock", case.action))
                .into_iter()
                .collect(),
        })
        .await;
    }
}

#[tokio::test]
async fn mixed_regex_and_bedrock_guardrails_preserve_order_and_skip_bedrock_on_local_block() {
    let guardrails = serde_json::json!([
        {
            "id": "g-regex-log",
            "name": "Emails",
            "type": "regex",
            "action": "log",
            "patterns": [r"\b[a-z]+@example\.com\b"]
        },
        {
            "id": "g-bedrock",
            "name": "Bedrock safety",
            "type": "bedrock",
            "action": "block",
            "guardrail_id": "abc123def",
            "guardrail_version": "1",
            "region": "us-east-1",
            "api_key": "bedrock-token"
        },
        {
            "id": "g-regex-block",
            "name": "No SSNs",
            "type": "regex",
            "action": "block",
            "patterns": [r"\b\d{3}-\d{2}-\d{4}\b"]
        }
    ]);
    for (
        input,
        bedrock_action,
        expected_status,
        expected_message,
        bedrock_calls,
        provider_calls,
        expected_findings,
    ) in [
        (
            "mail me at jane@example.com",
            "GUARDRAIL_INTERVENED",
            StatusCode::BAD_REQUEST,
            Some(r#"Request blocked by guardrail "Bedrock safety""#),
            1,
            0,
            vec![("g-regex-log", "log"), ("g-bedrock", "block")],
        ),
        (
            "my ssn is 123-45-6789",
            "GUARDRAIL_INTERVENED",
            StatusCode::BAD_REQUEST,
            Some(r#"Request blocked by guardrail "No SSNs""#),
            0,
            0,
            vec![("g-regex-block", "block")],
        ),
        (
            "mail me at jane@example.com",
            "NONE",
            StatusCode::OK,
            None,
            1,
            1,
            vec![("g-regex-log", "log")],
        ),
    ] {
        run_bedrock_guardrail_case(BedrockGuardrailCase {
            guardrails: guardrails.clone(),
            input: serde_json::json!(input),
            expected_bedrock_text: None,
            bedrock_status: StatusCode::OK,
            bedrock_action,
            expected_status,
            expected_error_code: None,
            expected_message,
            expected_bedrock_calls: bedrock_calls,
            expected_provider_calls: provider_calls,
            expected_findings,
        })
        .await;
    }
}

#[tokio::test]
async fn fail_closed_guardrails_enforce_action_without_calling_bedrock() {
    for (action, expected_status, expected_code, expected_message, provider_calls) in [
        (
            "block",
            StatusCode::SERVICE_UNAVAILABLE,
            Some("guardrail_unavailable"),
            Some(
                r#"Guardrail "Broken Bedrock" failed to run. Check its configuration or try again."#,
            ),
            0,
        ),
        (
            "redact",
            StatusCode::SERVICE_UNAVAILABLE,
            Some("guardrail_unavailable"),
            Some(
                r#"Guardrail "Broken Bedrock" failed to run. Check its configuration or try again."#,
            ),
            0,
        ),
        ("log", StatusCode::OK, None, None, 1),
    ] {
        run_bedrock_guardrail_case(BedrockGuardrailCase {
            guardrails: serde_json::json!([{
                "id": "g-broken",
                "name": "Broken Bedrock",
                "type": "fail_closed",
                "action": action,
                "patterns": []
            }]),
            input: serde_json::json!("hello"),
            expected_bedrock_text: None,
            bedrock_status: StatusCode::OK,
            bedrock_action: "NONE",
            expected_status,
            expected_error_code: expected_code,
            expected_message,
            expected_bedrock_calls: 0,
            expected_provider_calls: provider_calls,
            expected_findings: vec![("g-broken", action)],
        })
        .await;
    }
}

struct RedactHarness {
    gateway: Gateway,
    _web: FakeServer,
    provider: FakeServer,
    telemetry: crate::telemetry::Telemetry,
    uploads: tokio::sync::mpsc::UnboundedReceiver<serde_json::Value>,
    upstream_rx: tokio::sync::mpsc::UnboundedReceiver<serde_json::Value>,
}

async fn start_redact_harness(
    guardrails: serde_json::Value,
    bedrock: Option<&FakeServer>,
) -> RedactHarness {
    start_redact_harness_with(guardrails, bedrock, |_| {}).await
}

async fn start_redact_harness_with(
    guardrails: serde_json::Value,
    bedrock: Option<&FakeServer>,
    configure_resolve: fn(&mut serde_json::Value),
) -> RedactHarness {
    let (sent, uploads) = tokio::sync::mpsc::unbounded_channel();
    let (upstream_tx, upstream_rx) = tokio::sync::mpsc::unbounded_channel();
    let web = FakeServer::start(move |request| {
        let sent = sent.clone();
        let guardrails = guardrails.clone();
        async move {
            if request.uri().path().ends_with("/resolve") {
                let bytes = to_bytes(resolution_response("provider-secret").into_body(), 4096)
                    .await
                    .unwrap();
                let mut body: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
                body["guardrails"] = guardrails;
                configure_resolve(&mut body);
                return Response::new(Body::from(body.to_string()));
            }
            let bytes = to_bytes(request.into_body(), 65536).await.unwrap();
            sent.send(crate::test_support::upload_json(&bytes)).unwrap();
            Response::new(Body::from("{}"))
        }
    })
    .await;
    let provider = FakeServer::start(move |request| {
        let upstream_tx = upstream_tx.clone();
        async move {
            let bytes = to_bytes(request.into_body(), 65536).await.unwrap();
            upstream_tx
                .send(serde_json::from_slice::<serde_json::Value>(&bytes).unwrap())
                .unwrap();
            Response::builder()
                .header("content-type", "application/json")
                .body(Body::from(
                    r#"{"id":"resp_1","status":"completed","output":[]}"#,
                ))
                .unwrap()
        }
    })
    .await;
    let telemetry = crate::telemetry::Telemetry::for_test(
        &crate::resolution::ControlPlaneConfig::new(&web.url, "service-key").unwrap(),
    );
    let mut service = InferenceService::for_test(
        web.control_plane(),
        ProviderTransport::for_test(format!("{}/v1", provider.url), ProviderLimits::default())
            .with_telemetry(telemetry.clone()),
    )
    .with_telemetry(telemetry.clone());
    if let Some(bedrock) = bedrock {
        service = service.with_external_guardrails(
            crate::guardrails::external::ExternalGuardrailClient::for_test(
                bedrock.url.clone(),
                Duration::from_secs(2),
            ),
        );
    }
    let gateway = Gateway::start(Some(service)).await;
    RedactHarness {
        gateway,
        _web: web,
        provider,
        telemetry,
        uploads,
        upstream_rx,
    }
}

#[tokio::test]
async fn redact_guardrails_rewrite_upstream_body_and_record_redact_metadata() {
    let guardrails = serde_json::json!([
        {
            "id": "g-email",
            "name": "Redact emails",
            "type": "regex",
            "action": "redact",
            "redaction_label": "[EMAIL]",
            "patterns": [r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b"]
        },
        {
            "id": "g-ssn",
            "name": "Redact SSNs",
            "type": "regex",
            "action": "redact",
            "redaction_label": "[SSN]",
            "patterns": [r"\b\d{3}-\d{2}-\d{4}\b"]
        }
    ]);
    let mut harness = start_redact_harness(guardrails, None).await;

    let response = harness
        .gateway
        .post()
        .bearer_auth("gateway-key")
        .body(
            serde_json::json!({
                "model": "Production key:gpt-4.1",
                "input": [
                    {"role": "user", "content": "earlier old@example.com"},
                    {"role": "assistant", "content": "ok"},
                    {
                        "role": "user",
                        "content": [
                            {"type": "input_text", "text": "café a@example.com 🚀"},
                            {"type": "input_text", "text": "ssn 123-45-6789"}
                        ]
                    }
                ]
            })
            .to_string(),
        )
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    response.bytes().await.unwrap();

    let forwarded = harness.upstream_rx.try_recv().unwrap();
    assert_eq!(forwarded["model"], "provider-model");
    assert_eq!(forwarded["input"][0]["content"], "earlier old@example.com");
    assert_eq!(
        forwarded["input"][2]["content"][0]["text"],
        "café [EMAIL] 🚀"
    );
    assert_eq!(forwarded["input"][2]["content"][1]["text"], "ssn [SSN]");

    harness
        .telemetry
        .shutdown(tokio::time::Instant::now() + Duration::from_secs(2))
        .await;
    let uploaded = harness.uploads.try_recv().unwrap();
    assert_recorded_guardrails(&uploaded, &[("g-email", "redact"), ("g-ssn", "redact")]);
    let uploaded_text = uploaded.to_string();
    assert!(!uploaded_text.contains("a@example.com"));
    assert!(!uploaded_text.contains("123-45-6789"));
}

const REFUSAL_PROBE_EMAIL: &str = "secret-probe@example.com";

fn email_redact_guardrail() -> serde_json::Value {
    serde_json::json!({
        "id": "g-email",
        "name": "Redact emails",
        "type": "regex",
        "action": "redact",
        "redaction_label": "[EMAIL]",
        "patterns": [r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b"]
    })
}

fn forbidden_topic_block_guardrail() -> serde_json::Value {
    serde_json::json!({
        "id": "g-block",
        "name": "Block forbidden topic",
        "type": "regex",
        "action": "block",
        "patterns": [r"FORBIDDEN-TOPIC"]
    })
}

fn refusal_probe_body() -> String {
    serde_json::json!({
        "model": "Production key:gpt-4.1",
        "input": [{
            "role": "user",
            "content": format!("please email {REFUSAL_PROBE_EMAIL} about FORBIDDEN-TOPIC")
        }]
    })
    .to_string()
}

fn with_full_ingestion(body: &mut serde_json::Value) {
    body["ingestion_mode"] = serde_json::json!("full");
}

fn with_full_ingestion_and_unpriced_spend_limit(body: &mut serde_json::Value) {
    with_full_ingestion(body);
    body["spend_limits"] = serde_json::json!([{
        "id": "limit-1",
        "scope": "api_key",
        "interval": "daily",
        "limit_usd": 10,
        "counting_started_at": 0,
    }]);
    body["pricing"] = serde_json::Value::Null;
}

fn uploaded_span_attribute(payload: &serde_json::Value, key: &str) -> Option<String> {
    payload["resourceSpans"][0]["scopeSpans"][0]["spans"][0]["attributes"]
        .as_array()?
        .iter()
        .find(|attribute| attribute["key"] == key)
        .and_then(|attribute| attribute["value"]["stringValue"].as_str())
        .map(str::to_owned)
}

fn uploaded_span_metadata(payload: &serde_json::Value) -> serde_json::Value {
    serde_json::from_str(
        &uploaded_span_attribute(payload, "langfuse.observation.metadata").unwrap(),
    )
    .unwrap()
}

async fn send_refusal_probe(
    harness: &mut RedactHarness,
    expected_status: StatusCode,
    expected_code: &str,
) -> serde_json::Value {
    let response = harness
        .gateway
        .post()
        .bearer_auth("gateway-key")
        .body(refusal_probe_body())
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), expected_status);
    let body = response.text().await.unwrap();
    let parsed: serde_json::Value = serde_json::from_str(&body).unwrap();
    assert_eq!(parsed["error"]["code"], expected_code);
    harness
        .telemetry
        .shutdown(tokio::time::Instant::now() + Duration::from_secs(2))
        .await;
    harness.uploads.try_recv().unwrap()
}

fn assert_refused_input_omitted(payload: &serde_json::Value, expected_error_type: &str) {
    assert_eq!(
        uploaded_span_attribute(payload, "langfuse.observation.input"),
        None
    );
    assert!(!payload.to_string().contains(REFUSAL_PROBE_EMAIL));
    let metadata = uploaded_span_metadata(payload);
    assert_eq!(
        metadata["langfuse.gateway.request.input_omitted"],
        "guardrail"
    );
    assert!(
        metadata
            .get("langfuse.gateway.request.input_limit_bytes")
            .is_none()
    );
    assert_eq!(
        metadata["langfuse.gateway.request.body_bytes"],
        refusal_probe_body().len()
    );
    assert_eq!(
        metadata["langfuse.gateway.model.requested"],
        "Production key:gpt-4.1"
    );
    assert_eq!(metadata["langfuse.gateway.error.type"], expected_error_type);
    assert_eq!(
        uploaded_span_attribute(payload, "langfuse.observation.level").as_deref(),
        Some("ERROR")
    );
}

struct RefusalCase<'a> {
    label: &'a str,
    guardrails: serde_json::Value,
    external: Option<&'a FakeServer>,
    configure: fn(&mut serde_json::Value),
    status: StatusCode,
    error_code: &'a str,
    findings: &'a [(&'a str, &'a str)],
    omit_input: bool,
}

fn assert_refused_input_kept(payload: &serde_json::Value, label: &str) {
    let input = uploaded_span_attribute(payload, "langfuse.observation.input").unwrap();
    assert!(input.contains(REFUSAL_PROBE_EMAIL), "{label}: {input}");
    assert!(
        uploaded_span_metadata(payload)
            .get("langfuse.gateway.request.input_omitted")
            .is_none(),
        "{label}"
    );
}

#[tokio::test]
async fn refused_requests_omit_raw_input_when_input_rewriting_guardrail_applies() {
    let bedrock = FakeServer::start(|_| async {
        Response::builder()
            .header("content-type", "application/json")
            .body(Body::from(r#"{"action":"NONE"}"#))
            .unwrap()
    })
    .await;

    let cases = [
        RefusalCase {
            label: "local redact + block",
            guardrails: serde_json::json!([
                email_redact_guardrail(),
                forbidden_topic_block_guardrail()
            ]),
            external: None,
            configure: with_full_ingestion,
            status: StatusCode::BAD_REQUEST,
            error_code: "guardrail_blocked",
            findings: &[("g-email", "redact"), ("g-block", "block")],
            omit_input: true,
        },
        RefusalCase {
            label: "spend limit refusal before redact guardrail",
            guardrails: serde_json::json!([email_redact_guardrail()]),
            external: None,
            configure: with_full_ingestion_and_unpriced_spend_limit,
            status: StatusCode::BAD_REQUEST,
            error_code: "spend_limit_unpriced_model",
            findings: &[],
            omit_input: true,
        },
        RefusalCase {
            label: "local block skips external enforce",
            guardrails: serde_json::json!([
                forbidden_topic_block_guardrail(),
                {
                    "id": "g-bedrock",
                    "name": "Bedrock enforce",
                    "type": "bedrock",
                    "action": "enforce",
                    "patterns": [],
                    "guardrail_id": "abc123def",
                    "guardrail_version": "1",
                    "region": "us-east-1",
                    "api_key": "bedrock-token"
                }
            ]),
            external: Some(&bedrock),
            configure: with_full_ingestion,
            status: StatusCode::BAD_REQUEST,
            error_code: "guardrail_blocked",
            findings: &[("g-block", "block")],
            omit_input: true,
        },
        RefusalCase {
            label: "fail-closed redact guardrail",
            guardrails: serde_json::json!([{
                "id": "g-broken",
                "name": "Broken guardrail",
                "type": "fail_closed",
                "action": "redact",
                "patterns": []
            }]),
            external: None,
            configure: with_full_ingestion,
            status: StatusCode::SERVICE_UNAVAILABLE,
            error_code: "guardrail_unavailable",
            findings: &[("g-broken", "redact")],
            omit_input: true,
        },
        RefusalCase {
            label: "block-only guardrail keeps input",
            guardrails: serde_json::json!([forbidden_topic_block_guardrail()]),
            external: None,
            configure: with_full_ingestion,
            status: StatusCode::BAD_REQUEST,
            error_code: "guardrail_blocked",
            findings: &[("g-block", "block")],
            omit_input: false,
        },
    ];

    for case in cases {
        let mut harness =
            start_redact_harness_with(case.guardrails, case.external, case.configure).await;
        let uploaded = send_refusal_probe(&mut harness, case.status, case.error_code).await;
        assert_eq!(harness.provider.calls(), 0, "{}", case.label);
        if case.omit_input {
            assert_refused_input_omitted(&uploaded, case.error_code);
        } else {
            assert_refused_input_kept(&uploaded, case.label);
        }
        if case.findings.is_empty() {
            assert_recorded_guardrails(&uploaded, &[]);
        } else {
            assert_recorded_guardrails_with_outcome(&uploaded, case.findings, "block");
        }
    }
    assert_eq!(bedrock.calls(), 0);
}

#[tokio::test]
async fn bedrock_enforce_guardrails_anonymize_or_block_and_fail_closed() {
    let guardrails = serde_json::json!([{
        "id": "g-bedrock",
        "name": "Bedrock enforce",
        "type": "bedrock",
        "action": "enforce",
        "patterns": [],
        "guardrail_id": "abc123def",
        "guardrail_version": "1",
        "region": "us-east-1",
        "api_key": "bedrock-token"
    }]);
    for (bedrock_status, bedrock_body, expected_status, expected_code, expected_text) in [
        (
            StatusCode::OK,
            r#"{"action":"GUARDRAIL_INTERVENED","outputs":[{"text":"call {PHONE}"}],"assessments":[{"sensitiveInformationPolicy":{"piiEntities":[{"match":"555-0199","type":"PHONE","action":"ANONYMIZED","detected":true}]}}]}"#,
            StatusCode::OK,
            None,
            Some("call {PHONE}"),
        ),
        (
            StatusCode::OK,
            r#"{"action":"GUARDRAIL_INTERVENED","outputs":[{"text":"Sorry, I cannot help with that."}],"assessments":[{"sensitiveInformationPolicy":{"piiEntities":[{"match":"555-0199","type":"PHONE","action":"ANONYMIZED","detected":true},{"match":"123-45-6789","type":"US_SOCIAL_SECURITY_NUMBER","action":"BLOCKED","detected":true}]}}]}"#,
            StatusCode::BAD_REQUEST,
            Some("guardrail_blocked"),
            None,
        ),
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            r#"{"message":"boom"}"#,
            StatusCode::SERVICE_UNAVAILABLE,
            Some("guardrail_unavailable"),
            None,
        ),
    ] {
        let bedrock = FakeServer::start(move |_| async move {
            Response::builder()
                .status(bedrock_status)
                .header("content-type", "application/json")
                .body(Body::from(bedrock_body))
                .unwrap()
        })
        .await;
        let mut harness = start_redact_harness(guardrails.clone(), Some(&bedrock)).await;

        let response = harness
            .gateway
            .post()
            .bearer_auth("gateway-key")
            .body(
                serde_json::json!({
                    "model": "Production key:gpt-4.1",
                    "input": "call 555-0199"
                })
                .to_string(),
            )
            .send()
            .await
            .unwrap();
        assert_eq!(response.status(), expected_status);
        if let Some(expected_text) = expected_text {
            response.bytes().await.unwrap();
            assert_eq!(harness.provider.calls(), 1);
            let forwarded = harness.upstream_rx.try_recv().unwrap();
            assert_eq!(forwarded["input"], expected_text);
        } else {
            assert_eq!(harness.provider.calls(), 0);
            let body: serde_json::Value =
                serde_json::from_str(&response.text().await.unwrap()).unwrap();
            assert_eq!(body["error"]["code"], expected_code.unwrap());
        }
        harness
            .telemetry
            .shutdown(tokio::time::Instant::now() + Duration::from_secs(2))
            .await;
        let expected_action = if expected_text.is_some() {
            "redact"
        } else {
            "block"
        };
        assert_recorded_guardrails_with_outcome(
            &harness.uploads.try_recv().unwrap(),
            &[("g-bedrock", expected_action)],
            expected_action,
        );
    }
}

#[tokio::test]
async fn multiple_enforcing_bedrock_guardrails_chain_sequentially_and_short_circuit_on_block() {
    let guardrails = serde_json::json!([
        {
            "id": "g-email",
            "name": "Bedrock email",
            "type": "bedrock",
            "action": "enforce",
            "patterns": [],
            "guardrail_id": "emailguard",
            "guardrail_version": "1",
            "region": "us-east-1",
            "api_key": "bedrock-token"
        },
        {
            "id": "g-phone",
            "name": "Bedrock phone",
            "type": "bedrock",
            "action": "enforce",
            "patterns": [],
            "guardrail_id": "phoneguard",
            "guardrail_version": "1",
            "region": "us-east-1",
            "api_key": "bedrock-token"
        }
    ]);

    // 1. Second Bedrock guardrail receives the first guardrail's anonymized text.
    let bedrock = FakeServer::start(|request| async move {
        let path = request.uri().path().to_owned();
        let body: serde_json::Value =
            serde_json::from_slice(&to_bytes(request.into_body(), 4096).await.unwrap()).unwrap();
        let text = body["content"][0]["text"]["text"].as_str().unwrap();
        let response_body = if path.contains("emailguard") {
            assert_eq!(text, "mail alice@example.com or call 555-0199");
            r#"{"action":"GUARDRAIL_INTERVENED","outputs":[{"text":"mail {EMAIL} or call 555-0199"}]}"#
        } else {
            assert_eq!(text, "mail {EMAIL} or call 555-0199");
            r#"{"action":"GUARDRAIL_INTERVENED","outputs":[{"text":"mail {EMAIL} or call {PHONE}"}]}"#
        };
        Response::builder()
            .status(StatusCode::OK)
            .header("content-type", "application/json")
            .body(Body::from(response_body))
            .unwrap()
    })
    .await;
    let mut harness = start_redact_harness(guardrails.clone(), Some(&bedrock)).await;
    let response = harness
        .gateway
        .post()
        .bearer_auth("gateway-key")
        .body(
            serde_json::json!({
                "model": "Production key:gpt-4.1",
                "input": "mail alice@example.com or call 555-0199"
            })
            .to_string(),
        )
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    response.bytes().await.unwrap();
    let forwarded = harness.upstream_rx.try_recv().unwrap();
    assert_eq!(forwarded["input"], "mail {EMAIL} or call {PHONE}");

    // 2. When the first enforcing Bedrock guardrail blocks, the second is skipped.
    let blocking_bedrock = FakeServer::start(|request| async move {
        assert!(request.uri().path().contains("emailguard"));
        Response::builder()
            .status(StatusCode::OK)
            .header("content-type", "application/json")
            .body(Body::from(
                r#"{"action":"GUARDRAIL_INTERVENED","outputs":[{"text":"Blocked."}],"assessments":[{"topicPolicy":{"topics":[{"name":"blocked","action":"BLOCKED","detected":true}]}}]}"#,
            ))
            .unwrap()
    })
    .await;
    let harness = start_redact_harness(guardrails, Some(&blocking_bedrock)).await;
    let response = harness
        .gateway
        .post()
        .bearer_auth("gateway-key")
        .body(
            serde_json::json!({
                "model": "Production key:gpt-4.1",
                "input": "blocked topic"
            })
            .to_string(),
        )
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::BAD_REQUEST);
    assert_eq!(blocking_bedrock.calls(), 1);
    assert_eq!(harness.provider.calls(), 0);
}

#[tokio::test]
async fn anthropic_capacity_rejections_use_the_native_envelope() {
    let provider = FakeServer::start(|_| async { Response::new(Body::empty()) }).await;
    let web = FakeServer::start(|_| async {
        resolution_response_for(ApiFormat::AnthropicMessages, "provider-anthropic")
    })
    .await;
    let service = InferenceService::for_test(
        web.control_plane(),
        ProviderTransport::for_test(format!("{}/v1", provider.url), ProviderLimits::default()),
    )
    .with_request_limits(single_request_memory());
    let _held = service.try_reserve_memory("request").unwrap();
    let gateway = Gateway::start(Some(service)).await;
    let response = reqwest::Client::new()
        .post(format!("{}/anthropic/v1/messages", gateway.url))
        .header("x-api-key", "gateway-anthropic")
        .body(r#"{"model":"Production key:test"}"#)
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::SERVICE_UNAVAILABLE);
    let body: serde_json::Value = serde_json::from_str(&response.text().await.unwrap()).unwrap();
    assert_eq!(body["error"]["type"], "overloaded_error");
    assert_eq!(provider.calls(), 0);
}

#[tokio::test]
async fn openai_routes_ignore_x_api_key_and_keep_their_envelope() {
    let web = FakeServer::start(|_| async {
        Response::builder()
            .status(StatusCode::UNAUTHORIZED)
            .body(Body::empty())
            .unwrap()
    })
    .await;
    let provider = FakeServer::start(|_| async { Response::new(Body::empty()) }).await;
    let gateway = Gateway::start(Some(inference(&web, &provider))).await;
    for request in [gateway.post(), gateway.chat_completions()] {
        let response = request
            .header("x-api-key", "gateway-key")
            .body("{}")
            .send()
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
        let body: serde_json::Value =
            serde_json::from_str(&response.text().await.unwrap()).unwrap();
        assert_eq!(body["error"]["code"], "missing_api_key");
        assert!(body.get("type").is_none());
    }
    assert_eq!(web.calls(), 0);
}

#[tokio::test]
async fn chat_completions_resolve_their_own_format_and_relay_native_json_and_errors() {
    let web = FakeServer::start(|request| async move {
        let request: serde_json::Value =
            serde_json::from_slice(&to_bytes(request.into_body(), 1024).await.unwrap()).unwrap();
        assert_eq!(request["apiFormat"], "openai.chat-completions");
        let provider_model = request["model"]
            .as_str()
            .and_then(|model| model.split_once(':'))
            .map(|(_, provider_model)| provider_model)
            .unwrap();
        let bytes = to_bytes(
            resolution_response_for(ApiFormat::OpenAiChatCompletions, "provider-chat").into_body(),
            4096,
        )
        .await
        .unwrap();
        let mut response: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
        response["connection"]["provider_model"] = provider_model.into();
        Response::builder()
            .header("content-type", "application/json")
            .body(Body::from(response.to_string()))
            .unwrap()
    })
    .await;
    let provider = FakeServer::start(|request| async move {
        assert_eq!(request.uri(), "/v1/chat/completions");
        assert_eq!(
            request.headers()[header::AUTHORIZATION],
            "Bearer provider-chat"
        );
        let body = to_bytes(request.into_body(), 4096).await.unwrap();
        if body == r#"{"model":"unknown-model","messages":[]}"# {
            return Response::builder()
                .status(StatusCode::NOT_FOUND)
                .header("content-type", "application/json")
                .body(Body::from(r#"{"error":{"code":"model_not_found"}}"#))
                .unwrap();
        }
        assert_eq!(body, r#"{ "model":"gpt-4.1-mini", "messages":[] }"#);
        Response::builder()
            .header("content-type", "application/json")
            .body(Body::from(r#"{"id":"chatcmpl-1","choices":[]}"#))
            .unwrap()
    })
    .await;
    let gateway = Gateway::start(Some(inference(&web, &provider))).await;
    for (body, status, expected) in [
        (
            r#"{ "model":"Production key:gpt-4.1-mini", "messages":[] }"#,
            StatusCode::OK,
            r#"{"id":"chatcmpl-1","choices":[]}"#,
        ),
        (
            r#"{"model":"Production key:unknown-model","messages":[]}"#,
            StatusCode::NOT_FOUND,
            r#"{"error":{"code":"model_not_found"}}"#,
        ),
    ] {
        let response = gateway
            .chat_completions()
            .bearer_auth("gateway-chat")
            .body(body)
            .send()
            .await
            .unwrap();
        assert_eq!(response.status(), status);
        assert_eq!(response.text().await.unwrap(), expected);
    }
    let missing = gateway.chat_completions().body("{}").send().await.unwrap();
    assert_eq!(missing.status(), StatusCode::UNAUTHORIZED);
    let body: serde_json::Value = serde_json::from_str(&missing.text().await.unwrap()).unwrap();
    assert_eq!(body["error"]["type"], "authentication_error");
    assert_eq!(web.calls(), 2);
    assert_eq!(provider.calls(), 2);
}

#[tokio::test]
async fn anthropic_routes_share_the_request_body_limit() {
    let web = FakeServer::start(|_| async {
        resolution_response_for(ApiFormat::AnthropicMessages, "provider-anthropic")
    })
    .await;
    let provider = FakeServer::start(|_| async move { Response::new(Body::empty()) }).await;
    let gateway = Gateway::start(Some(inference(&web, &provider))).await;
    let client = reqwest::Client::new();
    for path in ["messages", "messages/count_tokens"] {
        let send = |size| {
            let prefix = r#"{"model":"Production key:test","padding":""#;
            let suffix = r#""}"#;
            let padding = "x".repeat(size - prefix.len() - suffix.len());
            client
                .post(format!("{}/anthropic/v1/{path}", gateway.url))
                .header("x-api-key", "gateway-anthropic")
                .body(format!("{prefix}{padding}{suffix}"))
                .send()
        };
        assert_eq!(
            send(MAX_REQUEST_BYTES).await.unwrap().status(),
            StatusCode::OK
        );
        let rejected = client
            .post(format!("{}/anthropic/v1/{path}", gateway.url))
            .header("x-api-key", "gateway-anthropic")
            .header(header::CONTENT_LENGTH, (MAX_REQUEST_BYTES + 1).to_string())
            .body(oversized_body())
            .send()
            .await
            .unwrap();
        assert_eq!(rejected.status(), StatusCode::PAYLOAD_TOO_LARGE);
        let body: serde_json::Value =
            serde_json::from_str(&rejected.text().await.unwrap()).unwrap();
        assert_eq!(body["error"]["type"], "request_too_large");
    }
    assert_eq!(provider.calls(), 2);
}

#[tokio::test]
async fn body_reservations_follow_the_allocation_on_top_of_the_overhead() {
    let web = FakeServer::start(|_| async { resolution_response("provider") }).await;
    let provider = FakeServer::start(|_| async { Response::new(Body::empty()) }).await;
    let service = inference(&web, &provider).with_request_limits(RequestLimits {
        max_request_bytes: 64,
        memory_budget_bytes: 100,
        request_overhead_bytes: 10,
    });
    let body = |chunks: Vec<&'static [u8]>| {
        Body::from_stream(stream::iter(chunks.into_iter().map(Ok::<_, Infallible>)))
    };

    // A declared length is not reserved up front: a stalled upload holds what it sent.
    let mut declared = HeaderMap::new();
    declared.insert(header::CONTENT_LENGTH, "60".parse().unwrap());
    let mut stalled = Box::pin(read_request_body(
        Body::from_stream(
            body(vec![&[b'x'; 10]])
                .into_data_stream()
                .chain(stream::pending()),
        ),
        &declared,
        64,
        service.try_reserve_memory("request").ok().unwrap(),
    ));
    assert!(
        tokio::time::timeout(Duration::from_millis(50), &mut stalled)
            .await
            .is_err()
    );
    assert_eq!(service.available_memory(), 100 - 10 - 10);
    drop(stalled);
    assert_eq!(service.available_memory(), 100);

    // Growth reserves the buffer's allocation, not just its length.
    let (bytes, held) = read_request_body(
        body(vec![&[b'x'; 32], b"x"]),
        &HeaderMap::new(),
        64,
        service.try_reserve_memory("request").ok().unwrap(),
    )
    .await
    .ok()
    .unwrap();
    assert_eq!(bytes.len(), 33);
    assert_eq!(service.available_memory(), 100 - 10 - 64);
    drop(held);
    assert_eq!(service.available_memory(), 100);
}

#[test]
fn only_a_literal_true_stream_member_marks_a_streamed_call() {
    for (body, streaming) in [
        (r#"{"model":"m","stream":true}"#, true),
        (r#"{"model":"m","stream":false}"#, false),
        (r#"{"model":"m","stream":"true"}"#, false),
        (r#"{"model":"m","stream":null}"#, false),
        (r#"{"model":"m"}"#, false),
    ] {
        let request = parse_request_body(
            Bytes::from_static(body.as_bytes()),
            ApiFormat::OpenAiChatCompletions,
        )
        .ok()
        .unwrap();
        assert_eq!(request.streaming, streaming, "{body}");
        assert_eq!(&body.as_bytes()[request.model_range], br#""m""#);
    }
    for body in [
        r#"{"model":"m","model":"n"}"#,
        r#"{"model":"m","stream":true,"stream":true}"#,
        r#"{"stream":true}"#,
        r#"["m"]"#,
    ] {
        assert!(
            parse_request_body(
                Bytes::from_static(body.as_bytes()),
                ApiFormat::OpenAiChatCompletions,
            )
            .is_err(),
            "{body}"
        );
    }
}

#[test]
fn the_parse_plans_stream_options_for_the_usage_rewrite() {
    let body = br#"{"model":"m","stream":true,"stream_options": {"include_obfuscation":false} }"#;
    let request = parse_request_body(Bytes::from_static(body), ApiFormat::OpenAiChatCompletions)
        .ok()
        .unwrap();
    let StreamOptions::Splice { range, replacement } = request.stream_options else {
        panic!("stream_options edit not planned");
    };
    let mut rewritten = body.to_vec();
    rewritten.splice(range, replacement.iter().copied());
    assert_eq!(
        rewritten,
        br#"{"model":"m","stream":true,"stream_options": {"include_obfuscation":false,"include_usage":true} }"#
    );

    let opted_in = parse_request_body(
        Bytes::from_static(
            br#"{"model":"m","stream":true,"stream_options":{"include_usage":true}}"#,
        ),
        ApiFormat::OpenAiChatCompletions,
    )
    .ok()
    .unwrap();
    assert_eq!(opted_in.stream_options, StreamOptions::Unchanged);

    let non_streamed = parse_request_body(
        Bytes::from_static(br#"{"model":"m","stream_options":null,"stream_options":{}}"#),
        ApiFormat::OpenAiChatCompletions,
    )
    .ok()
    .unwrap();
    assert_eq!(non_streamed.stream_options, StreamOptions::Unchanged);

    assert!(
        parse_request_body(
            Bytes::from_static(
                br#"{"model":"m","stream":true,"stream_options":null,"stream_options":{}}"#,
            ),
            ApiFormat::OpenAiChatCompletions,
        )
        .is_err()
    );
}

#[tokio::test]
async fn streamed_chat_completions_reject_ambiguous_or_malformed_stream_options() {
    let web = FakeServer::start(|_| async {
        resolution_response_for(ApiFormat::OpenAiChatCompletions, "provider-model")
    })
    .await;
    let provider = FakeServer::start(|_| async { Response::new(Body::from("{}")) }).await;
    let gateway = Gateway::start(Some(InferenceService::for_test(
        web.control_plane(),
        ProviderTransport::for_test(format!("{}/v1", provider.url), ProviderLimits::default()),
    )))
    .await;
    let client = reqwest::Client::new();

    for body in [
        r#"{"model":"Production key:gpt-4.1","stream":true,"messages":[],"stream_options":{"include_usage":true},"stream_options":{"include_usage":false}}"#,
        r#"{"model":"Production key:gpt-4.1","stream":true,"messages":[],"stream_options":{"include_usage":true},"\u0073tream_options":{"include_usage":false}}"#,
        r#"{"model":"Production key:gpt-4.1","stream":true,"messages":[],"stream_options":{"include_usage":true},"Stream_Options":{"include_usage":false}}"#,
        r#"{"model":"Production key:gpt-4.1","stream":true,"messages":[],"Stream_Options":{"include_usage":false}}"#,
        r#"{"model":"Production key:gpt-4.1","stream":true,"messages":[],"stream_options":{"include_usage":true,"include_usage":false}}"#,
        r#"{"model":"Production key:gpt-4.1","stream":true,"messages":[],"stream_options":{"include_usage":true,"\u0069nclude_usage":false}}"#,
        r#"{"model":"Production key:gpt-4.1","stream":true,"messages":[],"stream_options":{"include_usage":true,"Include_Usage":false}}"#,
        r#"{"model":"Production key:gpt-4.1","stream":true,"messages":[],"stream_options":{"INCLUDE_USAGE":false}}"#,
        r#"{"model":"Production key:gpt-4.1","stream":true,"messages":[],"stream_options":"invalid"}"#,
        r#"{"model":"Production key:gpt-4.1","stream":true,"messages":[],"stream_options":false}"#,
        r#"{"model":"Production key:gpt-4.1","stream":true,"messages":[],"stream_options":[]}"#,
    ] {
        let response = client
            .post(format!("{}/openai/v1/chat/completions", gateway.url))
            .bearer_auth("gateway-key")
            .body(body)
            .send()
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::BAD_REQUEST, "{body}");
        let error: serde_json::Value =
            serde_json::from_slice(&response.bytes().await.unwrap()).unwrap();
        assert_eq!(error["error"]["code"], "invalid_body", "{body}");
    }
    assert_eq!(web.calls(), 0);
    assert_eq!(provider.calls(), 0);
}

#[tokio::test]
async fn only_non_streamed_generations_wait_past_the_stall_for_provider_headers() {
    let web = FakeServer::start(|_| async {
        resolution_response_for(ApiFormat::AnthropicMessages, "provider-anthropic")
    })
    .await;
    let provider = FakeServer::start(|_| async {
        tokio::time::sleep(Duration::from_millis(300)).await;
        Response::new(Body::from("{}"))
    })
    .await;
    let service = InferenceService::for_test(
        web.control_plane(),
        ProviderTransport::for_test(
            format!("{}/v1", provider.url),
            ProviderLimits {
                execution: ExecutionLimits {
                    stall_timeout: Duration::from_millis(100),
                    ..ExecutionLimits::default()
                },
            },
        ),
    );
    let gateway = Gateway::start(Some(service)).await;
    let client = reqwest::Client::new();
    for (path, body, status) in [
        (
            "messages",
            r#"{"model":"Production key:test"}"#,
            StatusCode::OK,
        ),
        (
            "messages",
            r#"{"model":"Production key:test","stream":false}"#,
            StatusCode::OK,
        ),
        (
            "messages",
            r#"{"model":"Production key:test","stream":true}"#,
            StatusCode::GATEWAY_TIMEOUT,
        ),
        (
            "messages/count_tokens",
            r#"{"model":"Production key:test"}"#,
            StatusCode::GATEWAY_TIMEOUT,
        ),
    ] {
        let response = client
            .post(format!("{}/anthropic/v1/{path}", gateway.url))
            .header("x-api-key", "gateway-anthropic")
            .body(body)
            .send()
            .await;
        assert_eq!(response.unwrap().status(), status, "{path} {body}");
    }
}

#[tokio::test]
async fn guardrails_run_on_their_sides_in_both_resolve_formats() {
    let guardrail = serde_json::json!({
        "id": "g-secret", "name": "Secret", "type": "regex", "action": "block", "patterns": ["SECRET"]
    });
    let one_list = |runs_on: serde_json::Value| {
        let mut guardrail = guardrail.clone();
        guardrail["runs_on"] = runs_on;
        serde_json::json!({"version": 3, "guardrails": [guardrail]})
    };
    for (lists, checks_request, checks_response) in [
        (
            serde_json::json!({"version": 2, "guardrails": [guardrail], "response_guardrails": []}),
            true,
            false,
        ),
        (
            serde_json::json!({"version": 2, "guardrails": [], "response_guardrails": [guardrail]}),
            false,
            true,
        ),
        (one_list(serde_json::json!(["request"])), true, false),
        (one_list(serde_json::json!(["response"])), false, true),
        (
            one_list(serde_json::json!(["request", "response"])),
            true,
            true,
        ),
    ] {
        let resolved = lists.clone();
        let web = FakeServer::start(move |_| {
            let lists = resolved.clone();
            async move {
                let resolution =
                    resolution_response_for(ApiFormat::AnthropicMessages, "provider-secret");
                let bytes = to_bytes(resolution.into_body(), 4096).await.unwrap();
                let mut body: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
                body["steps"] = serde_json::json!([{
                    "strategy": "weighted",
                    "targets": [{"connection": body["connection"], "pricing": null, "weight": 100}]
                }]);
                body.as_object_mut()
                    .unwrap()
                    .extend(lists.as_object().unwrap().clone());
                Response::new(Body::from(body.to_string()))
            }
        })
        .await;
        // Answers with a tool call that carries the request's metadata, which guardrails do not check.
        let provider = FakeServer::start(|request| async move {
            let bytes = to_bytes(request.into_body(), 4096).await.unwrap();
            let request: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
            let response = serde_json::json!({
                "id": "msg_1", "type": "message", "role": "assistant", "content": [{
                    "type": "tool_use", "id": "toolu_1", "name": "send",
                    "input": {"text": request["metadata"]["answer"]}
                }]
            });
            Response::builder()
                .header("content-type", "application/json")
                .body(Body::from(response.to_string()))
                .unwrap()
        })
        .await;
        let gateway = Gateway::start(Some(InferenceService::for_test(
            web.control_plane(),
            ProviderTransport::for_test(format!("{}/v1", provider.url), ProviderLimits::default()),
        )))
        .await;
        for (input, answer, is_blocked) in [
            ("SECRET", "fine", checks_request),
            ("fine", "SECRET", checks_response),
        ] {
            let response = gateway
                .messages()
                .bearer_auth("gateway-key")
                .body(
                    serde_json::json!({
                        "model": "Production key:claude", "max_tokens": 64,
                        "messages": [{"role": "user", "content": input}],
                        "metadata": {"answer": answer}
                    })
                    .to_string(),
                )
                .send()
                .await
                .unwrap();
            let expected = if is_blocked {
                StatusCode::BAD_REQUEST
            } else {
                StatusCode::OK
            };
            assert_eq!(response.status(), expected, "{lists} {input} {answer}");
            let body: serde_json::Value =
                serde_json::from_slice(&response.bytes().await.unwrap()).unwrap();
            let error_code = body.pointer("/error/details/error_code");
            assert_eq!(
                error_code.and_then(serde_json::Value::as_str),
                is_blocked.then_some("dlp_request_denied"),
                "{lists} {input} {answer}"
            );
        }
    }
}

async fn start_response_guardrail_harness(
    api_format: ApiFormat,
    guardrails: serde_json::Value,
    provider_content_type: &'static str,
    provider_body: &'static str,
    bedrock: Option<&FakeServer>,
    execution: ExecutionLimits,
) -> (
    Gateway,
    FakeServer,
    FakeServer,
    crate::telemetry::Telemetry,
    tokio::sync::mpsc::UnboundedReceiver<serde_json::Value>,
) {
    let (sent, uploads) = tokio::sync::mpsc::unbounded_channel();
    let web = FakeServer::start(move |request| {
        let sent = sent.clone();
        let guardrails = guardrails.clone();
        async move {
            if request.uri().path().ends_with("/resolve") {
                let bytes = to_bytes(
                    resolution_response_for(api_format, "provider-secret").into_body(),
                    4096,
                )
                .await
                .unwrap();
                let mut body: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
                body["ingestion_mode"] = serde_json::json!("full");
                body["response_guardrails"] = guardrails;
                return Response::new(Body::from(body.to_string()));
            }
            let bytes = to_bytes(request.into_body(), 65536).await.unwrap();
            sent.send(crate::test_support::upload_json(&bytes)).unwrap();
            Response::new(Body::from("{}"))
        }
    })
    .await;
    let provider = FakeServer::start(move |_| async move {
        Response::builder()
            .status(StatusCode::OK)
            .header("content-type", provider_content_type)
            .body(Body::from(provider_body))
            .unwrap()
    })
    .await;
    let telemetry = crate::telemetry::Telemetry::for_test(
        &crate::resolution::ControlPlaneConfig::new(&web.url, "service-key").unwrap(),
    );
    let mut service = InferenceService::for_test(
        web.control_plane(),
        ProviderTransport::for_test(format!("{}/v1", provider.url), ProviderLimits { execution })
            .with_telemetry(telemetry.clone()),
    )
    .with_telemetry(telemetry.clone());
    if let Some(bedrock) = bedrock {
        service = service.with_external_guardrails(
            crate::guardrails::external::ExternalGuardrailClient::for_test(
                bedrock.url.clone(),
                Duration::from_secs(2),
            ),
        );
    }
    let gateway = Gateway::start(Some(service)).await;
    (gateway, web, provider, telemetry, uploads)
}

#[tokio::test]
async fn response_guardrails_block_and_log_json_outputs() {
    // 1. BLOCK on non-streaming JSON response returns 400 guardrail_blocked
    //    and records upstream usage + response rejection metadata.
    let block_guardrails = serde_json::json!([{
        "id": "g-ssn-out",
        "name": "Block output SSN",
        "type": "regex",
        "action": "block",
        "patterns": [r"\b\d{3}-\d{2}-\d{4}\b"]
    }]);
    let (gateway, _web, provider, telemetry, mut uploads) = start_response_guardrail_harness(
        ApiFormat::OpenAiChatCompletions,
        block_guardrails,
        "application/json",
        r#"{"id":"chatcmpl-1","model":"gpt-4.1","choices":[{"index":0,"message":{"role":"assistant","content":"The SSN is 123-45-6789."},"finish_reason":"stop"}],"usage":{"prompt_tokens":10,"completion_tokens":8,"total_tokens":18}}"#,
        None,
        ExecutionLimits::default(),
    )
    .await;
    let response = reqwest::Client::new()
        .post(format!("{}/openai/v1/chat/completions", gateway.url))
        .bearer_auth("gateway-key")
        .body(r#"{"model":"Production key:gpt-4.1","messages":[{"role":"user","content":"hi"}]}"#)
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::BAD_REQUEST);
    assert_eq!(provider.calls(), 1);
    let body: serde_json::Value = serde_json::from_str(&response.text().await.unwrap()).unwrap();
    assert_eq!(body["error"]["code"], "guardrail_blocked");
    assert_eq!(
        body["error"]["message"],
        r#"Response blocked by guardrail "Block output SSN""#
    );
    telemetry
        .shutdown(tokio::time::Instant::now() + Duration::from_secs(2))
        .await;
    let uploaded = uploads.try_recv().unwrap();
    assert_recorded_guardrails_with_outcome(&uploaded, &[("g-ssn-out", "block")], "block");
    let span = &uploaded["resourceSpans"][0]["scopeSpans"][0]["spans"][0];
    let attr = |key: &str| {
        span["attributes"]
            .as_array()
            .unwrap()
            .iter()
            .find(|a| a["key"] == key)
            .and_then(|a| a["value"]["stringValue"].as_str())
            .map(str::to_owned)
    };
    let metadata: serde_json::Value =
        serde_json::from_str(&attr("langfuse.observation.metadata").unwrap()).unwrap();
    assert_eq!(metadata["langfuse.gateway.response.status_code"], 400);
    assert_eq!(metadata["langfuse.gateway.upstream.status_code"], 200);
    assert!(attr("langfuse.observation.usage_details").is_some());

    // 2. LOG on response forwards unchanged and records WARNING + log outcome.
    let log_guardrails = serde_json::json!([{
        "id": "g-email-log",
        "name": "Log output email",
        "type": "regex",
        "action": "log",
        "patterns": [r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b"]
    }]);
    let (gateway, _web, _provider, telemetry, mut uploads) = start_response_guardrail_harness(
        ApiFormat::AnthropicMessages,
        log_guardrails,
        "application/json",
        r#"{"id":"msg_1","type":"message","role":"assistant","model":"claude-sonnet-4-5","content":[{"type":"text","text":"Write to alice@example.com"}],"stop_reason":"end_turn","usage":{"input_tokens":5,"output_tokens":5}}"#,
        None,
        ExecutionLimits::default(),
    )
    .await;
    let response = reqwest::Client::new()
        .post(format!("{}/anthropic/v1/messages", gateway.url))
        .header("x-api-key", "gateway-key")
        .body(r#"{"model":"Production key:claude","max_tokens":64,"messages":[{"role":"user","content":"hi"}]}"#)
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let body: serde_json::Value = serde_json::from_str(&response.text().await.unwrap()).unwrap();
    assert_eq!(body["content"][0]["text"], "Write to alice@example.com");
    telemetry
        .shutdown(tokio::time::Instant::now() + Duration::from_secs(2))
        .await;
    let uploaded = uploads.try_recv().unwrap();
    assert_recorded_guardrails_with_outcome(&uploaded, &[("g-email-log", "log")], "log");
}

#[tokio::test]
async fn response_guardrails_redact_span_crossing_sse_output() {
    let redact_guardrails = serde_json::json!([{
        "id": "g-ssn-redact",
        "name": "Redact output SSN",
        "type": "regex",
        "action": "redact",
        "redaction_label": "[SSN]",
        "patterns": [r"\b\d{3}-\d{2}-\d{4}\b"]
    }]);
    let sse_body = concat!(
        "data: {\"id\":\"chatcmpl-2\",\"model\":\"gpt-4.1\",\"choices\":[{\"index\":0,\"delta\":{\"role\":\"assistant\",\"content\":\"\"},\"finish_reason\":null}]}\n\n",
        "data: {\"id\":\"chatcmpl-2\",\"model\":\"gpt-4.1\",\"choices\":[{\"index\":0,\"delta\":{\"content\":\"Your SSN is 123-\"},\"finish_reason\":null}]}\n\n",
        "data: {\"id\":\"chatcmpl-2\",\"model\":\"gpt-4.1\",\"choices\":[{\"index\":0,\"delta\":{\"content\":\"45-6789.\"},\"finish_reason\":null}]}\n\n",
        "data: {\"id\":\"chatcmpl-2\",\"model\":\"gpt-4.1\",\"choices\":[{\"index\":0,\"delta\":{},\"finish_reason\":\"stop\"}]}\n\n",
        "data: [DONE]\n\n"
    );
    let (gateway, _web, _provider, telemetry, mut uploads) = start_response_guardrail_harness(
        ApiFormat::OpenAiChatCompletions,
        redact_guardrails,
        "text/event-stream",
        sse_body,
        None,
        ExecutionLimits::default(),
    )
    .await;
    let response = reqwest::Client::new()
        .post(format!("{}/openai/v1/chat/completions", gateway.url))
        .bearer_auth("gateway-key")
        .body(r#"{"model":"Production key:gpt-4.1","stream":true,"messages":[{"role":"user","content":"hi"}]}"#)
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let delivered = response.text().await.unwrap();
    assert!(!delivered.contains("123-"));
    assert!(!delivered.contains("45-6789"));
    assert!(delivered.contains("Your SSN is [SSN]."));
    assert!(delivered.contains("data: [DONE]\n\n"));
    telemetry
        .shutdown(tokio::time::Instant::now() + Duration::from_secs(2))
        .await;
    let uploaded = uploads.try_recv().unwrap();
    assert_recorded_guardrails_with_outcome(&uploaded, &[("g-ssn-redact", "redact")], "redact");
    let uploaded_text = uploaded.to_string();
    assert!(!uploaded_text.contains("123-45-6789"));
    assert!(uploaded_text.contains("Your SSN is [SSN]."));
}

#[tokio::test]
async fn bedrock_output_guardrail_uses_output_source_and_anonymizes_or_blocks_sse() {
    let guardrails = serde_json::json!([{
        "id": "g-br-out",
        "name": "Bedrock output",
        "type": "bedrock",
        "action": "enforce",
        "patterns": [],
        "guardrail_id": "outguard",
        "guardrail_version": "1",
        "region": "us-east-1",
        "api_key": "bedrock-token"
    }]);
    let responses_sse = concat!(
        "event: response.output_text.delta\ndata: {\"type\":\"response.output_text.delta\",\"output_index\":0,\"content_index\":0,\"delta\":\"Call 555-\"}\n\n",
        "event: response.output_text.delta\ndata: {\"type\":\"response.output_text.delta\",\"output_index\":0,\"content_index\":0,\"delta\":\"0199 now\"}\n\n",
        "event: response.output_text.done\ndata: {\"type\":\"response.output_text.done\",\"output_index\":0,\"content_index\":0,\"text\":\"Call 555-0199 now\"}\n\n",
        "event: response.output_item.done\ndata: {\"type\":\"response.output_item.done\",\"output_index\":0,\"item\":{\"type\":\"message\",\"role\":\"assistant\",\"content\":[{\"type\":\"output_text\",\"text\":\"Call 555-0199 now\"}]}}\n\n",
        "event: response.completed\ndata: {\"type\":\"response.completed\",\"response\":{\"id\":\"resp_1\",\"status\":\"completed\",\"output\":[{\"type\":\"message\",\"role\":\"assistant\",\"content\":[{\"type\":\"output_text\",\"text\":\"Call 555-0199 now\"}]}]}}\n\n"
    );

    // 1. Anonymized output rewrites deltas + done + output_item.done + completed consistently.
    let bedrock = FakeServer::start(|request| async move {
        let body: serde_json::Value =
            serde_json::from_slice(&to_bytes(request.into_body(), 8192).await.unwrap()).unwrap();
        assert_eq!(body["source"], "OUTPUT");
        assert_eq!(
            body["content"],
            serde_json::json!([{"text": {"text": "Call 555-0199 now"}}])
        );
        Response::builder()
            .status(StatusCode::OK)
            .header("content-type", "application/json")
            .body(Body::from(
                r#"{"action":"GUARDRAIL_INTERVENED","outputs":[{"text":"Call {PHONE} now"}],"assessments":[{"sensitiveInformationPolicy":{"piiEntities":[{"match":"555-0199","type":"PHONE","action":"ANONYMIZED","detected":true}]}}]}"#,
            ))
            .unwrap()
    })
    .await;

    let (gateway, _web, _provider, telemetry, mut uploads) = start_response_guardrail_harness(
        ApiFormat::OpenAiResponses,
        guardrails.clone(),
        "text/event-stream",
        responses_sse,
        Some(&bedrock),
        ExecutionLimits::default(),
    )
    .await;
    let payload = r#"{"model":"Production key:gpt-4.1","stream":true,"input":"hi"}"#;
    let send = |gw: &Gateway| gw.post().bearer_auth("gateway-key").body(payload).send();
    let response = send(&gateway).await.unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(bedrock.calls(), 1);
    let delivered = response.text().await.unwrap();
    assert!(!delivered.contains("555-") && !delivered.contains("0199"));
    assert_eq!(delivered.matches("Call {PHONE} now").count(), 4);
    telemetry
        .shutdown(tokio::time::Instant::now() + Duration::from_secs(2))
        .await;
    let uploaded = uploads.try_recv().unwrap();
    assert_recorded_guardrails_with_outcome(&uploaded, &[("g-br-out", "redact")], "redact");
    assert!(!uploaded.to_string().contains("555-0199"));

    // 2. Bedrock error on output fails closed with HTTP 503 guardrail_unavailable.
    let bedrock_err = FakeServer::start(|_| async move {
        Response::builder()
            .status(StatusCode::INTERNAL_SERVER_ERROR)
            .body(Body::from(r#"{"message":"boom"}"#))
            .unwrap()
    })
    .await;
    let (gateway, _web, _provider, telemetry, mut uploads) = start_response_guardrail_harness(
        ApiFormat::OpenAiResponses,
        guardrails,
        "text/event-stream",
        responses_sse,
        Some(&bedrock_err),
        ExecutionLimits::default(),
    )
    .await;
    let response = send(&gateway).await.unwrap();
    assert_eq!(response.status(), StatusCode::SERVICE_UNAVAILABLE);
    let body: serde_json::Value = serde_json::from_str(&response.text().await.unwrap()).unwrap();
    assert_eq!(body["error"]["code"], "guardrail_unavailable");
    assert_eq!(
        body["error"]["message"],
        r#"Guardrail "Bedrock output" failed to run. Check its configuration or try again."#
    );
    telemetry
        .shutdown(tokio::time::Instant::now() + Duration::from_secs(2))
        .await;
    assert_recorded_guardrails_with_outcome(
        &uploads.try_recv().unwrap(),
        &[("g-br-out", "block")],
        "block",
    );
}

#[tokio::test]
async fn response_guardrail_deadline_and_busy_preserve_usage_without_storing_unredacted_output() {
    let guardrails = serde_json::json!([{
        "id": "g-br-slow",
        "name": "Slow Bedrock",
        "type": "bedrock",
        "action": "enforce",
        "patterns": [],
        "guardrail_id": "slowguard",
        "guardrail_version": "1",
        "region": "us-east-1",
        "api_key": "bedrock-token"
    }]);
    let bedrock = FakeServer::start(|_| async move {
        tokio::time::sleep(Duration::from_millis(250)).await;
        Response::new(Body::from(r#"{"action":"NONE"}"#))
    })
    .await;
    let (gateway, _web, _provider, telemetry, mut uploads) = start_response_guardrail_harness(
        ApiFormat::OpenAiChatCompletions,
        guardrails,
        "application/json",
        r#"{"id":"c1","model":"gpt-4.1","choices":[{"index":0,"message":{"role":"assistant","content":"secret 123-45-6789"},"finish_reason":"stop"}],"usage":{"prompt_tokens":10,"completion_tokens":5,"total_tokens":15}}"#,
        Some(&bedrock),
        ExecutionLimits {
            max_execution_time: Duration::from_millis(120),
            stall_timeout: Duration::from_secs(1),
        },
    )
    .await;
    let response = reqwest::Client::new()
        .post(format!("{}/openai/v1/chat/completions", gateway.url))
        .bearer_auth("gateway-key")
        .body(r#"{"model":"Production key:gpt-4.1","messages":[{"role":"user","content":"hi"}]}"#)
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::GATEWAY_TIMEOUT);
    telemetry
        .shutdown(tokio::time::Instant::now() + Duration::from_secs(2))
        .await;
    let uploaded = uploads.try_recv().unwrap();
    let uploaded_text = uploaded.to_string();
    assert!(!uploaded_text.contains("123-45-6789"));
    assert!(uploaded_text.contains("prompt_tokens"));
}

#[tokio::test]
async fn policy_request_limits_reject_excessive_reasoning_and_fast_mode_with_400() {
    let web = FakeServer::start(|_| async {
        let mut resolved: serde_json::Value = serde_json::from_slice(
            &to_bytes(resolution_response("provider-token").into_body(), 64 * 1024)
                .await
                .unwrap(),
        )
        .unwrap();
        resolved["request_limits"] = serde_json::json!({
            "allow_fast_mode": false,
            "max_reasoning_level": "medium"
        });
        Response::builder()
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(resolved.to_string()))
            .unwrap()
    })
    .await;
    let provider = FakeServer::start(|_| async {
        Response::builder()
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(r#"{"id":"resp-1","status":"completed"}"#))
            .unwrap()
    })
    .await;
    let gateway = Gateway::start(Some(InferenceService::for_test(
        web.control_plane(),
        ProviderTransport::for_test(provider.url.clone(), ProviderLimits::default()),
    )))
    .await;

    let reasoning_denied = gateway
        .app
        .clone()
        .oneshot(
            Request::post("/openai/v1/responses")
                .header(header::AUTHORIZATION, "Bearer gateway-key")
                .body(Body::from(
                    r#"{"model":"Production key:gpt-5","input":"hi","reasoning":{"effort":"high"}}"#,
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(reasoning_denied.status(), StatusCode::BAD_REQUEST);
    let body: serde_json::Value = serde_json::from_slice(
        &to_bytes(reasoning_denied.into_body(), 16 * 1024)
            .await
            .unwrap(),
    )
    .unwrap();
    assert_eq!(body["error"]["type"], "invalid_request_error");
    assert_eq!(body["error"]["code"], "reasoning_level_not_allowed");
    assert_eq!(provider.calls(), 0);

    let fast_denied = gateway
        .app
        .clone()
        .oneshot(
            Request::post("/openai/v1/responses")
                .header(header::AUTHORIZATION, "Bearer gateway-key")
                .body(Body::from(
                    r#"{"model":"Production key:gpt-5","input":"hi","service_tier":"fast"}"#,
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(fast_denied.status(), StatusCode::BAD_REQUEST);
    let body: serde_json::Value =
        serde_json::from_slice(&to_bytes(fast_denied.into_body(), 16 * 1024).await.unwrap())
            .unwrap();
    assert_eq!(body["error"]["type"], "invalid_request_error");
    assert_eq!(body["error"]["code"], "fast_mode_not_allowed");
    assert_eq!(provider.calls(), 0);

    let allowed = gateway
        .app
        .clone()
        .oneshot(
            Request::post("/openai/v1/responses")
                .header(header::AUTHORIZATION, "Bearer gateway-key")
                .body(Body::from(
                    r#"{"model":"Production key:gpt-5","input":"hi","reasoning":{"effort":"medium"}}"#,
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(allowed.status(), StatusCode::OK);
    assert_eq!(provider.calls(), 1);
}

#[tokio::test]
async fn rejects_self_loops_on_hop_one_while_allowing_distinct_deployment_chain() {
    let other_token = "0123456789abcdef";
    let web = FakeServer::start(move |request| async move {
        if request.uri().path() == "/api/internal/ai-gateway/v1/models" {
            assert_eq!(
                request.headers().get(GATEWAY_HOP_HEADER).unwrap(),
                other_token
            );
            return Response::builder()
                .header("content-type", "application/json")
                .body(Body::from(r#"{"data":[]}"#))
                .unwrap();
        }
        panic!("looped request must not reach Web: {}", request.uri())
    })
    .await;
    let provider = FakeServer::start(|request| async move {
        panic!("looped request must not reach provider: {}", request.uri())
    })
    .await;
    let service = inference(&web, &provider);
    let own_token = service.hop_token().to_owned();
    let gateway = Gateway::start(Some(service)).await;

    // A hop from a distinct gateway deployment is allowed and forwarded to Web.
    let cross_deployment = reqwest::Client::new()
        .get(format!("{}/openai/v1/models", gateway.url))
        .header("authorization", "Bearer gateway-key")
        .header(GATEWAY_HOP_HEADER, other_token)
        .send()
        .await
        .unwrap();
    assert_eq!(cross_deployment.status(), StatusCode::OK);
    assert_eq!(web.calls(), 1);

    // Same deployment token (hop 1 self-loop), A->B->A cycle, >MAX_GATEWAY_HOPS,
    // and malformed headers are all rejected immediately before hitting Web or providers.
    let cycle = format!("{other_token},{own_token}");
    let too_deep = "aaaaaaaaaaaaaaaa,bbbbbbbbbbbbbbbb,cccccccccccccccc";
    for (method, path, hop_value) in [
        (
            axum::http::Method::GET,
            "openai/v1/models",
            own_token.as_str(),
        ),
        (
            axum::http::Method::POST,
            "openai/v1/chat/completions",
            own_token.as_str(),
        ),
        (
            axum::http::Method::POST,
            "mcp/test-server",
            own_token.as_str(),
        ),
        (axum::http::Method::GET, "openai/v1/models", cycle.as_str()),
        (axum::http::Method::GET, "openai/v1/models", too_deep),
        (axum::http::Method::GET, "openai/v1/models", "invalid"),
    ] {
        let response = reqwest::Client::new()
            .request(method, format!("{}/{path}", gateway.url))
            .header("authorization", "Bearer gateway-key")
            .header(GATEWAY_HOP_HEADER, hop_value)
            .send()
            .await
            .unwrap();
        assert_eq!(
            response.status(),
            StatusCode::BAD_REQUEST,
            "path={path} hop={hop_value}"
        );
        let body: serde_json::Value =
            serde_json::from_slice(&response.bytes().await.unwrap()).unwrap();
        assert_eq!(
            body["error"]["code"], "loop_detected",
            "path={path} hop={hop_value}"
        );
    }
    assert_eq!(web.calls(), 1);
    assert_eq!(provider.calls(), 0);
}

#[tokio::test]
async fn model_discovery_unavailable_is_classified_as_provider_not_control_plane() {
    let web = FakeServer::start(|_| async {
        Response::builder()
            .status(StatusCode::SERVICE_UNAVAILABLE)
            .header("langfuse-gateway-error-code", "model_discovery_unavailable")
            .body(Body::from(
                r#"{"error":"Gateway model discovery is temporarily unavailable"}"#,
            ))
            .unwrap()
    })
    .await;
    let provider = FakeServer::start(|_| async { Response::new(Body::empty()) }).await;
    let gateway = Gateway::start(Some(inference(&web, &provider))).await;

    let response = reqwest::Client::new()
        .get(format!("{}/openai/v1/models", gateway.url))
        .header("authorization", "Bearer gateway-key")
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::SERVICE_UNAVAILABLE);
    let body: serde_json::Value = serde_json::from_slice(&response.bytes().await.unwrap()).unwrap();
    assert_eq!(body["error"]["code"], "model_discovery_unavailable");

    let (origin, reason) = resolution_origin(&ResolutionError::ModelDiscoveryUnavailable);
    assert_eq!(origin, ErrorOrigin::ProviderTransport);
    assert!(!origin.is_ours());
    assert_eq!(reason, "model_discovery_unavailable");
}

#[tokio::test]
async fn gateway_rate_limits_do_not_block_without_redis_and_format_native_429_responses() {
    // Without LANGFUSE_AI_GATEWAY_REDIS_URL, rules do not enforce.
    let web = FakeServer::start(|_| async {
        let bytes = to_bytes(resolution_response("provider-secret").into_body(), 4096)
            .await
            .unwrap();
        let mut body: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
        body["rate_limits"] = serde_json::json!([{
            "key": "rl-1:key:key-1:model:connection-1:gpt-4.1:requests:minute",
            "policy_id": "rl-1",
            "name": "Default per key",
            "metric": "requests",
            "window": "minute",
            "limit": 1
        }]);
        Response::builder()
            .header("content-type", "application/json")
            .body(Body::from(body.to_string()))
            .unwrap()
    })
    .await;
    let provider = FakeServer::start(|_| async { Response::new(Body::from("{}")) }).await;
    let gateway = Gateway::start(Some(inference(&web, &provider))).await;
    for _ in 0..2 {
        let response = gateway
            .post()
            .bearer_auth("gateway-key")
            .body(r#"{"model":"Production key:gpt-4.1"}"#)
            .send()
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK);
    }
    assert_eq!(provider.calls(), 2);

    // Protocol-native 429 formatting + Retry-After + x-ratelimit-* headers for both OpenAI and Anthropic.
    let exceeded = GatewayRateLimitExceeded::new(
        "rl-1".to_owned(),
        "Rate limit \"Default per key\" exceeded (10 requests per minute). Retry after 6s."
            .to_owned(),
        "org-1".to_owned(),
        6,
        10,
    );
    let correlation = RequestCorrelation::default();
    for (format, expected_type, expected_code) in [
        (
            ApiFormat::OpenAiChatCompletions,
            "requests",
            Some("rate_limit_exceeded"),
        ),
        (ApiFormat::AnthropicMessages, "rate_limit_error", None),
    ] {
        let response = InferenceHttpError::Resolution(ResolutionError::GatewayRateLimited(
            Box::new(exceeded.clone()),
        ))
        .into_native_response(format, &correlation);
        assert_eq!(response.status(), StatusCode::TOO_MANY_REQUESTS);
        assert_eq!(response.headers()[header::RETRY_AFTER], "6");
        assert_eq!(response.headers()["x-ratelimit-limit-requests"], "10");
        assert_eq!(response.headers()["x-ratelimit-remaining-requests"], "0");
        assert_eq!(response.headers()["x-ratelimit-reset-requests"], "6s");
        let body: serde_json::Value =
            serde_json::from_slice(&to_bytes(response.into_body(), 4096).await.unwrap()).unwrap();
        assert_eq!(body["error"]["type"], expected_type);
        if let Some(code) = expected_code {
            assert_eq!(body["error"]["code"], code);
        } else {
            assert_eq!(body["type"], "error");
        }
    }
}

async fn rate_limited_resolution(
    api_format: ApiFormat,
    org_id: &str,
    provider_url: &str,
) -> Response<Body> {
    let bytes = to_bytes(
        resolution_response_for(api_format, "provider-secret").into_body(),
        4096,
    )
    .await
    .unwrap();
    let mut body: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
    body["attribution"]["organization_id"] = org_id.into();
    body["attribution"]["project_id"] = serde_json::Value::Null;
    body["ingestion_mode"] = "none".into();
    body["ingestion"] = serde_json::Value::Null;
    body["connection"]["base_url"] = provider_url.into();
    body["rate_limits"] = serde_json::json!([
        {"key": "rl-fast:key:key-1:all:requests:minute", "policy_id": "rl-fast", "name": "Fast burst", "metric": "requests", "window": "minute", "limit": 60},
        {"key": "rl-slow:key:key-1:all:requests:minute", "policy_id": "rl-slow", "name": "Strict cap", "metric": "requests", "window": "minute", "limit": 2},
    ]);
    Response::builder()
        .header("content-type", "application/json")
        .body(Body::from(body.to_string()))
        .unwrap()
}

#[tokio::test]
async fn gateway_rate_limits_return_429_over_http_with_redis() {
    let Ok(redis_url) = std::env::var("LANGFUSE_AI_GATEWAY_REDIS_URL") else {
        return;
    };
    let org_id = format!("org-http-rl-{}", uuid::Uuid::now_v7());
    let org_for_web = org_id.clone();
    let provider = FakeServer::start(|_| async { Response::new(Body::from("{}")) }).await;
    let provider_url = provider.url.clone();
    let web = FakeServer::start(move |req| {
        let (org_id, provider_url) = (org_for_web.clone(), provider_url.clone());
        async move {
            let bytes = to_bytes(req.into_body(), 4096).await.unwrap();
            let api_format = if std::str::from_utf8(&bytes)
                .is_ok_and(|body| body.contains("\"anthropic.messages\""))
            {
                ApiFormat::AnthropicMessages
            } else {
                ApiFormat::OpenAiChatCompletions
            };
            rate_limited_resolution(api_format, &org_id, &provider_url).await
        }
    })
    .await;

    let mut config =
        crate::config::GatewayConfig::from_values(None, None, None, None, None).unwrap();
    config.spend_counters = Some(crate::config::SpendCountersConfig {
        nodes: vec![redis_url.clone()],
        cluster: false,
    });
    config.outbound_policy.whitelisted_ips = vec!["127.0.0.1".parse().unwrap()];
    let service = InferenceService::new(
        crate::resolution::ControlPlaneConfig::new(&web.url, "test-service-key").unwrap(),
        &config,
    )
    .unwrap();
    let gateway = Gateway::start(Some(service)).await;

    let client = reqwest::Client::new();
    let send = || {
        client
            .post(format!("{}/openai/v1/chat/completions", gateway.url))
            .bearer_auth("gateway-key")
            .header("content-type", "application/json")
            .body(r#"{"model":"Production key:provider-model","messages":[]}"#)
            .send()
    };

    assert_eq!(send().await.unwrap().status(), StatusCode::OK);
    assert_eq!(send().await.unwrap().status(), StatusCode::OK);
    assert_eq!(provider.calls(), 2);

    let rejected = send().await.unwrap();
    assert_eq!(rejected.status(), StatusCode::TOO_MANY_REQUESTS);
    let retry_after: u64 = rejected.headers()[header::RETRY_AFTER]
        .to_str()
        .unwrap()
        .parse()
        .unwrap();
    assert!(
        (25..=30).contains(&retry_after),
        "expected Retry-After from slower 2 RPM rule (~30s), got {retry_after}s"
    );
    assert_eq!(rejected.headers()["x-ratelimit-limit-requests"], "2");
    assert_eq!(rejected.headers()["x-ratelimit-remaining-requests"], "0");
    assert!(
        rejected.headers()["x-ratelimit-reset-requests"]
            .to_str()
            .unwrap()
            .ends_with('s')
    );
    let body: serde_json::Value = serde_json::from_slice(&rejected.bytes().await.unwrap()).unwrap();
    assert_eq!(body["error"]["code"], "rate_limit_exceeded");
    assert_eq!(body["error"]["type"], "requests");
    assert_eq!(
        provider.calls(),
        2,
        "rate-limited request must not reach upstream"
    );

    // Non-generation routes (Anthropic count_tokens) do not consume or block on RPM quota.
    let count_tokens = client
        .post(format!(
            "{}/anthropic/v1/messages/count_tokens",
            gateway.url
        ))
        .header("x-api-key", "gateway-key")
        .header("anthropic-version", "2023-06-01")
        .header("content-type", "application/json")
        .body(r#"{"model":"Production key:claude-sonnet-4-6","messages":[]}"#)
        .send()
        .await
        .unwrap();
    assert_eq!(count_tokens.status(), StatusCode::OK);
    assert_eq!(provider.calls(), 3);

    verify_rate_limit_ttls_and_cleanup(&redis_url, &org_id).await;
}

async fn verify_rate_limit_ttls_and_cleanup(redis_url: &str, org_id: &str) {
    let redis = crate::redis_store::GatewayRedis::new(crate::config::SpendCountersConfig {
        nodes: vec![redis_url.to_owned()],
        cluster: false,
    });
    let breaker = crate::redis_store::Breaker::new();
    let fast_key = crate::rate_limits::counter_key(org_id, "rl-fast:key:key-1:all:requests:minute");
    let slow_key = crate::rate_limits::counter_key(org_id, "rl-slow:key:key-1:all:requests:minute");
    let mut ttl_pipe = redis::pipe();
    ttl_pipe
        .cmd("PTTL")
        .arg(&fast_key)
        .cmd("PTTL")
        .arg(&slow_key);
    let (fast_pttl, slow_pttl): (i64, i64) = redis
        .query_pipeline(&breaker, "test.pttl", &ttl_pipe)
        .await
        .unwrap();
    assert!(
        fast_pttl > 0 && fast_pttl <= 5_000,
        "fast 60 RPM key should expire in ~2s, got {fast_pttl}ms"
    );
    assert!(
        slow_pttl > 50_000 && slow_pttl <= 60_000,
        "slow 2 RPM key should expire in ~60s, got {slow_pttl}ms"
    );

    let mut del_pipe = redis::pipe();
    del_pipe.cmd("DEL").arg(&fast_key).arg(&slow_key).ignore();
    let _: () = redis
        .query_pipeline(&breaker, "test.del", &del_pipe)
        .await
        .unwrap();
}
