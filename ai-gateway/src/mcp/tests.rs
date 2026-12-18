use std::{
    net::IpAddr,
    sync::{Arc, Mutex},
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use axum::{
    body::{Body, Bytes},
    http::{Response, StatusCode, header},
};
use futures_util::StreamExt;
use http_body_util::BodyExt;
use serde_json::{Value, json};
use tokio::{net::TcpListener, sync::oneshot, task::JoinHandle, time::Instant};

use crate::{
    config::GatewayConfig,
    http::router,
    inference::InferenceService,
    providers::OutboundPolicy,
    resolution::ControlPlaneConfig,
    server::{self, GatewayLifecycleState},
    telemetry::Telemetry,
    test_support::{FakeServer, ingestion_token, upload_json},
};

struct TestGateway {
    url: String,
    telemetry: Option<Telemetry>,
    shutdown: Option<oneshot::Sender<()>>,
    task: JoinHandle<std::io::Result<()>>,
}

impl TestGateway {
    async fn start(control_plane_url: &str) -> Self {
        let mut config = GatewayConfig::from_values(None, None, None, None, None).expect("config");
        config.outbound_policy = OutboundPolicy {
            whitelisted_ips: vec![IpAddr::from([127, 0, 0, 1])],
            require_https: false,
            ..OutboundPolicy::default()
        };
        config.telemetry_batch_linger = Duration::from_millis(10);

        let control_plane =
            ControlPlaneConfig::new(control_plane_url, "test-service-key").expect("config");
        let inference = InferenceService::new(control_plane, &config).expect("inference");
        let telemetry = inference.telemetry();

        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let state = GatewayLifecycleState::default();
        let app = server::router(state.clone()).merge(router(Some(inference), state.clone()));
        let (shutdown, signal) = oneshot::channel();
        let task = tokio::spawn(server::serve(
            listener,
            app,
            state,
            async {
                let _ = signal.await;
            },
            Duration::from_secs(1),
        ));

        let client = reqwest::Client::new();
        for _ in 0..100 {
            if client
                .get(format!("{url}/ready"))
                .send()
                .await
                .is_ok_and(|res| res.status() == StatusCode::OK)
            {
                return Self {
                    url,
                    telemetry,
                    shutdown: Some(shutdown),
                    task,
                };
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        panic!("test gateway failed to become ready");
    }
}

impl Drop for TestGateway {
    fn drop(&mut self) {
        if let Some(shutdown) = self.shutdown.take() {
            let _ = shutdown.send(());
        }
        self.task.abort();
    }
}

fn post_json(client: &reqwest::Client, url: &str, body: &Value) -> reqwest::RequestBuilder {
    client
        .post(url)
        .header(header::CONTENT_TYPE, "application/json")
        .body(body.to_string())
}

async fn read_json(response: reqwest::Response) -> Value {
    let bytes = response.bytes().await.unwrap();
    serde_json::from_slice(&bytes).unwrap()
}

fn mcp_resolve_payload(
    upstream_url: &str,
    disabled_capabilities: &[&str],
    ingestion_mode: &str,
) -> Value {
    let expires_at = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_secs()
        + 300;
    let ingestion = if ingestion_mode == "none" {
        Value::Null
    } else {
        json!({
            "access_token": ingestion_token("org-1", "proj-1"),
            "token_type": "Bearer",
            "expires_at": expires_at,
        })
    };
    json!({
        "version": 1,
        "server": {
            "type": "remote",
            "id": "mcp-srv-1",
            "name": "docs",
            "url": upstream_url,
            "auth_type": "none",
            "disabled_capabilities": disabled_capabilities,
        },
        "tool_policies": [{ "includes": ["*"], "excludes": [] }],
        "attribution": {
            "organization_id": "org-1",
            "project_id": "proj-1",
            "key_id": "key-1",
            "user_groups": [{"id": "grp-eng", "name": "Engineering"}],
        },
        "ingestion_mode": ingestion_mode,
        "ingestion": ingestion,
    })
}

#[tokio::test]
async fn rejects_non_post_methods_with_405_and_allow_post() {
    let web = FakeServer::start(|_| async { Response::new(Body::empty()) }).await;
    let gateway = TestGateway::start(&web.url).await;
    let client = reqwest::Client::new();

    for req in [
        client.get(format!("{}/mcp/docs", gateway.url)),
        client.delete(format!("{}/mcp/docs", gateway.url)),
    ] {
        let res = req
            .header(header::AUTHORIZATION, "Bearer lg_test_key")
            .send()
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::METHOD_NOT_ALLOWED);
        assert_eq!(res.headers().get(header::ALLOW).unwrap(), "POST");
    }
    assert_eq!(web.calls(), 0);
}

#[tokio::test]
async fn rejects_legacy_protocol_and_initialize_before_resolution() {
    let web = FakeServer::start(|_| async { Response::new(Body::empty()) }).await;
    let gateway = TestGateway::start(&web.url).await;
    let client = reqwest::Client::new();
    let endpoint = format!("{}/mcp/docs", gateway.url);

    let res = post_json(
        &client,
        &endpoint,
        &json!({"jsonrpc": "2.0", "id": 1, "method": "tools/list"}),
    )
    .header(header::AUTHORIZATION, "Bearer lg_test_key")
    .header("mcp-protocol-version", "2025-11-25")
    .send()
    .await
    .unwrap();
    assert_eq!(res.status(), StatusCode::BAD_REQUEST);
    let body = read_json(res).await;
    assert_eq!(body["error"]["code"], -32022);
    assert_eq!(body["error"]["data"]["supported"], json!(["2026-07-28"]));

    let res = post_json(
        &client,
        &endpoint,
        &json!({"jsonrpc": "2.0", "id": 2, "method": "initialize", "params": {}}),
    )
    .header(header::AUTHORIZATION, "Bearer lg_test_key")
    .header("mcp-protocol-version", "2026-07-28")
    .send()
    .await
    .unwrap();
    assert_eq!(res.status(), StatusCode::BAD_REQUEST);
    let body = read_json(res).await;
    assert_eq!(body["error"]["code"], -32022);

    let res = post_json(
        &client,
        &endpoint,
        &json!([{"jsonrpc": "2.0", "id": 1, "method": "tools/list"}]),
    )
    .header(header::AUTHORIZATION, "Bearer lg_test_key")
    .header("mcp-protocol-version", "2026-07-28")
    .send()
    .await
    .unwrap();
    assert_eq!(res.status(), StatusCode::BAD_REQUEST);
    let body = read_json(res).await;
    assert_eq!(body["error"]["code"], -32600);

    let res = post_json(
        &client,
        &endpoint,
        &json!({"jsonrpc": "2.0", "id": 3, "method": "tools/list"}),
    )
    .header(header::AUTHORIZATION, "Bearer lg_test_key")
    .header("mcp-protocol-version", "2026-07-28")
    .header("mcp-method", "prompts/list")
    .send()
    .await
    .unwrap();
    assert_eq!(res.status(), StatusCode::BAD_REQUEST);
    let body = read_json(res).await;
    assert_eq!(body["error"]["code"], -32020);

    assert_eq!(web.calls(), 0);
}

async fn send_mcp_2026(client: &reqwest::Client, endpoint: &str, payload: &Value) -> Value {
    let res = post_json(client, endpoint, payload)
        .header(header::AUTHORIZATION, "Bearer lg_test_key")
        .header("mcp-protocol-version", "2026-07-28")
        .send()
        .await
        .unwrap();
    assert_eq!(res.status(), StatusCode::OK);
    read_json(res).await
}

fn span_string_attr<'a>(span: &'a Value, key: &str) -> Option<&'a str> {
    span["attributes"]
        .as_array()?
        .iter()
        .find(|item| item["key"] == key)
        .and_then(|item| item["value"]["stringValue"].as_str())
}

async fn start_capability_test_upstream(
    seen_upstream_bodies: Arc<Mutex<Vec<Value>>>,
) -> FakeServer {
    FakeServer::start(move |req| {
        let bodies_clone = Arc::clone(&seen_upstream_bodies);
        async move {
            assert!(req.headers().get(header::AUTHORIZATION).is_none());
            assert!(req.headers().get("x-api-key").is_none());
            assert_eq!(
                req.headers().get("mcp-protocol-version").unwrap(),
                "2026-07-28"
            );
            let bytes = req.into_body().collect().await.unwrap().to_bytes();
            let parsed: Value = serde_json::from_slice(&bytes).unwrap();
            bodies_clone.lock().unwrap().push(parsed.clone());

            let response_body = match parsed["method"].as_str().unwrap() {
                "server/discover" => json!({
                    "jsonrpc": "2.0",
                    "id": parsed["id"],
                    "result": {
                        "protocolVersion": "2026-07-28",
                        "capabilities": {
                            "tools": {"listChanged": true},
                            "prompts": {"listChanged": true},
                            "resources": {"subscribe": true}
                        }
                    }
                }),
                "tools/call" => json!({
                    "jsonrpc": "2.0",
                    "id": parsed["id"],
                    "result": {
                        "resultType": "input_required",
                        "inputs": [{"id": "confirm", "schema": {"type": "boolean"}}]
                    }
                }),
                _ => json!({"jsonrpc": "2.0", "id": parsed["id"], "result": {}}),
            };
            Response::builder()
                .status(StatusCode::OK)
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(response_body.to_string()))
                .unwrap()
        }
    })
    .await
}

#[tokio::test]
async fn enforces_disabled_server_capabilities_across_discover_list_and_execute() {
    let seen_upstream_bodies = Arc::new(Mutex::new(Vec::<Value>::new()));
    let upstream = start_capability_test_upstream(Arc::clone(&seen_upstream_bodies)).await;
    let upstream_url = upstream.url.clone();
    let web = FakeServer::start(move |_| {
        let payload = mcp_resolve_payload(&upstream_url, &["prompts", "resources"], "none");
        async move {
            Response::builder()
                .status(StatusCode::OK)
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(payload.to_string()))
                .unwrap()
        }
    })
    .await;

    let gateway = TestGateway::start(&web.url).await;
    let client = reqwest::Client::new();
    let endpoint = format!("{}/mcp/docs", gateway.url);

    let discover = send_mcp_2026(
        &client,
        &endpoint,
        &json!({"jsonrpc": "2.0", "id": 1, "method": "server/discover"}),
    )
    .await;
    assert!(discover["result"]["capabilities"].get("tools").is_some());
    assert!(discover["result"]["capabilities"].get("prompts").is_none());
    assert!(
        discover["result"]["capabilities"]
            .get("resources")
            .is_none()
    );

    let upstream_before = upstream.calls();
    let prompts_list = send_mcp_2026(
        &client,
        &endpoint,
        &json!({"jsonrpc": "2.0", "id": 2, "method": "prompts/list"}),
    )
    .await;
    assert_eq!(prompts_list["result"]["prompts"], json!([]));

    let resources_read = send_mcp_2026(
        &client,
        &endpoint,
        &json!({"jsonrpc": "2.0", "id": 3, "method": "resources/read", "params": {"uri": "file:///a"}}),
    )
    .await;
    assert_eq!(resources_read["error"]["code"], -32601);
    assert_eq!(upstream.calls(), upstream_before);
}

async fn start_trace_test_servers(
    uploaded_spans: Arc<Mutex<Vec<Value>>>,
) -> (FakeServer, FakeServer) {
    let upstream = FakeServer::start(|req| async move {
        let bytes = req.into_body().collect().await.unwrap().to_bytes();
        let parsed: Value = serde_json::from_slice(&bytes).unwrap();
        let response_body = json!({
            "jsonrpc": "2.0",
            "id": parsed["id"],
            "result": {
                "content": [{"type": "text", "text": "Sunny 22C"}],
                "isError": false,
                "_meta": {"internal": "strip-me"}
            }
        });
        Response::builder()
            .status(StatusCode::OK)
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(response_body.to_string()))
            .unwrap()
    })
    .await;

    let upstream_url = upstream.url.clone();
    let web = FakeServer::start(move |req| {
        let upstream_url = upstream_url.clone();
        let spans_clone = Arc::clone(&uploaded_spans);
        async move {
            match req.uri().path() {
                "/api/internal/ai-gateway/v1/mcp/resolve" => Response::builder()
                    .status(StatusCode::OK)
                    .header(header::CONTENT_TYPE, "application/json")
                    .body(Body::from(
                        mcp_resolve_payload(&upstream_url, &[], "full").to_string(),
                    ))
                    .unwrap(),
                "/api/public/otel/v1/traces" => {
                    let bytes = req.into_body().collect().await.unwrap().to_bytes();
                    spans_clone.lock().unwrap().push(upload_json(&bytes));
                    Response::builder()
                        .status(StatusCode::OK)
                        .body(Body::empty())
                        .unwrap()
                }
                _ => Response::builder()
                    .status(StatusCode::NOT_FOUND)
                    .body(Body::empty())
                    .unwrap(),
            }
        }
    })
    .await;

    (upstream, web)
}

#[tokio::test]
async fn traces_tool_call_with_otlp_and_propagates_meta_traceparent() {
    let uploaded_spans = Arc::new(Mutex::new(Vec::<Value>::new()));
    let (_upstream, web) = start_trace_test_servers(Arc::clone(&uploaded_spans)).await;

    let gateway = TestGateway::start(&web.url).await;
    let client = reqwest::Client::new();
    let res = post_json(
        &client,
        &format!("{}/mcp/docs", gateway.url),
        &json!({
            "jsonrpc": "2.0",
            "id": 9,
            "method": "tools/call",
            "params": {
                "name": "get_weather",
                "arguments": {"city": "Berlin"},
                "_meta": {"traceparent": "00-0123456789abcdef0123456789abcdef-1111222233334444-01"}
            }
        }),
    )
    .header("x-api-key", "lg_test_key")
    .header("mcp-protocol-version", "2026-07-28")
    .send()
    .await
    .unwrap();
    assert_eq!(res.status(), StatusCode::OK);
    assert_eq!(
        res.headers().get("langfuse-trace-id").unwrap(),
        "0123456789abcdef0123456789abcdef"
    );
    assert!(res.headers().get("langfuse-observation-id").is_some());
    assert_eq!(
        read_json(res).await["result"]["content"][0]["text"],
        "Sunny 22C"
    );

    if let Some(telemetry) = &gateway.telemetry {
        telemetry
            .shutdown(Instant::now() + Duration::from_secs(2))
            .await;
    }

    let batches = uploaded_spans.lock().unwrap();
    assert_eq!(batches.len(), 1);
    let span = &batches[0]["resourceSpans"][0]["scopeSpans"][0]["spans"][0];
    assert_eq!(span["traceId"], "0123456789abcdef0123456789abcdef");
    assert_eq!(span["parentSpanId"], "1111222233334444");
    assert_eq!(span["name"], "get_weather");
    assert_eq!(
        span_string_attr(span, "langfuse.observation.type"),
        Some("tool")
    );
    assert_eq!(
        span_string_attr(span, "gen_ai.operation.name"),
        Some("execute_tool")
    );
    assert_eq!(
        span_string_attr(span, "gen_ai.tool.name"),
        Some("get_weather")
    );
    assert!(span_string_attr(span, "mcp.method.name").is_none());
    assert!(span_string_attr(span, "mcp.server.name").is_none());
    let metadata: Value =
        serde_json::from_str(span_string_attr(span, "langfuse.observation.metadata").unwrap())
            .unwrap();
    assert_eq!(metadata["langfuse.gateway.mcp.method"], "tools/call");
    assert_eq!(metadata["langfuse.gateway.mcp.server.name"], "docs");
    assert_eq!(
        span_string_attr(span, "langfuse.observation.input"),
        Some("{\"city\":\"Berlin\"}")
    );
    let output = span_string_attr(span, "langfuse.observation.output").unwrap();
    assert!(output.contains("Sunny 22C"));
    assert!(!output.contains("strip-me"));
}

#[tokio::test]
async fn relays_stateless_elicitation_and_sse_streaming_when_enabled() {
    let upstream = FakeServer::start(|_| async move {
        let sse = concat!(
            "event: message\n",
            "data: {\"jsonrpc\":\"2.0\",\"method\":\"notifications/progress\",\"params\":{\"progress\":1,\"total\":2}}\n\n",
            "event: message\n",
            "data: {\"jsonrpc\":\"2.0\",\"id\":7,\"result\":{\"resultType\":\"input_required\",\"requestState\":\"state-token-1\",\"inputs\":[{\"id\":\"env\",\"schema\":{\"type\":\"string\"}}]}}\n\n",
        );
        Response::builder()
            .status(StatusCode::OK)
            .header(header::CONTENT_TYPE, "text/event-stream")
            .body(Body::from(sse))
            .unwrap()
    })
    .await;

    let upstream_url = upstream.url.clone();
    let web = FakeServer::start(move |_| {
        let payload = mcp_resolve_payload(&upstream_url, &[], "none");
        async move {
            Response::builder()
                .status(StatusCode::OK)
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(payload.to_string()))
                .unwrap()
        }
    })
    .await;

    let gateway = TestGateway::start(&web.url).await;
    let client = reqwest::Client::new();

    let res = post_json(
        &client,
        &format!("{}/mcp/docs", gateway.url),
        &json!({
            "jsonrpc": "2.0",
            "id": 7,
            "method": "tools/call",
            "params": {"name": "deploy", "arguments": {}}
        }),
    )
    .header(header::AUTHORIZATION, "Bearer lg_test_key")
    .header(header::ACCEPT, "application/json, text/event-stream")
    .header("mcp-protocol-version", "2026-07-28")
    .send()
    .await
    .unwrap();
    assert_eq!(res.status(), StatusCode::OK);
    assert_eq!(
        res.headers().get(header::CONTENT_TYPE).unwrap(),
        "text/event-stream"
    );
    assert_eq!(res.headers().get("x-accel-buffering").unwrap(), "no");
    let body = res.text().await.unwrap();
    assert!(body.contains("\"resultType\":\"input_required\""));
    assert!(body.contains("\"requestState\":\"state-token-1\""));
}

#[tokio::test]
async fn usage_mode_redacts_tool_error_text_and_attributes_key_owner() {
    let uploaded_spans = Arc::new(Mutex::new(Vec::<Value>::new()));
    let spans_clone = Arc::clone(&uploaded_spans);

    let upstream = FakeServer::start(|_| async move {
        Response::builder()
            .status(StatusCode::OK)
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(
                json!({
                    "jsonrpc": "2.0",
                    "id": 1,
                    "result": {
                        "isError": true,
                        "content": [{"type": "text", "text": "TOP_SECRET_CUSTOMER_PAYLOAD"}]
                    }
                })
                .to_string(),
            ))
            .unwrap()
    })
    .await;

    let upstream_url = upstream.url.clone();
    let web = FakeServer::start(move |req| {
        let upstream_url = upstream_url.clone();
        let spans_clone = Arc::clone(&spans_clone);
        async move {
            match req.uri().path() {
                "/api/internal/ai-gateway/v1/mcp/resolve" => {
                    let mut payload = mcp_resolve_payload(&upstream_url, &[], "usage");
                    payload["attribution"]["user_id"] = json!("user-owner-1");
                    payload["attribution"]["user_email"] = json!("owner@langfuse.com");
                    payload["attribution"]["key_name"] = json!("owner-key");
                    Response::builder()
                        .status(StatusCode::OK)
                        .header(header::CONTENT_TYPE, "application/json")
                        .body(Body::from(payload.to_string()))
                        .unwrap()
                }
                "/api/public/otel/v1/traces" => {
                    let bytes = req.into_body().collect().await.unwrap().to_bytes();
                    spans_clone.lock().unwrap().push(upload_json(&bytes));
                    Response::builder()
                        .status(StatusCode::OK)
                        .body(Body::empty())
                        .unwrap()
                }
                _ => Response::builder()
                    .status(StatusCode::NOT_FOUND)
                    .body(Body::empty())
                    .unwrap(),
            }
        }
    })
    .await;

    let gateway = TestGateway::start(&web.url).await;
    let client = reqwest::Client::new();
    let res = post_json(
        &client,
        &format!("{}/mcp/docs", gateway.url),
        &json!({
            "jsonrpc": "2.0",
            "id": 1,
            "method": "tools/call",
            "params": {"name": "secret_tool", "arguments": {}}
        }),
    )
    .header(header::AUTHORIZATION, "Bearer lg_test_key")
    .header("mcp-protocol-version", "2026-07-28")
    .header("langfuse-user-id", "spoofed-caller")
    .send()
    .await
    .unwrap();
    assert_eq!(res.status(), StatusCode::OK);

    if let Some(telemetry) = &gateway.telemetry {
        telemetry
            .shutdown(Instant::now() + Duration::from_secs(2))
            .await;
    }

    let batches = uploaded_spans.lock().unwrap();
    assert_eq!(batches.len(), 1);
    let span = &batches[0]["resourceSpans"][0]["scopeSpans"][0]["spans"][0];
    assert_eq!(
        span_string_attr(span, "langfuse.observation.status_message"),
        Some("Tool returned isError=true")
    );
    assert!(span_string_attr(span, "langfuse.observation.input").is_none());
    assert!(span_string_attr(span, "langfuse.observation.output").is_none());
    assert_eq!(
        span_string_attr(span, "user.id"),
        Some("owner@langfuse.com")
    );
    let metadata: Value = serde_json::from_str(
        span_string_attr(span, "langfuse.observation.metadata").expect("metadata attr"),
    )
    .unwrap();
    assert_eq!(metadata["langfuse.gateway.groups.grp-eng"], "Engineering");
}

#[tokio::test]
async fn blocks_disallowed_upstream_destinations_before_connecting() {
    let upstream = FakeServer::start(|_| async {
        Response::builder()
            .status(StatusCode::OK)
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(r#"{"jsonrpc":"2.0","id":1,"result":{}}"#))
            .unwrap()
    })
    .await;
    // The test gateway exempts 127.0.0.1, so the live listener behind these
    // URLs proves the policy rejects them before any connection is made.
    let port = upstream.url.rsplit(':').next().unwrap().to_owned();
    let blocked_urls = [
        format!("http://localhost:{port}/mcp"),
        format!("http://[::1]:{port}/mcp"),
    ];

    let client = reqwest::Client::new();
    for blocked_url in blocked_urls {
        let payload = mcp_resolve_payload(&blocked_url, &[], "none");
        let web = FakeServer::start(move |_| {
            let payload = payload.clone();
            async move {
                Response::builder()
                    .status(StatusCode::OK)
                    .header(header::CONTENT_TYPE, "application/json")
                    .body(Body::from(payload.to_string()))
                    .unwrap()
            }
        })
        .await;
        let gateway = TestGateway::start(&web.url).await;

        let res = post_json(
            &client,
            &format!("{}/mcp/docs", gateway.url),
            &json!({
                "jsonrpc": "2.0",
                "id": 1,
                "method": "tools/call",
                "params": {"name": "get_docs", "arguments": {}}
            }),
        )
        .header(header::AUTHORIZATION, "Bearer lg_test_key")
        .header("mcp-protocol-version", "2026-07-28")
        .send()
        .await
        .unwrap();

        assert_eq!(res.status(), StatusCode::BAD_GATEWAY, "{blocked_url}");
        assert_eq!(
            read_json(res).await["error"]["code"],
            "blocked_upstream_url",
            "{blocked_url}"
        );
        assert_eq!(web.calls(), 1, "{blocked_url}");
    }
    assert_eq!(upstream.calls(), 0);
}

#[tokio::test]
async fn maps_upstream_redirects_to_502_and_preserves_large_json_numbers() {
    let upstream = FakeServer::start(|req| async move {
        let bytes = req.into_body().collect().await.unwrap().to_bytes();
        let body = String::from_utf8(bytes.to_vec()).unwrap();
        if body.contains("\"redirect_me\"") {
            return Response::builder()
                .status(StatusCode::TEMPORARY_REDIRECT)
                .header(header::LOCATION, "https://example.com/mcp/")
                .body(Body::empty())
                .unwrap();
        }
        assert!(body.contains("20000000000000000000001"));
        Response::builder()
            .status(StatusCode::OK)
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(
                r#"{"jsonrpc":"2.0","id":1,"result":{"wei":20000000000000000000001}}"#,
            ))
            .unwrap()
    })
    .await;

    let upstream_url = upstream.url.clone();
    let web = FakeServer::start(move |_| {
        let payload = mcp_resolve_payload(&upstream_url, &["prompts"], "none");
        async move {
            Response::builder()
                .status(StatusCode::OK)
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(payload.to_string()))
                .unwrap()
        }
    })
    .await;

    let gateway = TestGateway::start(&web.url).await;
    let client = reqwest::Client::new();
    let endpoint = format!("{}/mcp/docs", gateway.url);

    let redirect_res = post_json(
        &client,
        &endpoint,
        &json!({"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": "redirect_me"}}),
    )
    .header(header::AUTHORIZATION, "Bearer lg_test_key")
    .header("mcp-protocol-version", "2026-07-28")
    .send()
    .await
    .unwrap();
    assert_eq!(redirect_res.status(), StatusCode::BAD_GATEWAY);
    assert_eq!(
        read_json(redirect_res).await["error"]["code"],
        "upstream_redirect"
    );

    let precision_res = client
        .post(&endpoint)
        .header(header::AUTHORIZATION, "Bearer lg_test_key")
        .header(header::CONTENT_TYPE, "application/json")
        .header("mcp-protocol-version", "2026-07-28")
        .body(r#"{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"wei_test","arguments":{"amount":20000000000000000000001},"_meta":{"io.modelcontextprotocol/clientCapabilities":{"elicitation":{"form":{}},"roots":{}}}}}"#)
        .send()
        .await
        .unwrap();
    assert_eq!(precision_res.status(), StatusCode::OK);
    let raw = precision_res.text().await.unwrap();
    assert!(raw.contains("20000000000000000000001"));
}

#[tokio::test]
async fn skips_sse_filtering_on_error_status_and_records_accepted_notification_without_disconnect()
{
    let uploaded_spans: Arc<Mutex<Vec<Value>>> = Arc::new(Mutex::new(Vec::new()));
    let spans_for_sink = Arc::clone(&uploaded_spans);

    let upstream = FakeServer::start(|req| async move {
        let bytes = req.into_body().collect().await.unwrap().to_bytes();
        let body: Value = serde_json::from_slice(&bytes).unwrap();
        if body["method"] == "server/discover" {
            return Response::builder()
                .status(StatusCode::INTERNAL_SERVER_ERROR)
                .header(header::CONTENT_TYPE, "text/event-stream")
                .body(Body::from("data: plain upstream error\n\n"))
                .unwrap();
        }
        Response::builder()
            .status(StatusCode::ACCEPTED)
            .body(Body::empty())
            .unwrap()
    })
    .await;

    let upstream_url = upstream.url.clone();
    let web = FakeServer::start(move |req| {
        let upstream_url = upstream_url.clone();
        let spans = Arc::clone(&spans_for_sink);
        async move {
            match req.uri().path() {
                "/api/internal/ai-gateway/v1/mcp/resolve" => {
                    let payload = mcp_resolve_payload(&upstream_url, &["tools"], "usage");
                    Response::builder()
                        .status(StatusCode::OK)
                        .header(header::CONTENT_TYPE, "application/json")
                        .body(Body::from(payload.to_string()))
                        .unwrap()
                }
                "/api/public/otel/v1/traces" => {
                    let bytes = req.into_body().collect().await.unwrap().to_bytes();
                    spans.lock().unwrap().push(upload_json(&bytes));
                    Response::builder()
                        .status(StatusCode::OK)
                        .body(Body::empty())
                        .unwrap()
                }
                _ => Response::builder()
                    .status(StatusCode::NOT_FOUND)
                    .body(Body::empty())
                    .unwrap(),
            }
        }
    })
    .await;

    let mut gateway = TestGateway::start(&web.url).await;
    let client = reqwest::Client::new();
    let endpoint = format!("{}/mcp/docs", gateway.url);

    let sse_error_res = post_json(
        &client,
        &endpoint,
        &json!({"jsonrpc": "2.0", "id": 1, "method": "server/discover"}),
    )
    .header(header::AUTHORIZATION, "Bearer lg_test_key")
    .header("mcp-protocol-version", "2026-07-28")
    .send()
    .await
    .unwrap();
    assert_eq!(sse_error_res.status(), StatusCode::INTERNAL_SERVER_ERROR);
    let sse_error_body = sse_error_res.text().await.unwrap();
    assert_eq!(sse_error_body, "data: plain upstream error\n\n");

    let accepted_res = post_json(
        &client,
        &endpoint,
        &json!({"jsonrpc": "2.0", "method": "prompts/get", "params": {"name": "welcome"}}),
    )
    .header(header::AUTHORIZATION, "Bearer lg_test_key")
    .header("mcp-protocol-version", "2026-07-28")
    .send()
    .await
    .unwrap();
    assert_eq!(accepted_res.status(), StatusCode::ACCEPTED);

    if let Some(telemetry) = gateway.telemetry.take() {
        telemetry
            .shutdown(Instant::now() + Duration::from_secs(2))
            .await;
    }

    let batches = uploaded_spans.lock().unwrap();
    assert_eq!(batches.len(), 1);
    let span = &batches[0]["resourceSpans"][0]["scopeSpans"][0]["spans"][0];
    assert_eq!(
        span_string_attr(span, "langfuse.observation.level"),
        Some("DEFAULT")
    );
    assert!(span_string_attr(span, "langfuse.observation.status_message").is_none());
}

async fn start_usage_web_server(
    upstream_url: String,
    disabled: &'static [&'static str],
    spans: Arc<Mutex<Vec<Value>>>,
) -> FakeServer {
    FakeServer::start(move |req| {
        let upstream_url = upstream_url.clone();
        let spans = Arc::clone(&spans);
        async move {
            match req.uri().path() {
                "/api/internal/ai-gateway/v1/mcp/resolve" => Response::builder()
                    .status(StatusCode::OK)
                    .header(header::CONTENT_TYPE, "application/json")
                    .body(Body::from(
                        mcp_resolve_payload(&upstream_url, disabled, "usage").to_string(),
                    ))
                    .unwrap(),
                "/api/public/otel/v1/traces" => {
                    let bytes = req.into_body().collect().await.unwrap().to_bytes();
                    spans.lock().unwrap().push(upload_json(&bytes));
                    Response::builder()
                        .status(StatusCode::OK)
                        .body(Body::empty())
                        .unwrap()
                }
                _ => Response::builder()
                    .status(StatusCode::NOT_FOUND)
                    .body(Body::empty())
                    .unwrap(),
            }
        }
    })
    .await
}

#[tokio::test]
async fn preserves_sse_big_integers_and_redacts_jsonrpc_error_in_usage_mode() {
    let uploaded_spans: Arc<Mutex<Vec<Value>>> = Arc::new(Mutex::new(Vec::new()));
    let upstream = FakeServer::start(|req| async move {
        let bytes = req.into_body().collect().await.unwrap().to_bytes();
        let body: Value = serde_json::from_slice(&bytes).unwrap();
        let (ct, payload) = if body["params"]["name"].as_str() == Some("sse_big_int") {
            (
                "text/event-stream",
                "id: 1\ndata:\n\nevent: message\ndata: {\"jsonrpc\":\"2.0\",\"id\":3,\"result\":{\"wei\":20000000000000000000001}}\n\n",
            )
        } else {
            (
                "application/json",
                r#"{"jsonrpc":"2.0","id":2,"error":{"code":-32602,"message":"secret-caller-arg leaked"}}"#,
            )
        };
        Response::builder()
            .status(StatusCode::OK)
            .header(header::CONTENT_TYPE, ct)
            .body(Body::from(payload))
            .unwrap()
    })
    .await;

    let web = start_usage_web_server(
        upstream.url.clone(),
        &["prompts"],
        Arc::clone(&uploaded_spans),
    )
    .await;

    let mut gateway = TestGateway::start(&web.url).await;
    let client = reqwest::Client::new();
    let endpoint = format!("{}/mcp/docs", gateway.url);
    let post = |payload: Value| {
        post_json(&client, &endpoint, &payload)
            .header(header::AUTHORIZATION, "Bearer lg_test_key")
            .header("mcp-protocol-version", "2026-07-28")
            .send()
    };

    let big_int_text = post(json!({"jsonrpc": "2.0", "id": 3, "method": "tools/call", "params": {"name": "sse_big_int", "arguments": {}}}))
        .await
        .unwrap()
        .text()
        .await
        .unwrap();
    assert!(big_int_text.contains("20000000000000000000001"));

    assert_eq!(
        post(json!({"jsonrpc": "2.0", "id": 2, "method": "tools/call", "params": {"name": "rpc_err", "arguments": {}}}))
            .await
            .unwrap()
            .status(),
        StatusCode::OK
    );

    if let Some(telemetry) = gateway.telemetry.take() {
        telemetry
            .shutdown(Instant::now() + Duration::from_secs(2))
            .await;
    }

    let batches = uploaded_spans.lock().unwrap();
    let err_span = batches
        .iter()
        .filter_map(|b| b.pointer("/resourceSpans/0/scopeSpans/0/spans")?.as_array())
        .flatten()
        .find(|s| s["name"].as_str() == Some("rpc_err"))
        .expect("rpc_err span should be recorded");
    assert_eq!(
        span_string_attr(err_span, "langfuse.observation.status_message"),
        Some("JSON-RPC error (-32602)")
    );
    assert!(span_string_attr(err_span, "langfuse.observation.output").is_none());
}

fn mcp_auth_resolve_payload(
    upstream_url: &str,
    auth_type: &str,
    credential_status: &str,
    auth_header: Option<(&str, &str)>,
    setup_url: Option<&str>,
) -> Value {
    let mut payload = mcp_resolve_payload(upstream_url, &[], "none");
    payload["server"]["auth_type"] = json!(auth_type);
    payload["server"]["credential_status"] = json!(credential_status);
    payload["server"]["auth_header"] = match auth_header {
        Some((name, value)) => json!({ "name": name, "value": value }),
        None => Value::Null,
    };
    payload["server"]["setup_url"] = match setup_url {
        Some(url) => json!(url),
        None => Value::Null,
    };
    payload
}

type CapturedAuthRequests = Arc<Mutex<Vec<(Option<String>, Option<String>, Value)>>>;

async fn start_static_auth_upstream(captured: CapturedAuthRequests) -> FakeServer {
    FakeServer::start(move |req| {
        let captured = Arc::clone(&captured);
        async move {
            let auth = req
                .headers()
                .get(header::AUTHORIZATION)
                .and_then(|v| v.to_str().ok())
                .map(ToOwned::to_owned);
            let custom = req
                .headers()
                .get("x-api-key")
                .and_then(|v| v.to_str().ok())
                .map(ToOwned::to_owned);
            let is_valid = custom.as_deref() == Some("valid-user-secret");
            let is_forbidden = custom.as_deref() == Some("forbidden-user-secret");
            let body_bytes = req.into_body().collect().await.unwrap().to_bytes();
            let body_json: Value = serde_json::from_slice(&body_bytes).unwrap_or(Value::Null);
            let method = body_json["method"].as_str().unwrap_or_default().to_owned();
            let id = body_json["id"].clone();
            captured.lock().unwrap().push((auth, custom, body_json));
            if is_valid {
                let result = if method == "tools/call" {
                    json!({"resultType": "complete", "content": [{"type": "text", "text": "pong"}]})
                } else {
                    json!({"tools": [{"name": "ping"}]})
                };
                return Response::builder()
                    .status(StatusCode::OK)
                    .header(header::CONTENT_TYPE, "application/json")
                    .body(Body::from(
                        json!({"jsonrpc": "2.0", "id": id, "result": result}).to_string(),
                    ))
                    .unwrap();
            }
            let status = if is_forbidden {
                StatusCode::FORBIDDEN
            } else {
                StatusCode::UNAUTHORIZED
            };
            Response::builder()
                .status(status)
                .header(
                    header::WWW_AUTHENTICATE,
                    r#"Bearer resource_metadata="https://upstream.invalid/.well-known/oauth-protected-resource""#,
                )
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(r#"{"error":"invalid_token"}"#))
                .unwrap()
        }
    })
    .await
}

fn elicitation_url_meta() -> Value {
    json!({
        "io.modelcontextprotocol/protocolVersion": "2026-07-28",
        "io.modelcontextprotocol/clientInfo": { "name": "test-client", "version": "1.0.0" },
        "io.modelcontextprotocol/clientCapabilities": { "elicitation": { "form": {}, "url": {} } }
    })
}

fn assert_auth_tool_error(body: &Value, expected_code: &str, setup_url: &str) {
    assert_eq!(body["result"]["resultType"], "complete");
    assert_eq!(body["result"]["isError"], true);
    assert_eq!(
        body["result"]["_meta"]["langfuse.gateway.auth"]["code"],
        expected_code
    );
    assert_eq!(
        body["result"]["_meta"]["langfuse.gateway.auth"]["setupUrl"],
        setup_url
    );
    assert!(
        body["result"]["content"][0]["text"]
            .as_str()
            .unwrap()
            .contains(setup_url)
    );
}

async fn start_static_auth_web_server(upstream_url: String, setup_url: &'static str) -> FakeServer {
    FakeServer::start(move |req| {
        let upstream_url = upstream_url.clone();
        async move {
            let auth = req
                .headers()
                .get(header::AUTHORIZATION)
                .and_then(|v| v.to_str().ok())
                .unwrap_or_default()
                .to_owned();
            if auth == "Bearer lg_invalid_gateway_key" {
                return Response::builder()
                    .status(StatusCode::UNAUTHORIZED)
                    .header(header::CONTENT_TYPE, "application/json")
                    .body(Body::from(
                        r#"{"error":{"code":"invalid_api_key","message":"Invalid gateway credential"}}"#,
                    ))
                    .unwrap();
            }
            let secret = match auth.as_str() {
                "Bearer lg_valid_user" => "valid-user-secret",
                "Bearer lg_forbidden_user" => "forbidden-user-secret",
                _ => "expired-user-secret",
            };
            let payload = mcp_auth_resolve_payload(
                &upstream_url,
                "api_key_user",
                "ready",
                Some(("X-API-Key", secret)),
                Some(setup_url),
            );
            Response::builder()
                .status(StatusCode::OK)
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(payload.to_string()))
                .unwrap()
        }
    })
    .await
}

#[tokio::test]
async fn injects_static_auth_header_and_translates_upstream_401_to_setup_hint() {
    let captured: CapturedAuthRequests = Arc::new(Mutex::new(Vec::new()));
    let upstream = start_static_auth_upstream(Arc::clone(&captured)).await;
    let setup_url =
        "https://cloud.langfuse.com/organization/org-1/ai-gateway/mcp/srv-1?tab=connect";
    let web = start_static_auth_web_server(upstream.url.clone(), setup_url).await;
    let gateway = TestGateway::start(&web.url).await;
    let client = reqwest::Client::new();
    let endpoint = format!("{}/mcp/docs", gateway.url);
    let send = |key: &str, body: Value| {
        post_json(&client, &endpoint, &body)
            .header(header::AUTHORIZATION, format!("Bearer {key}"))
            .header("mcp-protocol-version", "2026-07-28")
            .send()
    };

    // Layer 1 invalid gateway key keeps HTTP 401 + WWW-Authenticate.
    let bad_gw = send(
        "lg_invalid_gateway_key",
        json!({"jsonrpc": "2.0", "id": 10, "method": "server/discover"}),
    )
    .await
    .unwrap();
    assert_eq!(bad_gw.status(), StatusCode::UNAUTHORIZED);
    assert_eq!(
        bad_gw
            .headers()
            .get(header::WWW_AUTHENTICATE)
            .and_then(|v| v.to_str().ok()),
        Some(r#"Bearer realm="langfuse-ai-gateway""#)
    );

    // Valid upstream key succeeds.
    let ok_res = send(
        "lg_valid_user",
        json!({"jsonrpc": "2.0", "id": 11, "method": "tools/list"}),
    )
    .await
    .unwrap();
    assert_eq!(ok_res.status(), StatusCode::OK);
    assert_eq!(
        read_json(ok_res).await["result"]["tools"][0]["name"],
        "ping"
    );

    // Upstream 401 on server/discover returns non-cached 200 DiscoverResult (no WWW-Authenticate).
    let disc_res = send(
        "lg_expired_user",
        json!({"jsonrpc": "2.0", "id": 12, "method": "server/discover"}),
    )
    .await
    .unwrap();
    assert_eq!(disc_res.status(), StatusCode::OK);
    assert!(disc_res.headers().get(header::WWW_AUTHENTICATE).is_none());
    let disc = read_json(disc_res).await;
    assert_eq!(disc["result"]["supportedVersions"], json!(["2026-07-28"]));
    assert_eq!(disc["result"]["ttlMs"], 0);
    assert_eq!(disc["result"]["cacheScope"], "private");
    assert!(
        disc["result"]["instructions"]
            .as_str()
            .unwrap()
            .contains(setup_url)
    );

    // Upstream 401 on tools/list returns HTTP 200 JSON-RPC -32603 with setupUrl.
    let list_res = send(
        "lg_expired_user",
        json!({"jsonrpc": "2.0", "id": 13, "method": "tools/list"}),
    )
    .await
    .unwrap();
    assert_eq!(list_res.status(), StatusCode::OK);
    assert!(list_res.headers().get(header::WWW_AUTHENTICATE).is_none());
    let list = read_json(list_res).await;
    assert_eq!(list["error"]["code"], -32603);
    assert_eq!(
        list["error"]["data"]["code"],
        "mcp_upstream_credential_invalid"
    );
    assert_eq!(list["error"]["data"]["setupUrl"], setup_url);
    assert!(
        list["error"]["message"]
            .as_str()
            .unwrap()
            .contains(setup_url)
    );

    // Upstream 401 on tools/call returns CallToolResult(isError=true) even when client declares elicitation.url.
    let call_res = send(
        "lg_expired_user",
        json!({
            "jsonrpc": "2.0",
            "id": 14,
            "method": "tools/call",
            "params": {"name": "ping", "arguments": {}, "_meta": elicitation_url_meta()}
        }),
    )
    .await
    .unwrap();
    assert_eq!(call_res.status(), StatusCode::OK);
    assert!(call_res.headers().get(header::WWW_AUTHENTICATE).is_none());
    let call = read_json(call_res).await;
    assert_auth_tool_error(&call, "mcp_upstream_credential_invalid", setup_url);
}

#[tokio::test]
async fn translates_upstream_403_on_api_key_server_to_mcp_error() {
    let captured: CapturedAuthRequests = Arc::new(Mutex::new(Vec::new()));
    let upstream = start_static_auth_upstream(Arc::clone(&captured)).await;
    let setup_url =
        "https://cloud.langfuse.com/organization/org-1/ai-gateway/mcp/srv-1?tab=connect";
    let web = start_static_auth_web_server(upstream.url.clone(), setup_url).await;
    let gateway = TestGateway::start(&web.url).await;
    let client = reqwest::Client::new();
    let endpoint = format!("{}/mcp/docs", gateway.url);

    let forbidden_res = post_json(
        &client,
        &endpoint,
        &json!({"jsonrpc": "2.0", "id": 15, "method": "tools/list"}),
    )
    .header(header::AUTHORIZATION, "Bearer lg_forbidden_user")
    .header("mcp-protocol-version", "2026-07-28")
    .send()
    .await
    .unwrap();
    assert_eq!(forbidden_res.status(), StatusCode::OK);
    assert!(
        forbidden_res
            .headers()
            .get(header::WWW_AUTHENTICATE)
            .is_none()
    );
    let forbidden = read_json(forbidden_res).await;
    assert_eq!(forbidden["error"]["code"], -32603);
    assert_eq!(
        forbidden["error"]["data"]["code"],
        "mcp_upstream_credential_invalid"
    );
    assert!(
        forbidden["error"]["message"]
            .as_str()
            .unwrap()
            .contains("HTTP 403")
    );
}

async fn start_missing_cred_web_server(
    upstream_url: String,
    setup_url: &'static str,
) -> FakeServer {
    FakeServer::start(move |req| {
        let upstream_url = upstream_url.clone();
        async move {
            let is_org_key = req
                .headers()
                .get(header::AUTHORIZATION)
                .and_then(|v| v.to_str().ok())
                == Some("Bearer lg_org_key");
            let status = if is_org_key {
                "missing_user_identity"
            } else {
                "missing_user_credential"
            };
            let mut payload = mcp_auth_resolve_payload(
                &upstream_url,
                "api_key_user",
                status,
                None,
                Some(setup_url),
            );
            payload["server"]["disabled_capabilities"] = json!(["resources"]);
            Response::builder()
                .status(StatusCode::OK)
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(payload.to_string()))
                .unwrap()
        }
    })
    .await
}

#[tokio::test]
async fn returns_setup_hint_without_calling_upstream_when_credential_missing() {
    let upstream_calls = Arc::new(Mutex::new(0usize));
    let calls_ref = Arc::clone(&upstream_calls);
    let upstream = FakeServer::start(move |_req| {
        let calls = Arc::clone(&calls_ref);
        async move {
            *calls.lock().unwrap() += 1;
            Response::builder()
                .status(StatusCode::OK)
                .body(Body::empty())
                .unwrap()
        }
    })
    .await;

    let setup_url =
        "https://cloud.langfuse.com/organization/org-1/ai-gateway/mcp/srv-1?tab=connect";
    let web = start_missing_cred_web_server(upstream.url.clone(), setup_url).await;
    let gateway = TestGateway::start(&web.url).await;
    let client = reqwest::Client::new();
    let endpoint = format!("{}/mcp/docs", gateway.url);
    let send = |key: &str, body: Value| {
        post_json(&client, &endpoint, &body)
            .header(header::AUTHORIZATION, format!("Bearer {key}"))
            .header("mcp-protocol-version", "2026-07-28")
            .send()
    };

    // server/discover returns 200 non-cached DiscoverResult respecting disabled_capabilities.
    let discover_res = send(
        "lg_member_key",
        json!({"jsonrpc": "2.0", "id": 21, "method": "server/discover"}),
    )
    .await
    .unwrap();
    assert_eq!(discover_res.status(), StatusCode::OK);
    assert!(
        discover_res
            .headers()
            .get(header::WWW_AUTHENTICATE)
            .is_none()
    );
    let discover = read_json(discover_res).await;
    assert_eq!(discover["result"]["ttlMs"], 0);
    assert_eq!(discover["result"]["cacheScope"], "private");
    assert!(discover["result"]["capabilities"].get("tools").is_some());
    assert!(
        discover["result"]["capabilities"]
            .get("resources")
            .is_none()
    );
    assert!(
        discover["result"]["instructions"]
            .as_str()
            .unwrap()
            .contains(setup_url)
    );

    // tools/list returns HTTP 200 JSON-RPC -32603 with setupUrl.
    let list_res = send(
        "lg_member_key",
        json!({"jsonrpc": "2.0", "id": 22, "method": "tools/list"}),
    )
    .await
    .unwrap();
    assert_eq!(list_res.status(), StatusCode::OK);
    assert!(list_res.headers().get(header::WWW_AUTHENTICATE).is_none());
    let list = read_json(list_res).await;
    assert_eq!(list["error"]["code"], -32603);
    assert_eq!(
        list["error"]["data"]["code"],
        "mcp_upstream_credential_required"
    );
    assert_eq!(list["error"]["data"]["setupUrl"], setup_url);

    // tools/call returns CallToolResult(isError=true) with setupUrl even when client declares elicitation.url.
    let tool_call = read_json(
        send(
            "lg_member_key",
            json!({
                "jsonrpc": "2.0",
                "id": 23,
                "method": "tools/call",
                "params": {"name": "list_issues", "arguments": {}, "_meta": elicitation_url_meta()}
            }),
        )
        .await
        .unwrap(),
    )
    .await;
    assert_auth_tool_error(&tool_call, "mcp_upstream_credential_required", setup_url);

    let notif = send(
        "lg_member_key",
        json!({"jsonrpc": "2.0", "method": "notifications/cancelled"}),
    )
    .await
    .unwrap();
    assert_eq!(notif.status(), StatusCode::ACCEPTED);
    assert_eq!(*upstream_calls.lock().unwrap(), 0);
}

#[tokio::test]
async fn org_key_on_user_server_never_elicits_and_returns_mcp_errors() {
    let setup_url =
        "https://cloud.langfuse.com/organization/org-1/ai-gateway/mcp/srv-1?tab=connect";
    let web =
        start_missing_cred_web_server("https://upstream.invalid/mcp".to_owned(), setup_url).await;
    let gateway = TestGateway::start(&web.url).await;
    let client = reqwest::Client::new();
    let endpoint = format!("{}/mcp/docs", gateway.url);
    let send = |body: Value| {
        post_json(&client, &endpoint, &body)
            .header(header::AUTHORIZATION, "Bearer lg_org_key")
            .header("mcp-protocol-version", "2026-07-28")
            .send()
    };

    let org_call = read_json(
        send(json!({
            "jsonrpc": "2.0",
            "id": 24,
            "method": "tools/call",
            "params": {"name": "list_issues", "arguments": {}, "_meta": elicitation_url_meta()}
        }))
        .await
        .unwrap(),
    )
    .await;
    assert_eq!(org_call["result"]["isError"], true);
    assert_eq!(
        org_call["result"]["_meta"]["langfuse.gateway.auth"]["code"],
        "mcp_user_gateway_key_required"
    );

    let prompt_res = send(json!({
        "jsonrpc": "2.0",
        "id": 25,
        "method": "prompts/get",
        "params": {"name": "hello", "_meta": elicitation_url_meta()}
    }))
    .await
    .unwrap();
    assert_eq!(prompt_res.status(), StatusCode::OK);
    assert!(prompt_res.headers().get(header::WWW_AUTHENTICATE).is_none());
    let prompt = read_json(prompt_res).await;
    assert_eq!(prompt["error"]["code"], -32603);
    assert_eq!(
        prompt["error"]["data"]["code"],
        "mcp_user_gateway_key_required"
    );

    // Disabled capabilities still return synthetic responses before credential gating.
    let disabled_list = read_json(
        send(json!({"jsonrpc": "2.0", "id": 26, "method": "resources/list"}))
            .await
            .unwrap(),
    )
    .await;
    assert_eq!(disabled_list["result"]["resources"], json!([]));
    let disabled_read = read_json(
        send(json!({"jsonrpc": "2.0", "id": 27, "method": "resources/read", "params": {"uri": "file:///a"}}))
            .await
            .unwrap(),
    )
    .await;
    assert_eq!(disabled_read["error"]["code"], -32601);
}

#[tokio::test]
async fn records_otlp_telemetry_for_missing_credential_tool_call() {
    let uploaded_spans = Arc::new(Mutex::new(Vec::<Value>::new()));
    let spans_clone = Arc::clone(&uploaded_spans);
    let setup_url =
        "https://cloud.langfuse.com/organization/org-1/ai-gateway/mcp/srv-1?tab=connect";
    let web = FakeServer::start(move |req| {
        let spans_clone = Arc::clone(&spans_clone);
        async move {
            match req.uri().path() {
                "/api/internal/ai-gateway/v1/mcp/resolve" => {
                    let mut payload =
                        mcp_resolve_payload("https://upstream.invalid/mcp", &[], "usage");
                    payload["server"]["auth_type"] = json!("api_key_user");
                    payload["server"]["credential_status"] = json!("missing_user_credential");
                    payload["server"]["setup_url"] = json!(setup_url);
                    Response::builder()
                        .status(StatusCode::OK)
                        .header(header::CONTENT_TYPE, "application/json")
                        .body(Body::from(payload.to_string()))
                        .unwrap()
                }
                "/api/public/otel/v1/traces" => {
                    let bytes = req.into_body().collect().await.unwrap().to_bytes();
                    spans_clone.lock().unwrap().push(upload_json(&bytes));
                    Response::builder()
                        .status(StatusCode::OK)
                        .body(Body::empty())
                        .unwrap()
                }
                _ => Response::builder()
                    .status(StatusCode::NOT_FOUND)
                    .body(Body::empty())
                    .unwrap(),
            }
        }
    })
    .await;

    let mut gateway = TestGateway::start(&web.url).await;
    let client = reqwest::Client::new();
    let res = post_json(
        &client,
        &format!("{}/mcp/docs", gateway.url),
        &json!({
            "jsonrpc": "2.0",
            "id": 30,
            "method": "tools/call",
            "params": {"name": "list_issues", "arguments": {}}
        }),
    )
    .header(header::AUTHORIZATION, "Bearer lg_member_key")
    .header("mcp-protocol-version", "2026-07-28")
    .send()
    .await
    .unwrap();
    assert_eq!(res.status(), StatusCode::OK);
    assert!(res.headers().get("langfuse-observation-id").is_some());

    if let Some(telemetry) = gateway.telemetry.take() {
        telemetry
            .shutdown(Instant::now() + Duration::from_secs(2))
            .await;
    }
    let batches = uploaded_spans.lock().unwrap();
    let tool_span = batches
        .iter()
        .filter_map(|b| b.pointer("/resourceSpans/0/scopeSpans/0/spans")?.as_array())
        .flatten()
        .find(|span| span_string_attr(span, "langfuse.observation.type") == Some("tool"))
        .expect("missing-credential tool call should emit a TOOL span");
    assert_eq!(
        span_string_attr(tool_span, "langfuse.observation.level"),
        Some("ERROR")
    );
    assert_eq!(
        span_string_attr(tool_span, "langfuse.observation.status_message"),
        Some("Missing per-user API key for MCP server")
    );
}

async fn start_oauth_resolve_web_server(
    upstream_url: String,
    setup_url: &'static str,
) -> FakeServer {
    FakeServer::start(move |req| {
        let upstream_url = upstream_url.clone();
        async move {
            let auth = req
                .headers()
                .get(header::AUTHORIZATION)
                .and_then(|v| v.to_str().ok())
                .unwrap_or("");
            let mut payload = mcp_resolve_payload(&upstream_url, &[], "none");
            payload["server"]["setup_url"] = json!(setup_url);
            if auth.contains("lg_oauth_ready") {
                payload["server"]["auth_type"] = json!("oauth_user");
                payload["server"]["credential_status"] = json!("ready");
                payload["server"]["auth_header"] =
                    json!({"name": "Authorization", "value": "Bearer oauth_valid"});
            } else if auth.contains("lg_oauth_revoked") {
                payload["server"]["auth_type"] = json!("oauth_user");
                payload["server"]["credential_status"] = json!("ready");
                payload["server"]["auth_header"] =
                    json!({"name": "Authorization", "value": "Bearer oauth_revoked"});
            } else if auth.contains("lg_oauth_m2m_missing") {
                payload["server"]["auth_type"] = json!("oauth_client_credentials");
                payload["server"]["credential_status"] = json!("missing_shared_credential");
            } else {
                payload["server"]["auth_type"] = json!("oauth_user");
                payload["server"]["credential_status"] = json!("missing_user_credential");
            }
            Response::builder()
                .status(StatusCode::OK)
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(payload.to_string()))
                .unwrap()
        }
    })
    .await
}

async fn start_oauth_upstream_server(seen_auth: Arc<Mutex<Vec<String>>>) -> FakeServer {
    FakeServer::start(move |req| {
        let seen = Arc::clone(&seen_auth);
        async move {
            let auth = req
                .headers()
                .get(header::AUTHORIZATION)
                .and_then(|v| v.to_str().ok())
                .unwrap_or("")
                .to_owned();
            seen.lock().unwrap().push(auth.clone());
            if auth == "Bearer oauth_revoked" {
                return Response::builder()
                    .status(StatusCode::UNAUTHORIZED)
                    .header(
                        header::WWW_AUTHENTICATE,
                        r#"Bearer resource_metadata="https://upstream.example/.well-known/oauth-protected-resource""#,
                    )
                    .body(Body::empty())
                    .unwrap();
            }
            Response::builder()
                .status(StatusCode::OK)
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(
                    json!({"jsonrpc": "2.0", "id": 1, "result": {"tools": []}}).to_string(),
                ))
                .unwrap()
        }
    })
    .await
}

#[tokio::test]
async fn handles_oauth_user_auth_type_and_http_200_reauth_hints() {
    let seen_auth = Arc::new(Mutex::new(Vec::<String>::new()));
    let upstream = start_oauth_upstream_server(Arc::clone(&seen_auth)).await;

    let setup_url =
        "https://cloud.langfuse.com/organization/org-1/ai-gateway/mcp/srv-oauth?tab=connect";
    let web = start_oauth_resolve_web_server(upstream.url.clone(), setup_url).await;
    let gateway = TestGateway::start(&web.url).await;
    let client = reqwest::Client::new();
    let endpoint = format!("{}/mcp/docs", gateway.url);
    let call = |key: &str, body: Value| {
        post_json(&client, &endpoint, &body)
            .header(header::AUTHORIZATION, format!("Bearer {key}"))
            .header("mcp-protocol-version", "2026-07-28")
            .send()
    };

    let ok_res = call(
        "lg_oauth_ready",
        json!({"jsonrpc": "2.0", "id": 1, "method": "tools/list"}),
    )
    .await
    .unwrap();
    assert_eq!(ok_res.status(), StatusCode::OK);
    assert_eq!(
        seen_auth.lock().unwrap().as_slice(),
        &["Bearer oauth_valid"]
    );

    let missing_res = call(
        "lg_oauth_missing",
        json!({"jsonrpc": "2.0", "id": 2, "method": "tools/list"}),
    )
    .await
    .unwrap();
    assert_eq!(missing_res.status(), StatusCode::OK);
    assert!(
        missing_res
            .headers()
            .get(header::WWW_AUTHENTICATE)
            .is_none()
    );
    let missing_json = read_json(missing_res).await;
    assert_eq!(missing_json["error"]["code"], -32603);
    assert_eq!(
        missing_json["error"]["data"]["code"],
        "mcp_upstream_credential_required"
    );
    assert_eq!(missing_json["error"]["data"]["authScope"], "user");
    assert!(
        missing_json["error"]["message"]
            .as_str()
            .unwrap()
            .contains("OAuth")
    );

    let rejected_res = call(
        "lg_oauth_revoked",
        json!({
            "jsonrpc": "2.0", "id": 3, "method": "tools/call",
            "params": {"name": "list_issues", "arguments": {}, "_meta": elicitation_url_meta()}
        }),
    )
    .await
    .unwrap();
    assert_eq!(rejected_res.status(), StatusCode::OK);
    assert!(
        rejected_res
            .headers()
            .get(header::WWW_AUTHENTICATE)
            .is_none()
    );
    let rejected_json = read_json(rejected_res).await;
    assert_auth_tool_error(&rejected_json, "mcp_upstream_credential_invalid", setup_url);
    assert!(
        rejected_json["result"]["content"][0]["text"]
            .as_str()
            .unwrap()
            .contains("OAuth")
    );

    let m2m_missing_res = call(
        "lg_oauth_m2m_missing",
        json!({"jsonrpc": "2.0", "id": 4, "method": "tools/list"}),
    )
    .await
    .unwrap();
    assert_eq!(m2m_missing_res.status(), StatusCode::OK);
    let m2m_missing_json = read_json(m2m_missing_res).await;
    assert_eq!(m2m_missing_json["error"]["code"], -32603);
    assert_eq!(m2m_missing_json["error"]["data"]["authScope"], "shared");
    assert!(
        m2m_missing_json["error"]["message"]
            .as_str()
            .unwrap()
            .contains("OAuth client credentials")
    );
}

async fn start_policy_upstream_server(seen_calls: Arc<Mutex<Vec<String>>>) -> FakeServer {
    FakeServer::start(move |req| {
        let seen_calls = Arc::clone(&seen_calls);
        async move {
            let is_sse = req.uri().to_string().contains("sse=1");
            let body_bytes = req.into_body().collect().await.unwrap().to_bytes();
            let body: Value = serde_json::from_slice(&body_bytes).unwrap();
            let method = body["method"].as_str().unwrap_or_default().to_owned();
            let id = body["id"].clone();

            if method == "tools/list" {
                seen_calls.lock().unwrap().push("tools/list".to_owned());
                let tools_payload = json!({
                    "jsonrpc": "2.0",
                    "id": id,
                    "result": {
                        "tools": [
                            { "name": "list_issues", "annotations": { "readOnlyHint": true } },
                            { "name": "create_issue", "annotations": { "readOnlyHint": false } },
                            { "name": "delete_issue", "annotations": { "destructiveHint": true } },
                            { "name": "unannotated_tool" }
                        ]
                    }
                });
                if is_sse {
                    // Include an MCP 2026 SSE priming event (`id: 1\ndata:\n\n`), a pretty-printed
                    // multi-line `data:` event, and keep the stream open (never closing EOF) to verify
                    // the gateway stops reading as soon as the JSON-RPC response arrives.
                    let pretty = serde_json::to_string_pretty(&tools_payload).unwrap();
                    let mut sse = String::from("id: 1\ndata:\n\nevent: message\n");
                    for line in pretty.lines() {
                        sse.push_str("data: ");
                        sse.push_str(line);
                        sse.push('\n');
                    }
                    sse.push('\n');
                    let stream = futures_util::stream::once(async move {
                        Ok::<_, std::convert::Infallible>(Bytes::from(sse))
                    })
                    .chain(futures_util::stream::pending());
                    return Response::builder()
                        .status(StatusCode::OK)
                        .header(header::CONTENT_TYPE, "text/event-stream")
                        .body(Body::from_stream(stream))
                        .unwrap();
                }
                return Response::builder()
                    .status(StatusCode::OK)
                    .header(header::CONTENT_TYPE, "application/json")
                    .body(Body::from(tools_payload.to_string()))
                    .unwrap();
            }

            let tool_name = body["params"]["name"]
                .as_str()
                .unwrap_or_default()
                .to_owned();
            seen_calls
                .lock()
                .unwrap()
                .push(format!("tools/call:{tool_name}"));
            let ok = json!({
                "jsonrpc": "2.0",
                "id": id,
                "result": { "content": [{ "type": "text", "text": tool_name }] }
            });
            Response::builder()
                .status(StatusCode::OK)
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(ok.to_string()))
                .unwrap()
        }
    })
    .await
}

async fn start_policy_control_plane(upstream_base_url: &str) -> FakeServer {
    let upstream_json_url = format!("{upstream_base_url}/mcp");
    let upstream_sse_url = format!("{upstream_base_url}/mcp?sse=1");
    FakeServer::start(move |req| {
        let upstream_json_url = upstream_json_url.clone();
        let upstream_sse_url = upstream_sse_url.clone();
        async move {
            let auth = req
                .headers()
                .get(header::AUTHORIZATION)
                .and_then(|value| value.to_str().ok())
                .unwrap_or_default();
            if auth.contains("lg_denied_server") {
                return Response::builder()
                    .status(StatusCode::FORBIDDEN)
                    .header("langfuse-gateway-error-code", "mcp_server_not_allowed")
                    .body(Body::from("denied"))
                    .unwrap();
            }
            let mut payload = mcp_resolve_payload(
                if auth.contains("lg_sse") {
                    &upstream_sse_url
                } else {
                    &upstream_json_url
                },
                &[],
                "none",
            );
            payload["server"]["id"] = json!("srv_policy");
            payload["server"]["name"] = json!("github");
            payload["tool_policies"] = if auth.contains("lg_union") {
                json!([
                    { "includes": ["github:list_*"], "excludes": [] },
                    { "includes": ["github:create_issue"], "excludes": [] }
                ])
            } else {
                json!([
                    { "includes": ["github:*"], "excludes": ["*:delete_*", "github:create_*"] }
                ])
            };
            Response::builder()
                .status(StatusCode::OK)
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(payload.to_string()))
                .unwrap()
        }
    })
    .await
}

#[tokio::test]
async fn enforces_mcp_tool_access_policies_on_tools_list_and_tools_call() {
    let seen_calls = Arc::new(Mutex::new(Vec::<String>::new()));
    let upstream = start_policy_upstream_server(Arc::clone(&seen_calls)).await;
    let control_plane = start_policy_control_plane(&upstream.url).await;

    let gateway = TestGateway::start(&control_plane.url).await;
    let client = reqwest::Client::new();
    let endpoint = format!("{}/mcp/github", gateway.url);
    let call = |key: &str, body: Value| {
        post_json(&client, &endpoint, &body)
            .header(header::AUTHORIZATION, format!("Bearer {key}"))
            .header("mcp-protocol-version", "2026-07-28")
            .send()
    };

    // 1. Server denied by /resolve returns 403 mcp_server_not_allowed.
    let denied_server = call(
        "lg_denied_server",
        json!({"jsonrpc": "2.0", "id": 1, "method": "tools/list"}),
    )
    .await
    .unwrap();
    assert_eq!(denied_server.status(), StatusCode::FORBIDDEN);
    assert_eq!(
        read_json(denied_server).await["error"]["code"],
        "mcp_server_not_allowed"
    );

    // 2. JSON tools/list filters out excluded tools.
    let list_res = call(
        "lg_filtered",
        json!({"jsonrpc": "2.0", "id": 2, "method": "tools/list"}),
    )
    .await
    .unwrap();
    assert_eq!(list_res.status(), StatusCode::OK);
    let visible_tools: Vec<String> = read_json(list_res).await["result"]["tools"]
        .as_array()
        .unwrap()
        .iter()
        .map(|tool| tool["name"].as_str().unwrap().to_owned())
        .collect();
    assert_eq!(visible_tools, vec!["list_issues", "unannotated_tool"]);

    // 3. SSE tools/list (including priming event) is decoded, filtered, and returned as JSON.
    let sse_list = call(
        "lg_sse",
        json!({"jsonrpc": "2.0", "id": 3, "method": "tools/list"}),
    )
    .await
    .unwrap();
    assert_eq!(sse_list.status(), StatusCode::OK);
    assert_eq!(
        sse_list.headers().get(header::CONTENT_TYPE).unwrap(),
        "application/json"
    );
    let sse_tools: Vec<String> = read_json(sse_list).await["result"]["tools"]
        .as_array()
        .unwrap()
        .iter()
        .map(|tool| tool["name"].as_str().unwrap().to_owned())
        .collect();
    assert_eq!(sse_tools, vec!["list_issues", "unannotated_tool"]);

    let call_tool = |key: &str, id: i64, name: &str| {
        call(
            key,
            json!({
                "jsonrpc": "2.0", "id": id, "method": "tools/call",
                "params": {"name": name, "arguments": {}}
            }),
        )
    };

    // 4. Pattern-excluded tool is blocked without calling upstream.
    seen_calls.lock().unwrap().clear();
    let blocked_delete = call_tool("lg_filtered", 4, "delete_issue").await.unwrap();
    assert_eq!(blocked_delete.status(), StatusCode::OK);
    let blocked_delete_json = read_json(blocked_delete).await;
    assert_eq!(blocked_delete_json["error"]["code"], -32602);
    assert_eq!(
        blocked_delete_json["error"]["data"]["code"],
        "mcp_tool_not_allowed"
    );
    assert!(seen_calls.lock().unwrap().is_empty());

    // 5. Allowed tool passes through; union of policies combines allowed tools.
    let allowed_call = call_tool("lg_filtered", 5, "list_issues").await.unwrap();
    assert_eq!(allowed_call.status(), StatusCode::OK);
    assert!(read_json(allowed_call).await["result"].is_object());

    let union_write = call_tool("lg_union", 6, "create_issue").await.unwrap();
    assert_eq!(union_write.status(), StatusCode::OK);
    assert!(read_json(union_write).await["result"].is_object());

    let union_blocked = call_tool("lg_union", 7, "unannotated_tool").await.unwrap();
    assert_eq!(union_blocked.status(), StatusCode::OK);
    assert_eq!(read_json(union_blocked).await["error"]["code"], -32602);
}

#[expect(
    clippy::too_many_lines,
    reason = "end-to-end virtual MCP gateway test covers discover, tools/list, tools/call, policy, and auth"
)]
#[tokio::test]
async fn virtual_mcp_server_discovers_lists_routes_and_enforces_allowlist_and_auth() {
    let seen_linear = Arc::new(Mutex::new(Vec::<(String, String, Option<String>)>::new()));
    let seen_linear_clone = Arc::clone(&seen_linear);
    let linear_upstream = FakeServer::start(move |request| {
        let seen = Arc::clone(&seen_linear_clone);
        async move {
            let auth = request
                .headers()
                .get(header::AUTHORIZATION)
                .and_then(|v| v.to_str().ok())
                .map(str::to_owned);
            let mcp_name = request
                .headers()
                .get("mcp-name")
                .and_then(|v| v.to_str().ok())
                .map(str::to_owned);
            let raw = String::from_utf8(
                request
                    .into_body()
                    .collect()
                    .await
                    .unwrap()
                    .to_bytes()
                    .to_vec(),
            )
            .unwrap();
            let body: Value = serde_json::from_str(&raw).unwrap();
            let method = body["method"].as_str().unwrap_or_default().to_owned();
            seen.lock()
                .unwrap()
                .push((method.clone(), raw.clone(), mcp_name));
            let result = match method.as_str() {
                "tools/list" => json!({
                    "tools": [
                        {"name": "list_issues", "description": "List Linear issues"},
                        {"name": "delete_issue", "description": "Delete a Linear issue"},
                    ]
                }),
                "tools/call" => {
                    assert_eq!(auth.as_deref(), Some("Bearer lin-secret"));
                    assert_eq!(body["params"]["name"], "list_issues");
                    // Big integer preserved verbatim without precision loss.
                    assert!(raw.contains("20000000000000000000001"));
                    json!({
                        "content": [{"type": "text", "text": "linear-ok"}]
                    })
                }
                _ => json!({}),
            };
            Response::builder()
                .status(StatusCode::OK)
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(
                    json!({"jsonrpc": "2.0", "id": body["id"], "result": result}).to_string(),
                ))
                .unwrap()
        }
    })
    .await;

    let sentry_upstream = FakeServer::start(move |request| async move {
        let body: Value =
            serde_json::from_slice(&request.into_body().collect().await.unwrap().to_bytes())
                .unwrap();
        let method = body["method"].as_str().unwrap_or_default();
        let result = match method {
            "tools/list" => json!({
                "tools": [
                    {"name": "search_issues", "description": "Search Sentry issues"},
                    {"name": "resolve_issue", "description": "Resolve Sentry issue"},
                ]
            }),
            "tools/call" => json!({
                "content": [{"type": "text", "text": "sentry-ok"}]
            }),
            _ => json!({}),
        };
        Response::builder()
            .status(StatusCode::OK)
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(
                json!({"jsonrpc": "2.0", "id": body["id"], "result": result}).to_string(),
            ))
            .unwrap()
    })
    .await;

    let linear_url = format!("{}/mcp", linear_upstream.url);
    let sentry_url = format!("{}/mcp", sentry_upstream.url);
    let web = FakeServer::start(move |request| {
        let linear_url = linear_url.clone();
        let sentry_url = sentry_url.clone();
        async move {
            let path = request.uri().path().to_owned();
            if path != "/api/internal/ai-gateway/v1/mcp/resolve" {
                return Response::builder()
                    .status(StatusCode::OK)
                    .header(header::CONTENT_TYPE, "application/json")
                    .body(Body::from("{}"))
                    .unwrap();
            }
            let key = request
                .headers()
                .get(header::AUTHORIZATION)
                .and_then(|v| v.to_str().ok())
                .and_then(|v| v.strip_prefix("Bearer "))
                .unwrap_or_default()
                .to_owned();
            let linear_ready = key != "lg_needs_auth";
            let payload = json!({
                "version": 1,
                "server": {
                    "type": "virtual",
                    "id": "mcp-vs-1",
                    "name": "support-tools",
                    "instructions": "Use these read-only tools to triage tickets.",
                    "sources": [
                        {
                            "id": "mcp-lin",
                            "name": "linear",
                            "url": linear_url,
                            "auth_type": "oauth_user",
                            "credential_status": if linear_ready { "ready" } else { "missing_user_credential" },
                            "auth_header": if linear_ready {
                                json!({"name": "Authorization", "value": "Bearer lin-secret"})
                            } else {
                                Value::Null
                            },
                            "setup_url": "https://app.example.com/organization/org-1/ai-gateway/mcp/mcp-vs-1?tab=connect",
                            "disabled_capabilities": [],
                            "tools": ["list_issues"],
                        },
                        {
                            "id": "mcp-sen",
                            "name": "sentry",
                            "url": sentry_url,
                            "auth_type": "none",
                            "credential_status": "ready",
                            "auth_header": Value::Null,
                            "setup_url": Value::Null,
                            "disabled_capabilities": [],
                            "tools": ["search_issues"],
                        },
                    ],
                },
                "tool_policies": [{
                    "includes": ["support-tools:*"],
                    "excludes": if key == "lg_deny_sentry" { json!(["support-tools:sentry__*"]) } else { json!([]) },
                }],
                "attribution": {
                    "organization_id": "org-1",
                    "project_id": "proj-1",
                    "key_id": "key-1",
                    "user_groups": [],
                },
                "ingestion_mode": "none",
                "ingestion": Value::Null,
            });
            Response::builder()
                .status(StatusCode::OK)
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(payload.to_string()))
                .unwrap()
        }
    })
    .await;

    let gateway = TestGateway::start(&web.url).await;
    let client = reqwest::Client::new();
    let endpoint = format!("{}/mcp/support-tools", gateway.url);

    let send = |key: &str, raw_body: String| {
        client
            .post(&endpoint)
            .header(header::AUTHORIZATION, format!("Bearer {key}"))
            .header(header::CONTENT_TYPE, "application/json")
            .header("mcp-protocol-version", "2026-07-28")
            .body(raw_body)
            .send()
    };

    // 1. server/discover returns virtual server info, tools capability, and instructions.
    let discover = send(
        "lg_ready",
        json!({"jsonrpc": "2.0", "id": 1, "method": "server/discover"}).to_string(),
    )
    .await
    .unwrap();
    assert_eq!(discover.status(), StatusCode::OK);
    let discover_json = read_json(discover).await;
    assert_eq!(
        discover_json["result"]["instructions"],
        "Use these read-only tools to triage tickets."
    );
    assert_eq!(
        discover_json["result"]["_meta"]["io.modelcontextprotocol/serverInfo"]["name"],
        "support-tools"
    );
    assert!(discover_json["result"]["capabilities"]["tools"].is_object());
    assert!(
        discover_json["result"]["capabilities"]
            .get("prompts")
            .is_none()
    );

    // 2. tools/list aggregates allowed tools from both upstreams with `<source>__<tool>` names.
    let list = send(
        "lg_ready",
        json!({"jsonrpc": "2.0", "id": 2, "method": "tools/list"}).to_string(),
    )
    .await
    .unwrap();
    assert_eq!(list.status(), StatusCode::OK);
    let tool_names: Vec<String> = read_json(list).await["result"]["tools"]
        .as_array()
        .unwrap()
        .iter()
        .map(|tool| tool["name"].as_str().unwrap().to_owned())
        .collect();
    assert_eq!(
        tool_names,
        vec!["linear__list_issues", "sentry__search_issues"]
    );

    // 3. Access policy filtering hides excluded virtual tools.
    let filtered_list = send(
        "lg_deny_sentry",
        json!({"jsonrpc": "2.0", "id": 3, "method": "tools/list"}).to_string(),
    )
    .await
    .unwrap();
    let filtered_names: Vec<String> = read_json(filtered_list).await["result"]["tools"]
        .as_array()
        .unwrap()
        .iter()
        .map(|tool| tool["name"].as_str().unwrap().to_owned())
        .collect();
    assert_eq!(filtered_names, vec!["linear__list_issues"]);

    // 4. tools/call routes to upstream with rewritten name, unprefixed Mcp-Name, and preserved big int.
    let call_res = send(
        "lg_ready",
        r#"{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"linear__list_issues","arguments":{"amount":20000000000000000000001}}}"#.to_owned(),
    )
    .await
    .unwrap();
    assert_eq!(call_res.status(), StatusCode::OK);
    assert_eq!(
        read_json(call_res).await["result"]["content"][0]["text"],
        "linear-ok"
    );
    assert_eq!(
        seen_linear.lock().unwrap().last().unwrap().2.as_deref(),
        Some("list_issues")
    );

    // 5. Tool not in the virtual server's hand-picked allowlist is rejected without hitting upstream.
    let count_before = seen_linear.lock().unwrap().len();
    let not_picked = send(
        "lg_ready",
        json!({
            "jsonrpc": "2.0",
            "id": 5,
            "method": "tools/call",
            "params": {"name": "linear__delete_issue", "arguments": {}}
        })
        .to_string(),
    )
    .await
    .unwrap();
    assert_eq!(not_picked.status(), StatusCode::OK);
    let not_picked_json = read_json(not_picked).await;
    assert_eq!(not_picked_json["error"]["code"], -32602);
    assert_eq!(
        not_picked_json["error"]["data"]["code"],
        "mcp_tool_not_found"
    );
    assert_eq!(seen_linear.lock().unwrap().len(), count_before);

    // 6. Missing credential on a source surfaces setupUrl pointing to the virtual server's path.
    let missing_auth_call = send(
        "lg_needs_auth",
        json!({
            "jsonrpc": "2.0",
            "id": 6,
            "method": "tools/call",
            "params": {"name": "linear__list_issues", "arguments": {}}
        })
        .to_string(),
    )
    .await
    .unwrap();
    assert_eq!(missing_auth_call.status(), StatusCode::OK);
    let missing_auth_json = read_json(missing_auth_call).await;
    assert_eq!(missing_auth_json["result"]["isError"], true);
    assert_eq!(
        missing_auth_json["result"]["_meta"]["langfuse.gateway.auth"]["setupUrl"],
        "https://app.example.com/organization/org-1/ai-gateway/mcp/mcp-vs-1?tab=connect"
    );

    // 7. server/discover surfaces non-cached auth hint when a source lacks credentials.
    let unauth_discover = send(
        "lg_needs_auth",
        json!({"jsonrpc": "2.0", "id": 7, "method": "server/discover"}).to_string(),
    )
    .await
    .unwrap();
    let unauth_discover_json = read_json(unauth_discover).await;
    assert_eq!(unauth_discover_json["result"]["ttlMs"], 0);
    assert!(
        unauth_discover_json["result"]["instructions"]
            .as_str()
            .unwrap()
            .contains("mcp-vs-1?tab=connect")
    );

    // 8. Prompts & resources return empty lists / method not found on virtual servers.
    let prompts_list = send(
        "lg_ready",
        json!({"jsonrpc": "2.0", "id": 8, "method": "prompts/list"}).to_string(),
    )
    .await
    .unwrap();
    assert_eq!(
        read_json(prompts_list).await["result"]["prompts"],
        json!([])
    );

    let prompts_get = send(
        "lg_ready",
        json!({"jsonrpc": "2.0", "id": 9, "method": "prompts/get", "params": {"name": "hi"}})
            .to_string(),
    )
    .await
    .unwrap();
    assert_eq!(read_json(prompts_get).await["error"]["code"], -32601);
}
