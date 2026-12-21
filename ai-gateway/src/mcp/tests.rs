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
    config::{GatewayConfig, SpendCountersConfig},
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
        Self::start_with_redis(control_plane_url, None).await
    }

    async fn start_with_redis(control_plane_url: &str, redis: Option<SpendCountersConfig>) -> Self {
        let mut config = GatewayConfig::from_values(None, None, None, None, None).expect("config");
        config.spend_counters = redis;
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
async fn rejects_unsupported_methods_and_invalid_delete_headers_before_resolution() {
    let web = FakeServer::start(|_| async { Response::new(Body::empty()) }).await;
    let gateway = TestGateway::start(&web.url).await;
    let client = reqwest::Client::new();
    let endpoint = format!("{}/mcp/docs", gateway.url);

    for req in [client.get(&endpoint), client.put(&endpoint)] {
        let res = req
            .header(header::AUTHORIZATION, "Bearer lg_test_key")
            .send()
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::METHOD_NOT_ALLOWED);
        assert_eq!(res.headers().get(header::ALLOW).unwrap(), "POST, DELETE");
    }

    let modern_delete = client
        .delete(&endpoint)
        .header(header::AUTHORIZATION, "Bearer lg_test_key")
        .header("mcp-protocol-version", "2026-07-28")
        .header("mcp-session-id", "sess-1")
        .send()
        .await
        .unwrap();
    assert_eq!(modern_delete.status(), StatusCode::METHOD_NOT_ALLOWED);
    assert_eq!(modern_delete.headers().get(header::ALLOW).unwrap(), "POST");

    let missing_sid = client
        .delete(&endpoint)
        .header(header::AUTHORIZATION, "Bearer lg_test_key")
        .header("mcp-protocol-version", "2025-11-25")
        .send()
        .await
        .unwrap();
    assert_eq!(missing_sid.status(), StatusCode::BAD_REQUEST);
    assert_eq!(read_json(missing_sid).await["error"]["code"], -32600);

    let invalid_sid = client
        .delete(&endpoint)
        .header(header::AUTHORIZATION, "Bearer lg_test_key")
        .header("mcp-session-id", "bad session")
        .send()
        .await
        .unwrap();
    assert_eq!(invalid_sid.status(), StatusCode::BAD_REQUEST);
    assert_eq!(read_json(invalid_sid).await["error"]["code"], -32600);

    let bad_ver = client
        .delete(&endpoint)
        .header(header::AUTHORIZATION, "Bearer lg_test_key")
        .header("mcp-protocol-version", "2025-06-18")
        .header("mcp-session-id", "sess-1")
        .send()
        .await
        .unwrap();
    assert_eq!(bad_ver.status(), StatusCode::BAD_REQUEST);
    assert_eq!(read_json(bad_ver).await["error"]["code"], -32022);

    assert_eq!(web.calls(), 0);
}

#[tokio::test]
async fn rejects_unsupported_versions_and_era_mismatches_before_resolution() {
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
    .header("mcp-protocol-version", "1900-01-01")
    .send()
    .await
    .unwrap();
    assert_eq!(res.status(), StatusCode::BAD_REQUEST);
    let body = read_json(res).await;
    assert_eq!(body["error"]["code"], -32022);
    assert_eq!(
        body["error"]["data"]["supported"],
        json!(["2026-07-28", "2025-11-25"])
    );
    assert_eq!(body["error"]["data"]["requested"], "1900-01-01");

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
    assert_eq!(read_json(res).await["error"]["code"], -32020);

    let res = post_json(
        &client,
        &endpoint,
        &json!({
            "jsonrpc": "2.0",
            "id": 4,
            "method": "tools/list",
            "params": {"_meta": {"io.modelcontextprotocol/protocolVersion": "2026-07-28"}}
        }),
    )
    .header(header::AUTHORIZATION, "Bearer lg_test_key")
    .header("mcp-protocol-version", "2025-11-25")
    .send()
    .await
    .unwrap();
    assert_eq!(res.status(), StatusCode::BAD_REQUEST);
    assert_eq!(read_json(res).await["error"]["code"], -32020);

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
    assert_eq!(read_json(res).await["error"]["code"], -32600);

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
    assert_eq!(read_json(res).await["error"]["code"], -32020);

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
    assert_eq!(
        prompts_list["result"],
        json!({
            "resultType": "complete",
            "ttlMs": 0,
            "cacheScope": "private",
            "prompts": [],
        })
    );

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
    let r = &disc["result"];
    assert_eq!(r["supportedVersions"], json!(["2026-07-28", "2025-11-25"]));
    assert_eq!(r["ttlMs"], 0);
    assert_eq!(r["cacheScope"], "private");
    assert!(r["instructions"].as_str().unwrap().contains(setup_url));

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

fn json_resp(status: StatusCode, sid: Option<&str>, body: impl Into<Body>) -> Response<Body> {
    let mut builder = Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, "application/json");
    if let Some(sid) = sid {
        builder = builder.header("mcp-session-id", sid);
    }
    builder.body(body.into()).unwrap()
}

fn sse_resp(sid: Option<&str>, body: impl Into<Body>) -> Response<Body> {
    let mut builder = Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, "text/event-stream");
    if let Some(sid) = sid {
        builder = builder.header("mcp-session-id", sid);
    }
    builder.body(body.into()).unwrap()
}

fn header_str(headers: &axum::http::HeaderMap, name: &str) -> Option<String> {
    headers
        .get(name)
        .and_then(|v| v.to_str().ok())
        .map(str::to_owned)
}

struct McpTestClient {
    http: reqwest::Client,
    endpoint: String,
}

impl McpTestClient {
    fn new(gateway_url: &str) -> Self {
        Self {
            http: reqwest::Client::new(),
            endpoint: format!("{gateway_url}/mcp/docs"),
        }
    }

    async fn post(
        &self,
        key: &str,
        proto: Option<&str>,
        sid: Option<&str>,
        body: &Value,
    ) -> reqwest::Response {
        let mut req = post_json(&self.http, &self.endpoint, body)
            .header(header::AUTHORIZATION, format!("Bearer {key}"));
        if let Some(proto) = proto {
            req = req.header("mcp-protocol-version", proto);
        }
        if let Some(sid) = sid {
            req = req.header("mcp-session-id", sid);
        }
        req.send().await.unwrap()
    }

    async fn init(&self, key: &str, id: Value, ver: &str, sid: Option<&str>) -> reqwest::Response {
        self.post(
            key,
            None,
            sid,
            &json!({"jsonrpc": "2.0", "id": id, "method": "initialize", "params": {"protocolVersion": ver}}),
        )
        .await
    }

    async fn del(&self, key: &str, sid: &str, extra_hop: Option<&str>) -> reqwest::Response {
        let mut req = self
            .http
            .delete(&self.endpoint)
            .header(header::AUTHORIZATION, format!("Bearer {key}"))
            .header("mcp-protocol-version", "2025-11-25")
            .header("mcp-session-id", sid);
        if let Some(hop) = extra_hop {
            req = req.header("langfuse-gateway-hop", hop);
        }
        req.send().await.unwrap()
    }
}

#[derive(Debug, PartialEq, Eq)]
struct SeenDualEraRequest {
    http_method: String,
    proto_header: Option<String>,
    session_id: Option<String>,
    has_mcp_method: bool,
    has_mcp_name: bool,
}

type CapturedDualEraRequests = Arc<Mutex<Vec<SeenDualEraRequest>>>;

async fn start_dual_era_upstream(seen_requests: CapturedDualEraRequests) -> FakeServer {
    FakeServer::start(move |req| {
        let seen_requests = Arc::clone(&seen_requests);
        async move {
            let headers = req.headers();
            assert!(headers.get(header::AUTHORIZATION).is_none());
            seen_requests.lock().unwrap().push(SeenDualEraRequest {
                http_method: req.method().as_str().to_owned(),
                proto_header: header_str(headers, "mcp-protocol-version"),
                session_id: header_str(headers, "mcp-session-id"),
                has_mcp_method: headers.contains_key("mcp-method"),
                has_mcp_name: headers.contains_key("mcp-name"),
            });
            if req.method() == axum::http::Method::DELETE {
                return Response::builder()
                    .status(StatusCode::NO_CONTENT)
                    .body(Body::empty())
                    .unwrap();
            }
            let bytes = req.into_body().collect().await.unwrap().to_bytes();
            let parsed: Value = serde_json::from_slice(&bytes).unwrap();
            if parsed.get("id").is_none() {
                return Response::builder()
                    .status(StatusCode::ACCEPTED)
                    .body(Body::empty())
                    .unwrap();
            }
            let method = parsed["method"].as_str().unwrap();
            if method == "tools/call" && parsed["params"]["name"] == "sse_tool" {
                return sse_resp(
                    Some("sess-2025-1"),
                    "event: message\ndata: {\"jsonrpc\":\"2.0\",\"id\":6,\"result\":{\"content\":[{\"type\":\"text\",\"text\":\"SSE 2025 result\"}]}}\n\n",
                );
            }
            let (sid, body) = match method {
                "initialize" => (
                    "sess-2025-1",
                    json!({
                        "jsonrpc": "2.0", "id": parsed["id"],
                        "result": {
                            "protocolVersion": "2025-11-25",
                            "capabilities": {"tools": {"listChanged": true}, "prompts": {"listChanged": true}, "resources": {"subscribe": true}},
                            "serverInfo": {"name": "legacy-upstream", "version": "1.0.0"}
                        }
                    }),
                ),
                "tools/call" => (
                    "sess-2025-1",
                    json!({"jsonrpc": "2.0", "id": parsed["id"], "result": {"content": [{"type": "text", "text": "Legacy 2025 result"}], "isError": false}}),
                ),
                _ => (
                    "should-not-echo-in-modern",
                    json!({"jsonrpc": "2.0", "id": parsed["id"], "result": {"tools": []}}),
                ),
            };
            json_resp(StatusCode::OK, Some(sid), body.to_string())
        }
    })
    .await
}

async fn start_dual_era_web_server(
    upstream_url: String,
    setup_url: &'static str,
    spans: Arc<Mutex<Vec<Value>>>,
) -> FakeServer {
    FakeServer::start(move |req| {
        let upstream_url = upstream_url.clone();
        let spans = Arc::clone(&spans);
        async move {
            match req.uri().path() {
                "/api/internal/ai-gateway/v1/mcp/resolve" => {
                    let auth = header_str(req.headers(), "authorization").unwrap_or_default();
                    let target_url = if auth.contains("lg_ssrf") {
                        "http://169.254.169.254/latest/meta-data".to_owned()
                    } else {
                        upstream_url.clone()
                    };
                    let mut payload = if auth.contains("lg_missing") {
                        mcp_auth_resolve_payload(
                            &target_url,
                            "api_key_user",
                            "missing_user_credential",
                            None,
                            Some(setup_url),
                        )
                    } else {
                        mcp_resolve_payload(&target_url, &["prompts", "resources"], "full")
                    };
                    if auth.contains("lg_user_b") {
                        payload["attribution"]["user_id"] = json!("user-b");
                        payload["attribution"]["key_id"] = json!("key-b");
                    } else if auth.contains("lg_user_a")
                        || auth.contains("lg_ssrf")
                        || auth.contains("lg_auth_reject")
                    {
                        payload["attribution"]["user_id"] = json!("user-a");
                        payload["attribution"]["key_id"] = json!("key-a");
                    }
                    if auth.contains("lg_auth_reject") {
                        payload["server"]["auth_type"] = json!("api_key_shared");
                        payload["server"]["credential_status"] = json!("ready");
                        payload["server"]["auth_header"] =
                            json!({"name": "X-API-Key", "value": "revoked-key"});
                    }
                    json_resp(StatusCode::OK, None, payload.to_string())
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
    .await
}

async fn assert_2025_missing_credential_hints(mcp: &McpTestClient, setup_url: &str) {
    let missing_init = mcp.init("lg_missing", json!(4), "2025-11-25", None).await;
    assert_eq!(missing_init.status(), StatusCode::OK);
    let pending_sid = header_str(missing_init.headers(), "mcp-session-id").unwrap();
    assert_eq!(pending_sid, "lf1-pending-auth");
    assert!(
        missing_init
            .headers()
            .get(header::WWW_AUTHENTICATE)
            .is_none()
    );
    let missing_init_body = read_json(missing_init).await;
    assert_eq!(missing_init_body["result"]["protocolVersion"], "2025-11-25");
    assert!(
        missing_init_body["result"]["instructions"]
            .as_str()
            .unwrap()
            .contains(setup_url)
    );

    // Once credentials become Ready (lg_test_key), placeholder session allows notifications/initialized
    // (202) and answers real calls with 404 to trigger spec-compliant client re-initialization.
    assert_eq!(
        mcp.post(
            "lg_test_key",
            Some("2025-11-25"),
            Some(&pending_sid),
            &json!({"jsonrpc": "2.0", "method": "notifications/initialized"}),
        )
        .await
        .status(),
        StatusCode::ACCEPTED
    );
    assert_eq!(
        mcp.post(
            "lg_test_key",
            Some("2025-11-25"),
            Some(&pending_sid),
            &json!({"jsonrpc": "2.0", "id": 41, "method": "tools/list"}),
        )
        .await
        .status(),
        StatusCode::NOT_FOUND
    );

    let missing_call = read_json(
        mcp.post(
            "lg_missing",
            Some("2025-11-25"),
            None,
            &json!({"jsonrpc": "2.0", "id": 5, "method": "tools/call", "params": {"name": "get_weather", "arguments": {}}}),
        )
        .await,
    )
    .await;
    assert_eq!(missing_call["result"]["isError"], true);
    assert!(missing_call["result"].get("resultType").is_none());

    let missing_del = mcp.del("lg_missing", "sess-2025-1", None).await;
    assert_eq!(missing_del.status(), StatusCode::OK);
    assert!(
        missing_del
            .headers()
            .get(header::WWW_AUTHENTICATE)
            .is_none()
    );
    assert_eq!(
        read_json(missing_del).await["error"]["data"]["code"],
        "mcp_upstream_credential_required"
    );
}

async fn assert_2025_init_and_raw_sid_rejected(mcp: &McpTestClient) -> String {
    let init_res = mcp
        .init(
            "lg_test_key",
            json!(1),
            "2025-11-25",
            Some("attacker-fixated-sid"),
        )
        .await;
    assert_eq!(init_res.status(), StatusCode::OK);
    let wrapped_sid = header_str(init_res.headers(), "mcp-session-id").unwrap();
    assert!(wrapped_sid.starts_with("lf1.") && wrapped_sid.ends_with(".sess-2025-1"));
    assert!(init_res.headers().get("mcp-protocol-version").is_none());
    let caps = read_json(init_res).await["result"]["capabilities"].clone();
    assert!(
        caps.get("tools").is_some()
            && caps.get("prompts").is_none()
            && caps.get("resources").is_none()
    );
    assert_eq!(
        mcp.post(
            "lg_test_key",
            Some("2025-11-25"),
            Some("sess-2025-1"),
            &json!({"jsonrpc": "2.0", "id": 8, "method": "tools/list"})
        )
        .await
        .status(),
        StatusCode::NOT_FOUND
    );
    wrapped_sid
}

fn assert_seen_dual_era_requests(seen_requests: &Mutex<Vec<SeenDualEraRequest>>) {
    let seen = seen_requests.lock().unwrap();
    let summary: Vec<_> = seen
        .iter()
        .map(|r| {
            (
                r.http_method.as_str(),
                r.proto_header.as_deref(),
                r.session_id.as_deref(),
                r.has_mcp_method,
                r.has_mcp_name,
            )
        })
        .collect();
    assert_eq!(
        summary,
        vec![
            ("POST", None, None, false, false),
            (
                "POST",
                Some("2025-11-25"),
                Some("sess-2025-1"),
                false,
                false,
            ),
            (
                "POST",
                Some("2025-11-25"),
                Some("sess-2025-1"),
                false,
                false,
            ),
            (
                "POST",
                Some("2025-11-25"),
                Some("sess-2025-1"),
                false,
                false,
            ),
            ("POST", Some("2026-07-28"), None, true, false),
            (
                "DELETE",
                Some("2025-11-25"),
                Some("sess-2025-1"),
                false,
                false,
            ),
        ]
    );
}

#[tokio::test]
async fn proxies_2025_11_25_handshake_sessions_delete_capabilities_and_telemetry() {
    let seen_requests: CapturedDualEraRequests = Arc::new(Mutex::new(Vec::new()));
    let uploaded_spans: Arc<Mutex<Vec<Value>>> = Arc::new(Mutex::new(Vec::new()));
    let upstream = start_dual_era_upstream(Arc::clone(&seen_requests)).await;
    let setup_url =
        "https://cloud.langfuse.com/organization/org-1/ai-gateway/mcp/srv-1?tab=connect";
    let web =
        start_dual_era_web_server(upstream.url.clone(), setup_url, Arc::clone(&uploaded_spans))
            .await;
    let mut gateway = TestGateway::start(&web.url).await;
    let mcp = McpTestClient::new(&gateway.url);
    let wrapped_sid = assert_2025_init_and_raw_sid_rejected(&mcp).await;

    assert_eq!(
        mcp.post(
            "lg_test_key",
            Some("2025-11-25"),
            Some(&wrapped_sid),
            &json!({"jsonrpc": "2.0", "method": "notifications/initialized"})
        )
        .await
        .status(),
        StatusCode::ACCEPTED
    );
    let prompts = read_json(
        mcp.post(
            "lg_test_key",
            Some("2025-11-25"),
            Some(&wrapped_sid),
            &json!({"jsonrpc": "2.0", "id": 2, "method": "prompts/list"}),
        )
        .await,
    )
    .await;
    assert_eq!(prompts["result"]["prompts"], json!([]));

    let tool_res = mcp
        .post("lg_test_key", Some("2025-11-25"), Some(&wrapped_sid), &json!({"jsonrpc": "2.0", "id": 3, "method": "tools/call", "params": {"name": "get_weather", "arguments": {"city": "Berlin"}}}))
        .await;
    assert_eq!(
        header_str(tool_res.headers(), "mcp-session-id").as_deref(),
        Some(wrapped_sid.as_str())
    );
    assert_eq!(
        read_json(tool_res).await["result"]["content"][0]["text"],
        "Legacy 2025 result"
    );

    let sse_res = mcp
        .post("lg_test_key", Some("2025-11-25"), Some(&wrapped_sid), &json!({"jsonrpc": "2.0", "id": 6, "method": "tools/call", "params": {"name": "sse_tool", "arguments": {}}}))
        .await;
    assert_eq!(
        header_str(sse_res.headers(), "mcp-session-id").as_deref(),
        Some(wrapped_sid.as_str())
    );
    assert!(sse_res.text().await.unwrap().contains("SSE 2025 result"));

    // Modern 2026-07-28 ignores inbound Mcp-Session-Id and does not echo upstream Mcp-Session-Id.
    let modern_res = mcp
        .post(
            "lg_test_key",
            Some("2026-07-28"),
            Some("stale-client-sid"),
            &json!({"jsonrpc": "2.0", "id": 7, "method": "tools/list"}),
        )
        .await;
    assert_eq!(modern_res.status(), StatusCode::OK);
    assert!(modern_res.headers().get("mcp-session-id").is_none());

    assert_eq!(
        mcp.del("lg_test_key", &wrapped_sid, None).await.status(),
        StatusCode::NO_CONTENT
    );
    assert_2025_missing_credential_hints(&mcp, setup_url).await;

    if let Some(telemetry) = gateway.telemetry.take() {
        telemetry
            .shutdown(Instant::now() + Duration::from_secs(2))
            .await;
    }
    assert_seen_dual_era_requests(&seen_requests);
    assert!(uploaded_spans.lock().unwrap().iter().any(|b| {
        b.pointer("/resourceSpans/0/scopeSpans/0/spans")
            .and_then(Value::as_array)
            .is_some_and(|spans| spans.iter().any(|s| s["name"] == "get_weather"))
    }));
}

#[tokio::test]
async fn enforces_delete_security_and_cross_user_hmac_session_isolation() {
    let upstream = FakeServer::start(move |req| async move {
        if header_str(req.headers(), "x-api-key").as_deref() == Some("revoked-key") {
            return Response::builder()
                .status(StatusCode::UNAUTHORIZED)
                .header(header::WWW_AUTHENTICATE, "Bearer realm=\"upstream\"")
                .body(Body::empty())
                .unwrap();
        }
        if *req.method() == axum::http::Method::DELETE {
            return Response::builder()
                .status(StatusCode::FOUND)
                .header(header::LOCATION, "https://evil.example/steal")
                .body(Body::empty())
                .unwrap();
        }
        json_resp(
            StatusCode::OK,
            Some("up-sess-a"),
            json!({"jsonrpc": "2.0", "id": 1, "result": {"protocolVersion": "2025-11-25", "capabilities": {"tools": {}}}}).to_string(),
        )
    })
    .await;

    let web = start_dual_era_web_server(
        upstream.url.clone(),
        "https://cloud.langfuse.com/setup",
        Arc::new(Mutex::new(Vec::new())),
    )
    .await;
    let gateway = TestGateway::start(&web.url).await;
    let mcp = McpTestClient::new(&gateway.url);

    // 1. User A initializes a session; User B cannot hijack or DELETE it (404 before upstream).
    let sid_a = header_str(
        mcp.init("lg_user_a", json!(1), "2025-11-25", None)
            .await
            .headers(),
        "mcp-session-id",
    )
    .unwrap();
    assert_eq!(upstream.calls(), 1);
    assert_eq!(
        mcp.post(
            "lg_user_b",
            Some("2025-11-25"),
            Some(&sid_a),
            &json!({"jsonrpc": "2.0", "id": 2, "method": "tools/list"})
        )
        .await
        .status(),
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        mcp.del("lg_user_b", &sid_a, None).await.status(),
        StatusCode::NOT_FOUND
    );
    assert_eq!(upstream.calls(), 1);

    // 2. DELETE enforces hop loop detection, SSRF, redirect blocking, and upstream 401 translation.
    let hop = crate::resolution::signing::hop_token("test-service-key");
    assert_eq!(
        mcp.del("lg_user_a", &sid_a, Some(&hop)).await.status(),
        StatusCode::BAD_REQUEST
    );
    assert_eq!(
        mcp.del("lg_ssrf", &sid_a, None).await.status(),
        StatusCode::BAD_GATEWAY
    );
    assert_eq!(
        mcp.del("lg_user_a", &sid_a, None).await.status(),
        StatusCode::BAD_GATEWAY
    );

    let unauth_del = mcp.del("lg_auth_reject", &sid_a, None).await;
    assert_eq!(unauth_del.status(), StatusCode::OK);
    assert!(unauth_del.headers().get(header::WWW_AUTHENTICATE).is_none());
    assert_eq!(
        read_json(unauth_del).await["error"]["data"]["code"],
        "mcp_upstream_credential_invalid"
    );

    // Upstream 401 on initialize must NOT emit a placeholder session ID (avoids 404 re-init loops).
    let unauth_init = mcp
        .init("lg_auth_reject", json!(3), "2025-11-25", None)
        .await;
    assert_eq!(unauth_init.status(), StatusCode::OK);
    assert!(unauth_init.headers().get("mcp-session-id").is_none());
}

async fn start_hardening_upstream(seen_client_sids: Arc<Mutex<Vec<Option<String>>>>) -> FakeServer {
    FakeServer::start(move |req| {
        let seen_sids = Arc::clone(&seen_client_sids);
        async move {
            let sid = header_str(req.headers(), "mcp-session-id");
            let body: Value = serde_json::from_slice(&req.into_body().collect().await.unwrap().to_bytes()).unwrap();
            if body.get("method").is_none() {
                seen_sids.lock().unwrap().push(sid.clone());
                return Response::builder()
                    .status(StatusCode::ACCEPTED)
                    .header("mcp-session-id", sid.unwrap_or_default())
                    .body(Body::empty())
                    .unwrap();
            }
            let id = body["id"].as_str().unwrap_or("");
            match id {
                "sse-ok" => sse_resp(
                    Some("sess-sse-1"),
                    format!(": keepalive\n\nevent: message\ndata: {}\n\n", json!({"jsonrpc": "2.0", "id": id, "result": {"protocolVersion": "2025-11-25", "capabilities": {"tools": {}, "prompts": {}}}})),
                ),
                "downgrade" => json_resp(
                    StatusCode::OK,
                    Some("sess-unusable"),
                    json!({"jsonrpc": "2.0", "id": id, "result": {"protocolVersion": "2025-06-18", "capabilities": {"tools": {}}}}).to_string(),
                ),
                "downgrade-sse" => sse_resp(
                    Some("sess-unusable-sse"),
                    format!("data: {}\n\n", json!({"jsonrpc": "2.0", "id": id, "result": {"protocolVersion": "2025-06-18", "capabilities": {"tools": {}, "prompts": {}}}})),
                ),
                "non-2xx" => json_resp(StatusCode::INTERNAL_SERVER_ERROR, Some("sess-err"), r#"{"error":"boom"}"#),
                "empty-200" => json_resp(StatusCode::OK, Some("sess-empty"), Body::empty()),
                "array-200" => json_resp(
                    StatusCode::OK,
                    Some("sess-array"),
                    json!([{"jsonrpc": "2.0", "id": id, "result": {"protocolVersion": "2025-11-25", "capabilities": {"prompts": {}}}}]).to_string(),
                ),
                "dup-sid" => Response::builder()
                    .status(StatusCode::OK)
                    .header(header::CONTENT_TYPE, "application/json")
                    .header("mcp-session-id", "sid-1")
                    .header("mcp-session-id", "sid-2")
                    .body(Body::from(json!({"jsonrpc": "2.0", "id": id, "result": {"protocolVersion": "2025-11-25", "capabilities": {"tools": {}}}}).to_string()))
                    .unwrap(),
                "priming-sse" => sse_resp(
                    Some("sess-primed"),
                    format!("id: 1\ndata:\n\ndata: {{}}\n\nevent: message\ndata: {}\n\n", json!({"jsonrpc": "2.0", "id": id, "result": {"protocolVersion": "2025-11-25", "capabilities": {"tools": {}, "prompts": {}}}})),
                ),
                "oversized-sse" => sse_resp(Some("sess-huge"), format!("{}\n", "a\n".repeat(300_000))),
                "discover-sse" => sse_resp(
                    None,
                    format!("\u{FEFF}data: {}\n\n", json!({"jsonrpc": "2.0", "id": id, "result": {"capabilities": {"tools": {}, "prompts": {}}}})),
                ),
                "bom-init-sse" => sse_resp(
                    Some("sess-bom"),
                    format!("\u{FEFF}data: {}\n\n", json!({"jsonrpc": "2.0", "id": id, "result": {"protocolVersion": "2024-11-05", "capabilities": {"prompts": {}}}})),
                ),
                "null-err-init" => json_resp(
                    StatusCode::OK,
                    Some("sess-null-err"),
                    json!({"jsonrpc": "2.0", "id": id, "error": null, "result": {"protocolVersion": "2024-11-05", "capabilities": {"tools": {}}}}).to_string(),
                ),
                "decoy-sse" => sse_resp(
                    Some("sess-decoy"),
                    format!(
                        "data: {}\n\ndata: {}\n\n",
                        json!({"jsonrpc": "2.0", "id": "wrong-id", "result": {"protocolVersion": "2025-11-25", "capabilities": {}}}),
                        json!({"jsonrpc": "2.0", "id": id, "error": {"code": -32602, "message": "failed"}})
                    ),
                ),
                _ => Response::builder().status(StatusCode::BAD_REQUEST).body(Body::empty()).unwrap(),
            }
        }
    })
    .await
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
async fn hardens_sse_filtering_legacy_client_responses_version_downgrades_and_gates() {
    let seen_client_sids = Arc::new(Mutex::new(Vec::new()));
    let upstream = start_hardening_upstream(Arc::clone(&seen_client_sids)).await;
    let web = start_dual_era_web_server(
        upstream.url.clone(),
        "https://cloud.langfuse.com/setup",
        Arc::new(Mutex::new(Vec::new())),
    )
    .await;
    let gateway = TestGateway::start(&web.url).await;
    let mcp = McpTestClient::new(&gateway.url);

    // 1. SSE initialize is decoded via the shared SSE reader, strips disabled prompts,
    //    keeps tools, and emits an HMAC-wrapped Mcp-Session-Id.
    let sse_init = mcp
        .init("lg_test_key", json!("sse-ok"), "2025-11-25", None)
        .await;
    let wrapped_sse_sid = header_str(sse_init.headers(), "mcp-session-id").unwrap();
    assert!(wrapped_sse_sid.starts_with("lf1.") && wrapped_sse_sid.ends_with(".sess-sse-1"));
    assert_eq!(
        sse_init.headers().get(header::CONTENT_TYPE).unwrap(),
        "application/json"
    );
    let sse_caps = read_json(sse_init).await["result"]["capabilities"].clone();
    assert!(sse_caps.get("tools").is_some() && sse_caps.get("prompts").is_none());

    // 2. Legacy client JSON-RPC response forwards unwrapped Mcp-Session-Id (202); modern rejects (400).
    let client_resp = mcp
        .post(
            "lg_test_key",
            Some("2025-11-25"),
            Some(&wrapped_sse_sid),
            &json!({"jsonrpc": "2.0", "id": 99, "result": {"action": "accept"}}),
        )
        .await;
    assert_eq!(client_resp.status(), StatusCode::ACCEPTED);
    assert_eq!(
        header_str(client_resp.headers(), "mcp-session-id").as_deref(),
        Some(wrapped_sse_sid.as_str())
    );
    assert_eq!(
        seen_client_sids.lock().unwrap().as_slice(),
        &[Some("sess-sse-1".to_owned())]
    );
    assert_eq!(
        mcp.post(
            "lg_test_key",
            Some("2026-07-28"),
            None,
            &json!({"jsonrpc": "2.0", "id": 99, "result": {"action": "accept"}})
        )
        .await
        .status(),
        StatusCode::BAD_REQUEST
    );

    // 3. Unsupported requested/negotiated versions, BOM SSE, null error, decoy id, empty/array/oversized/dup-sid.
    assert_eq!(
        read_json(mcp.init("lg_test_key", json!(2), "2025-06-18", None).await).await["error"]["code"],
        -32022
    );
    for id in [
        "downgrade",
        "downgrade-sse",
        "bom-init-sse",
        "null-err-init",
    ] {
        let res = mcp.init("lg_test_key", json!(id), "2025-11-25", None).await;
        assert!(res.headers().get("mcp-session-id").is_none());
        assert_eq!(read_json(res).await["error"]["code"], -32022);
    }
    for (id, expected_status) in [
        ("non-2xx", StatusCode::INTERNAL_SERVER_ERROR),
        ("empty-200", StatusCode::BAD_GATEWAY),
        ("array-200", StatusCode::BAD_GATEWAY),
        ("dup-sid", StatusCode::OK),
        ("oversized-sse", StatusCode::BAD_GATEWAY),
        ("decoy-sse", StatusCode::OK),
    ] {
        let res = mcp.init("lg_test_key", json!(id), "2025-11-25", None).await;
        assert_eq!(res.status(), expected_status);
        assert!(res.headers().get("mcp-session-id").is_none());
    }

    let primed = mcp
        .init("lg_test_key", json!("priming-sse"), "2025-11-25", None)
        .await;
    assert!(primed.headers().get("mcp-session-id").is_some());
    assert!(
        read_json(primed).await["result"]["capabilities"]
            .get("prompts")
            .is_none()
    );

    let discover_sse = mcp
        .post(
            "lg_test_key",
            Some("2026-07-28"),
            None,
            &json!({"jsonrpc": "2.0", "id": "discover-sse", "method": "server/discover"}),
        )
        .await;
    let discover_caps = read_json(discover_sse).await["result"]["capabilities"].clone();
    assert!(discover_caps.get("tools").is_some() && discover_caps.get("prompts").is_none());

    assert_protocol_and_completion_gates(&mcp).await;
}

async fn assert_protocol_and_completion_gates(mcp: &McpTestClient) {
    // Notification-form initialize (missing id) returns 400.
    assert_eq!(
        mcp.post("lg_test_key", None, None, &json!({"jsonrpc": "2.0", "method": "initialize", "params": {"protocolVersion": "2025-11-25"}}))
            .await
            .status(),
        StatusCode::BAD_REQUEST
    );
    // completion/complete referencing disabled prompts or resources returns -32601.
    for ref_type in ["ref/prompt", "ref/resource"] {
        let res = mcp
            .post("lg_test_key", Some("2025-11-25"), None, &json!({"jsonrpc": "2.0", "id": 10, "method": "completion/complete", "params": {"ref": {"type": ref_type, "name": "p"}}}))
            .await;
        assert_eq!(read_json(res).await["error"]["code"], -32601);
    }
    // Non-object `params.ref` on non-completion methods passes parse_mcp_request (reaches upstream 400).
    let custom_ref = mcp
        .post("lg_test_key", Some("2025-11-25"), None, &json!({"jsonrpc": "2.0", "id": 11, "method": "tools/list", "params": {"ref": "not-an-object"}}))
        .await;
    assert_eq!(custom_ref.status(), StatusCode::BAD_REQUEST);
    assert!(custom_ref.text().await.unwrap().is_empty());

    for bad_body in [
        json!({"jsonrpc": "2.0", "id": 1, "result": {}, "error": {"code": -1, "message": "x"}}),
        json!({"jsonrpc": "2.0", "id": null, "result": {}}),
        json!({"jsonrpc": "2.0", "id": 1, "method": "", "result": {}}),
    ] {
        assert_eq!(
            mcp.post("lg_test_key", Some("2025-11-25"), None, &bad_body)
                .await
                .status(),
            StatusCode::BAD_REQUEST
        );
    }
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

fn json_ok(body: &Value) -> Response<Body> {
    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, "application/json")
        .body(Body::from(body.to_string()))
        .unwrap()
}

fn virtual_resolve_payload(
    name: &str,
    instructions: &Value,
    sources: &Value,
    excludes: &Value,
) -> Value {
    json!({
        "version": 1,
        "server": { "type": "virtual", "id": "mcp-vs-1", "name": name, "instructions": instructions, "sources": sources },
        "tool_policies": [{ "includes": [format!("{name}:*")], "excludes": excludes }],
        "attribution": { "organization_id": "org-1", "project_id": "proj-1", "key_id": "key-1", "user_groups": [] },
        "ingestion_mode": "none",
        "ingestion": Value::Null,
    })
}

async fn post_virtual_raw(
    client: &reqwest::Client,
    endpoint: &str,
    key: &str,
    version: &str,
    raw_body: String,
) -> Value {
    let response = client
        .post(endpoint)
        .header(header::AUTHORIZATION, format!("Bearer {key}"))
        .header(header::CONTENT_TYPE, "application/json")
        .header("mcp-protocol-version", version)
        .body(raw_body)
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    read_json(response).await
}

fn list_tool_names(payload: &Value) -> Vec<String> {
    payload["result"]["tools"]
        .as_array()
        .unwrap()
        .iter()
        .map(|tool| tool["name"].as_str().unwrap().to_owned())
        .collect()
}

struct VirtualTestStack {
    _upstreams: Vec<FakeServer>,
    _web: FakeServer,
    gateway: TestGateway,
    seen_linear: Arc<Mutex<Vec<Option<String>>>>,
}

async fn start_virtual_support_stack() -> VirtualTestStack {
    let seen_linear = Arc::new(Mutex::new(Vec::<Option<String>>::new()));
    let seen_clone = Arc::clone(&seen_linear);
    let linear = FakeServer::start(move |req| {
        let seen = Arc::clone(&seen_clone);
        async move {
            let auth = req
                .headers()
                .get(header::AUTHORIZATION)
                .and_then(|v| v.to_str().ok())
                .map(str::to_owned);
            let mcp_name = req
                .headers()
                .get("mcp-name")
                .and_then(|v| v.to_str().ok())
                .map(str::to_owned);
            let raw =
                String::from_utf8(req.into_body().collect().await.unwrap().to_bytes().to_vec())
                    .unwrap();
            let body: Value = serde_json::from_str(&raw).unwrap();
            seen.lock().unwrap().push(mcp_name);
            let result = match body["method"].as_str().unwrap_or_default() {
                "server/discover" => {
                    json!({"supportedVersions": ["2026-07-28"], "capabilities": {"tools": {}}})
                }
                "tools/list" => {
                    json!({"tools": [{"name": "list_issues"}, {"name": "delete_issue"}]})
                }
                "tools/call" => {
                    assert_eq!(auth.as_deref(), Some("Bearer lin-secret"));
                    assert_eq!(body["params"]["name"], "list_issues");
                    assert!(raw.contains("20000000000000000000001"));
                    json!({"content": [{"type": "text", "text": "linear-ok"}]})
                }
                _ => json!({}),
            };
            json_ok(&json!({"jsonrpc": "2.0", "id": body["id"], "result": result}))
        }
    })
    .await;

    let sentry = FakeServer::start(move |req| async move {
        let body: Value =
            serde_json::from_slice(&req.into_body().collect().await.unwrap().to_bytes()).unwrap();
        let result = match body["method"].as_str().unwrap_or_default() {
            "server/discover" => {
                json!({"supportedVersions": ["2026-07-28"], "capabilities": {"tools": {}}})
            }
            "tools/list" => {
                json!({"tools": [{"name": "search_issues"}, {"name": "resolve_issue"}]})
            }
            _ => json!({}),
        };
        json_ok(&json!({"jsonrpc": "2.0", "id": body["id"], "result": result}))
    })
    .await;

    let (linear_url, sentry_url) = (format!("{}/mcp", linear.url), format!("{}/mcp", sentry.url));
    let web = FakeServer::start(move |req| {
        let (linear_url, sentry_url) = (linear_url.clone(), sentry_url.clone());
        async move {
            let key = req
                .headers()
                .get(header::AUTHORIZATION)
                .and_then(|v| v.to_str().ok())
                .and_then(|v| v.strip_prefix("Bearer "))
                .unwrap_or_default();
            let ready = key != "lg_needs_auth";
            let sources = json!([
                {
                    "id": "mcp-lin", "name": "linear", "url": linear_url, "auth_type": "oauth_user",
                    "credential_status": if ready { "ready" } else { "missing_user_credential" },
                    "auth_header": if ready { json!({"name": "Authorization", "value": "Bearer lin-secret"}) } else { Value::Null },
                    "setup_url": "https://app.example.com/organization/org-1/ai-gateway/mcp/mcp-vs-1?tab=connect",
                    "disabled_capabilities": [], "tools": ["list_issues"],
                },
                {
                    "id": "mcp-sen", "name": "sentry", "url": sentry_url, "auth_type": "none",
                    "credential_status": "ready", "auth_header": Value::Null, "setup_url": Value::Null,
                    "disabled_capabilities": [], "tools": ["search_issues"],
                },
            ]);
            let excludes = if key == "lg_deny_sentry" { json!(["support-tools:sentry__*"]) } else { json!([]) };
            json_ok(&virtual_resolve_payload(
                "support-tools",
                &json!("Use these read-only tools to triage tickets."),
                &sources,
                &excludes,
            ))
        }
    })
    .await;

    let gateway = TestGateway::start(&web.url).await;
    VirtualTestStack {
        _upstreams: vec![linear, sentry],
        _web: web,
        gateway,
        seen_linear,
    }
}

#[tokio::test]
async fn virtual_mcp_server_discovers_lists_routes_and_enforces_allowlist_and_auth() {
    let stack = start_virtual_support_stack().await;
    let client = reqwest::Client::new();
    let endpoint = format!("{}/mcp/support-tools", stack.gateway.url);
    let send = |key: &'static str, ver: &'static str, body: String| {
        post_virtual_raw(&client, &endpoint, key, ver, body)
    };

    // 1. server/discover (2026-07-28) & initialize (2025-11-25) synthesize info & instructions.
    let discover = send(
        "lg_ready",
        "2026-07-28",
        json!({"jsonrpc": "2.0", "id": 1, "method": "server/discover"}).to_string(),
    )
    .await;
    assert_eq!(
        discover["result"]["instructions"],
        "Use these read-only tools to triage tickets."
    );
    assert_eq!(
        discover["result"]["_meta"]["io.modelcontextprotocol/serverInfo"]["name"],
        "support-tools"
    );
    assert!(
        discover["result"]["capabilities"]["tools"].is_object()
            && discover["result"]["capabilities"].get("prompts").is_none()
    );

    let legacy_init = send("lg_ready", "2025-11-25", json!({"jsonrpc": "2.0", "id": 10, "method": "initialize", "params": {"protocolVersion": "2025-11-25", "capabilities": {}, "clientInfo": {"name": "test", "version": "1.0.0"}}}).to_string()).await;
    assert_eq!(legacy_init["result"]["serverInfo"]["name"], "support-tools");
    assert_eq!(
        legacy_init["result"]["instructions"],
        "Use these read-only tools to triage tickets."
    );

    // 2. tools/list merges prefixed tools and honors policy excludes.
    let list = send(
        "lg_ready",
        "2026-07-28",
        json!({"jsonrpc": "2.0", "id": 2, "method": "tools/list"}).to_string(),
    )
    .await;
    assert_eq!(
        list_tool_names(&list),
        vec!["linear__list_issues", "sentry__search_issues"]
    );
    let filtered = send(
        "lg_deny_sentry",
        "2026-07-28",
        json!({"jsonrpc": "2.0", "id": 3, "method": "tools/list"}).to_string(),
    )
    .await;
    assert_eq!(list_tool_names(&filtered), vec!["linear__list_issues"]);

    // 3. tools/call rewrites name, preserves big ints, sets unprefixed Mcp-Name, and rejects unpicked tools.
    let call = send("lg_ready", "2026-07-28", r#"{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"linear__list_issues","arguments":{"amount":20000000000000000000001}}}"#.to_owned()).await;
    assert_eq!(call["result"]["content"][0]["text"], "linear-ok");
    assert_eq!(
        stack.seen_linear.lock().unwrap().last().unwrap().as_deref(),
        Some("list_issues")
    );

    let before = stack.seen_linear.lock().unwrap().len();
    let denied = send("lg_ready", "2026-07-28", json!({"jsonrpc": "2.0", "id": 5, "method": "tools/call", "params": {"name": "linear__delete_issue", "arguments": {}}}).to_string()).await;
    assert_eq!(denied["error"]["data"]["code"], "mcp_tool_not_found");
    assert_eq!(stack.seen_linear.lock().unwrap().len(), before);

    // 4. Missing credentials surface setupUrl on tools/call and non-cached hint on discover.
    let unauth_call = send("lg_needs_auth", "2026-07-28", json!({"jsonrpc": "2.0", "id": 6, "method": "tools/call", "params": {"name": "linear__list_issues", "arguments": {}}}).to_string()).await;
    assert_eq!(unauth_call["result"]["isError"], true);
    assert_eq!(
        unauth_call["result"]["_meta"]["langfuse.gateway.auth"]["setupUrl"],
        "https://app.example.com/organization/org-1/ai-gateway/mcp/mcp-vs-1?tab=connect"
    );

    let unauth_discover = send(
        "lg_needs_auth",
        "2026-07-28",
        json!({"jsonrpc": "2.0", "id": 7, "method": "server/discover"}).to_string(),
    )
    .await;
    assert_eq!(unauth_discover["result"]["ttlMs"], 0);
    assert!(
        unauth_discover["result"]["instructions"]
            .as_str()
            .unwrap()
            .contains("mcp-vs-1?tab=connect")
    );

    // 5. Prompts return empty list / method not found.
    let prompts = send(
        "lg_ready",
        "2026-07-28",
        json!({"jsonrpc": "2.0", "id": 8, "method": "prompts/list"}).to_string(),
    )
    .await;
    assert_eq!(prompts["result"]["prompts"], json!([]));
    let get_prompt = send(
        "lg_ready",
        "2026-07-28",
        json!({"jsonrpc": "2.0", "id": 9, "method": "prompts/get", "params": {"name": "hi"}})
            .to_string(),
    )
    .await;
    assert_eq!(get_prompt["error"]["code"], -32601);
}

#[tokio::test]
async fn virtual_mcp_server_falls_back_to_legacy_2025_11_25_session_for_stateful_sources() {
    let deletes = Arc::new(Mutex::new(0usize));
    let deletes_clone = Arc::clone(&deletes);
    let legacy_upstream = FakeServer::start(move |req| {
        let deletes = Arc::clone(&deletes_clone);
        async move {
            let version = req
                .headers()
                .get("mcp-protocol-version")
                .and_then(|v| v.to_str().ok())
                .map(str::to_owned);
            let sid = req
                .headers()
                .get("mcp-session-id")
                .and_then(|v| v.to_str().ok())
                .map(str::to_owned);
            if req.method() == axum::http::Method::DELETE {
                assert_eq!(sid.as_deref(), Some("legacy-sid-1"));
                *deletes.lock().unwrap() += 1;
                return Response::builder().status(StatusCode::NO_CONTENT).body(Body::empty()).unwrap();
            }
            let body: Value =
                serde_json::from_slice(&req.into_body().collect().await.unwrap().to_bytes()).unwrap();
            let method = body["method"].as_str().unwrap_or_default();
            if version.as_deref() != Some("2025-11-25") {
                return Response::builder().status(StatusCode::BAD_REQUEST).body(Body::empty()).unwrap();
            }
            if method == "initialize" {
                return Response::builder()
                    .status(StatusCode::OK)
                    .header(header::CONTENT_TYPE, "application/json")
                    .header("mcp-session-id", "legacy-sid-1")
                    .body(Body::from(json!({"jsonrpc": "2.0", "id": body["id"], "result": {"protocolVersion": "2025-11-25", "capabilities": {"tools": {}}, "serverInfo": {"name": "legacy-srv", "version": "1.0.0"}}}).to_string()))
                    .unwrap();
            }
            if sid.as_deref() != Some("legacy-sid-1") {
                return Response::builder().status(StatusCode::BAD_REQUEST).body(Body::empty()).unwrap();
            }
            if method == "notifications/initialized" {
                return Response::builder().status(StatusCode::ACCEPTED).body(Body::empty()).unwrap();
            }
            let result = match method {
                "tools/list" => json!({"tools": [{"name": "search"}]}),
                "tools/call" => json!({"content": [{"type": "text", "text": "legacy-call-ok"}]}),
                _ => json!({}),
            };
            json_ok(&json!({"jsonrpc": "2.0", "id": body["id"], "result": result}))
        }
    })
    .await;

    let legacy_url = format!("{}/mcp", legacy_upstream.url);
    let web = FakeServer::start(move |_| {
        let legacy_url = legacy_url.clone();
        async move {
            let sources = json!([{
                "id": "mcp-legacy-1", "name": "legacy", "url": legacy_url, "auth_type": "none",
                "credential_status": "ready", "auth_header": Value::Null, "setup_url": Value::Null,
                "disabled_capabilities": [], "tools": ["search"],
            }]);
            json_ok(&virtual_resolve_payload(
                "legacy-bundle",
                &Value::Null,
                &sources,
                &json!([]),
            ))
        }
    })
    .await;

    let gateway = TestGateway::start(&web.url).await;
    let client = reqwest::Client::new();
    let endpoint = format!("{}/mcp/legacy-bundle", gateway.url);

    let list = post_virtual_raw(
        &client,
        &endpoint,
        "lg_ready",
        "2026-07-28",
        json!({"jsonrpc": "2.0", "id": 1, "method": "tools/list"}).to_string(),
    )
    .await;
    assert_eq!(list["result"]["resultType"], "complete");
    assert_eq!(list["result"]["ttlMs"], 0);
    assert_eq!(list["result"]["cacheScope"], "private");
    assert_eq!(list_tool_names(&list), vec!["legacy__search"]);

    let call = post_virtual_raw(&client, &endpoint, "lg_ready", "2026-07-28", json!({"jsonrpc": "2.0", "id": 2, "method": "tools/call", "params": {"name": "legacy__search", "arguments": {}}}).to_string()).await;
    assert_eq!(call["result"]["resultType"], "complete");
    assert_eq!(call["result"]["content"][0]["text"], "legacy-call-ok");
    assert_eq!(*deletes.lock().unwrap(), 2);
}

async fn start_single_source_virtual_gateway(
    bundle_name: &'static str,
    source_name: &'static str,
    upstream_url: String,
) -> (FakeServer, TestGateway, String) {
    let web = single_source_control_plane(bundle_name, source_name, upstream_url).await;
    let gateway = TestGateway::start(&web.url).await;
    let endpoint = format!("{}/mcp/{bundle_name}", gateway.url);
    (web, gateway, endpoint)
}

async fn single_source_control_plane(
    bundle_name: &'static str,
    source_name: &'static str,
    upstream_url: String,
) -> FakeServer {
    let url = format!("{upstream_url}/mcp");
    let server_id = uuid::Uuid::now_v7().to_string();
    FakeServer::start(move |_| {
        let server_id = server_id.clone();
        let url = url.clone();
        async move {
            let sources = json!([{
                "id": server_id,
                "updated_at": 1_700_000_000_000_u64,
                "name": source_name,
                "url": url,
                "auth_type": "none",
                "credential_status": "ready",
                "auth_header": Value::Null,
                "setup_url": Value::Null,
                "disabled_capabilities": [],
                "tools": ["mutate"],
            }]);
            json_ok(&virtual_resolve_payload(
                bundle_name,
                &Value::Null,
                &sources,
                &json!([]),
            ))
        }
    })
    .await
}

async fn send_modern_virtual_tool_call(
    client: &reqwest::Client,
    endpoint: &str,
    tool_name: &str,
) -> reqwest::Response {
    client
        .post(endpoint)
        .header("authorization", "Bearer lg_ready")
        .header("content-type", "application/json")
        .header("accept", "application/json, text/event-stream")
        .header("mcp-protocol-version", "2026-07-28")
        .body(
            json!({
                "jsonrpc": "2.0",
                "id": 2,
                "method": "tools/call",
                "params": {"name": tool_name, "arguments": {}}
            })
            .to_string(),
        )
        .send()
        .await
        .unwrap()
}

#[tokio::test]
async fn mcp_virtual_modern_tools_list_caps_and_no_modern_400_retry() {
    let seen_caps = Arc::new(Mutex::new(None::<Value>));
    let call_attempts = Arc::new(Mutex::new(0usize));
    let (caps_ref, calls_ref) = (Arc::clone(&seen_caps), Arc::clone(&call_attempts));

    let upstream = FakeServer::start(move |req| {
        let (caps_ref, calls_ref) = (Arc::clone(&caps_ref), Arc::clone(&calls_ref));
        async move {
            let bytes = axum::body::to_bytes(req.into_body(), 64 * 1024).await.unwrap();
            let body: Value = serde_json::from_slice(&bytes).unwrap_or_default();
            match body["method"].as_str().unwrap_or("") {
                "server/discover" => json_ok(&json!({"jsonrpc": "2.0", "id": body["id"], "result": {"resultType": "complete", "ttlMs": 0, "cacheScope": "private", "supportedVersions": ["2026-07-28"], "capabilities": {"tools": {}}}})),
                "initialize" => json_ok(&json!({"jsonrpc": "2.0", "id": body["id"], "result": {"protocolVersion": "2025-11-25", "capabilities": {"tools": {}}, "serverInfo": {"name": "dual-era", "version": "1.0.0"}}})),
                "tools/list" => {
                    *caps_ref.lock().unwrap() = Some(body["params"]["_meta"]["io.modelcontextprotocol/clientCapabilities"].clone());
                    json_ok(&json!({"jsonrpc": "2.0", "id": body["id"], "result": {"resultType": "complete", "ttlMs": 0, "cacheScope": "private", "tools": [{"name": "mutate"}]}}))
                }
                "tools/call" => {
                    *calls_ref.lock().unwrap() += 1;
                    Response::builder().status(StatusCode::BAD_REQUEST).body(Body::empty()).unwrap()
                }
                _ => Response::builder().status(StatusCode::BAD_REQUEST).body(Body::empty()).unwrap(),
            }
        }
    })
    .await;

    let (_web, _gateway, endpoint) =
        start_single_source_virtual_gateway("modern-bundle", "modern", upstream.url.clone()).await;
    let client = reqwest::Client::new();

    let capabilities = json!({"elicitation": {"form": {}}});
    let list = post_virtual_raw(
        &client,
        &endpoint,
        "lg_ready",
        "2026-07-28",
        json!({"jsonrpc": "2.0", "id": 1, "method": "tools/list",
            "params": {"_meta": {"io.modelcontextprotocol/clientCapabilities": capabilities}}
        })
        .to_string(),
    )
    .await;
    assert_eq!(list["result"]["resultType"], "complete");
    assert_eq!(list["result"]["ttlMs"], 0);
    assert_eq!(list["result"]["cacheScope"], "private");
    assert_eq!(list_tool_names(&list), vec!["modern__mutate"]);
    assert_eq!(*seen_caps.lock().unwrap(), Some(capabilities));

    let resp = send_modern_virtual_tool_call(&client, &endpoint, "modern__mutate").await;
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
    assert_eq!(*call_attempts.lock().unwrap(), 1);
}

#[tokio::test]
async fn mcp_virtual_stops_on_legacy_handshake_errors_without_probing_or_dispatching() {
    for reject_notification in [false, true] {
        let methods = Arc::new(Mutex::new(Vec::new()));
        let log = Arc::clone(&methods);

        let upstream = FakeServer::start(move |req| {
            let log = Arc::clone(&log);
            async move {
                if req.method() == axum::http::Method::DELETE {
                    log.lock().unwrap().push("DELETE".to_owned());
                    return Response::new(Body::empty());
                }
                let bytes = axum::body::to_bytes(req.into_body(), 64 * 1024)
                    .await
                    .unwrap();
                let body: Value = serde_json::from_slice(&bytes).unwrap();
                let method = body["method"].as_str().unwrap();
                log.lock().unwrap().push(method.to_owned());
                match method {
                    "initialize" if reject_notification => json_resp(
                        StatusCode::OK,
                        Some("leg-sid"),
                        json!({
                            "jsonrpc": "2.0", "id": body["id"],
                            "result": {"protocolVersion": "2025-11-25", "capabilities": {}}
                        })
                        .to_string(),
                    ),
                    "initialize" => {
                        json_resp(StatusCode::INTERNAL_SERVER_ERROR, None, Body::empty())
                    }
                    _ => json_resp(StatusCode::BAD_REQUEST, None, Body::empty()),
                }
            }
        })
        .await;

        let (_web, _gateway, endpoint) =
            start_single_source_virtual_gateway("flaky-bundle", "flaky", upstream.url.clone())
                .await;
        let client = reqwest::Client::new();
        let resp = send_modern_virtual_tool_call(&client, &endpoint, "flaky__mutate").await;
        assert_eq!(resp.status(), StatusCode::BAD_GATEWAY);
        let mut expected = vec!["server/discover", "initialize"];
        if reject_notification {
            expected.extend(["notifications/initialized", "DELETE"]);
        }
        assert_eq!(*methods.lock().unwrap(), expected);
    }
}

#[tokio::test]
async fn mcp_virtual_without_redis_renegotiates_before_each_legacy_call() {
    let legacy_methods = Arc::new(Mutex::new(Vec::<String>::new()));
    let legacy_log = Arc::clone(&legacy_methods);
    let legacy_upstream = FakeServer::start(move |req| {
        let log = Arc::clone(&legacy_log);
        async move {
            let sid = req
                .headers()
                .get("mcp-session-id")
                .and_then(|v| v.to_str().ok())
                .map(str::to_owned);
            if req.method() == axum::http::Method::DELETE {
                log.lock().unwrap().push("DELETE".to_owned());
                return Response::builder()
                    .status(StatusCode::NO_CONTENT)
                    .body(Body::empty())
                    .unwrap();
            }
            let bytes = axum::body::to_bytes(req.into_body(), 64 * 1024)
                .await
                .unwrap();
            let body: Value = serde_json::from_slice(&bytes).unwrap_or_default();
            let rpc_method = body["method"].as_str().unwrap_or("").to_owned();
            log.lock().unwrap().push(rpc_method.clone());
            match rpc_method.as_str() {
                "server/discover" => Response::builder()
                    .status(StatusCode::BAD_REQUEST)
                    .header(header::CONTENT_TYPE, "application/json")
                    .body(Body::from(
                        json!({"jsonrpc": "2.0", "id": body["id"], "error": {"code": -32000, "message": "Missing Mcp-Session-Id"}})
                            .to_string(),
                    ))
                    .unwrap(),
                "initialize" => Response::builder()
                    .status(StatusCode::OK)
                    .header(header::CONTENT_TYPE, "application/json")
                    .header("mcp-session-id", "leg-sid")
                    .body(Body::from(
                        json!({"jsonrpc": "2.0", "id": body["id"], "result": {"protocolVersion": "2025-11-25", "capabilities": {"tools": {}}, "serverInfo": {"name": "leg", "version": "1.0.0"}}})
                            .to_string(),
                    ))
                    .unwrap(),
                "notifications/initialized" => Response::builder()
                    .status(StatusCode::ACCEPTED)
                    .body(Body::empty())
                    .unwrap(),
                "tools/call" => {
                    assert_eq!(sid.as_deref(), Some("leg-sid"));
                    json_ok(&json!({"jsonrpc": "2.0", "id": body["id"], "result": {"content": [{"type": "text", "text": "legacy-ok"}]}}))
                }
                _ => Response::builder()
                    .status(StatusCode::BAD_REQUEST)
                    .body(Body::empty())
                    .unwrap(),
            }
        }
    })
    .await;

    let (_web, _gw, endpoint) =
        start_single_source_virtual_gateway("leg-only", "leg", legacy_upstream.url.clone()).await;
    let client = reqwest::Client::new();
    let call_body = |id: u64| {
        json!({"jsonrpc": "2.0", "id": id, "method": "tools/call", "params": {"name": "leg__mutate", "arguments": {}}})
            .to_string()
    };

    for id in 1..=2 {
        legacy_methods.lock().unwrap().clear();
        let response =
            post_virtual_raw(&client, &endpoint, "lg_ready", "2026-07-28", call_body(id)).await;
        assert_eq!(response["result"]["resultType"], "complete");
        assert_eq!(response["result"]["content"][0]["text"], "legacy-ok");
        assert_eq!(
            *legacy_methods.lock().unwrap(),
            [
                "server/discover",
                "initialize",
                "notifications/initialized",
                "tools/call",
                "DELETE"
            ]
        );
    }
}

#[tokio::test]
async fn mcp_virtual_dual_source_prefers_client_era_without_negative_caching() {
    let dual_methods = Arc::new(Mutex::new(Vec::<(String, String)>::new()));
    let dual_log = Arc::clone(&dual_methods);
    let dual_upstream = FakeServer::start(move |req| {
        let log = Arc::clone(&dual_log);
        async move {
            let ver = req
                .headers()
                .get("mcp-protocol-version")
                .and_then(|v| v.to_str().ok())
                .unwrap_or("")
                .to_owned();
            if req.method() == axum::http::Method::DELETE {
                return Response::builder()
                    .status(StatusCode::NO_CONTENT)
                    .body(Body::empty())
                    .unwrap();
            }
            let bytes = axum::body::to_bytes(req.into_body(), 64 * 1024)
                .await
                .unwrap();
            let body: Value = serde_json::from_slice(&bytes).unwrap_or_default();
            let rpc_method = body["method"].as_str().unwrap_or("").to_owned();
            log.lock().unwrap().push((ver.clone(), rpc_method.clone()));
            match rpc_method.as_str() {
                "server/discover" => json_ok(&json!({"jsonrpc": "2.0", "id": body["id"], "result": {"resultType": "complete", "ttlMs": 0, "cacheScope": "private", "capabilities": {"tools": {}}}})),
                "initialize" => Response::builder()
                    .status(StatusCode::OK)
                    .header(header::CONTENT_TYPE, "application/json")
                    .header("mcp-session-id", "dual-sid")
                    .body(Body::from(
                        json!({"jsonrpc": "2.0", "id": body["id"], "result": {"protocolVersion": "2025-11-25", "capabilities": {"tools": {}}, "serverInfo": {"name": "dual", "version": "1.0.0"}}})
                            .to_string(),
                    ))
                    .unwrap(),
                "notifications/initialized" => Response::builder()
                    .status(StatusCode::ACCEPTED)
                    .body(Body::empty())
                    .unwrap(),
                "tools/call" if ver == "2026-07-28" => json_ok(&json!({"jsonrpc": "2.0", "id": body["id"], "result": {"resultType": "complete", "content": [{"type": "text", "text": "dual-2026"}]}})),
                "tools/call" => json_ok(&json!({"jsonrpc": "2.0", "id": body["id"], "result": {"content": [{"type": "text", "text": "dual-2025"}]}})),
                _ => Response::builder()
                    .status(StatusCode::BAD_REQUEST)
                    .body(Body::empty())
                    .unwrap(),
            }
        }
    })
    .await;

    let (_web, _gw, endpoint) =
        start_single_source_virtual_gateway("dual-bundle", "dual", dual_upstream.url.clone()).await;
    let client = reqwest::Client::new();
    let call_body = |id: u64| {
        json!({"jsonrpc": "2.0", "id": id, "method": "tools/call", "params": {"name": "dual__mutate", "arguments": {}}})
            .to_string()
    };

    let leg_first =
        post_virtual_raw(&client, &endpoint, "lg_ready", "2025-11-25", call_body(10)).await;
    assert_eq!(leg_first["result"]["content"][0]["text"], "dual-2025");

    dual_methods.lock().unwrap().clear();
    let mod_cold =
        post_virtual_raw(&client, &endpoint, "lg_ready", "2026-07-28", call_body(11)).await;
    assert_eq!(mod_cold["result"]["content"][0]["text"], "dual-2026");
    assert_eq!(
        *dual_methods.lock().unwrap(),
        vec![
            ("2026-07-28".to_owned(), "server/discover".to_owned()),
            ("2026-07-28".to_owned(), "tools/call".to_owned()),
        ]
    );

    let leg_after =
        post_virtual_raw(&client, &endpoint, "lg_ready", "2025-11-25", call_body(13)).await;
    assert_eq!(leg_after["result"]["content"][0]["text"], "dual-2025");
}

#[tokio::test]
async fn mcp_virtual_discovery_auth_error_stops_before_dispatch() {
    let auth_fail_methods = Arc::new(Mutex::new(Vec::<String>::new()));
    let auth_fail_log = Arc::clone(&auth_fail_methods);
    let auth_fail_upstream = FakeServer::start(move |req| {
        let log = Arc::clone(&auth_fail_log);
        async move {
            let bytes = axum::body::to_bytes(req.into_body(), 64 * 1024)
                .await
                .unwrap();
            let body: Value = serde_json::from_slice(&bytes).unwrap_or_default();
            log.lock()
                .unwrap()
                .push(body["method"].as_str().unwrap_or("").to_owned());
            Response::builder()
                .status(StatusCode::UNAUTHORIZED)
                .body(Body::empty())
                .unwrap()
        }
    })
    .await;

    let auth_fail_url = format!("{}/mcp", auth_fail_upstream.url);
    let web = FakeServer::start(move |_| {
        let auth_fail_url = auth_fail_url.clone();
        async move {
            let sources = json!([
                {
                    "id": "mcp-authfail-1", "name": "authfail", "url": auth_fail_url, "auth_type": "oauth_user",
                    "credential_status": "ready",
                    "auth_header": {"name": "Authorization", "value": "Bearer expired"},
                    "setup_url": "https://app.example.com/setup/authfail",
                    "disabled_capabilities": [], "tools": ["mutate"],
                    "updated_at": 1_700_000_000_000_u64,
                },
            ]);
            json_ok(&virtual_resolve_payload(
                "auth-bundle",
                &Value::Null,
                &sources,
                &json!([]),
            ))
        }
    })
    .await;
    let gw = TestGateway::start(&web.url).await;
    let endpoint = format!("{}/mcp/auth-bundle", gw.url);
    let client = reqwest::Client::new();

    let auth_res = post_virtual_raw(
        &client,
        &endpoint,
        "lg_ready",
        "2026-07-28",
        json!({"jsonrpc": "2.0", "id": 21, "method": "tools/call", "params": {"name": "authfail__mutate", "arguments": {}}})
            .to_string(),
    )
    .await;
    assert_eq!(auth_res["result"]["isError"], true);
    assert_eq!(
        auth_res["result"]["_meta"]["langfuse.gateway.auth"]["setupUrl"],
        "https://app.example.com/setup/authfail"
    );
    assert_eq!(*auth_fail_methods.lock().unwrap(), vec!["server/discover"]);
}

#[tokio::test]
async fn mcp_virtual_ambiguous_post_dispatch_error_never_replays_even_if_legacy_init_succeeds() {
    let call_count = Arc::new(Mutex::new(0usize));
    let init_count = Arc::new(Mutex::new(0usize));
    let (calls_ref, inits_ref) = (Arc::clone(&call_count), Arc::clone(&init_count));
    let dual_ambiguous = FakeServer::start(move |req| {
        let (calls_ref, inits_ref) = (Arc::clone(&calls_ref), Arc::clone(&inits_ref));
        async move {
            let bytes = axum::body::to_bytes(req.into_body(), 64 * 1024)
                .await
                .unwrap();
            let body: Value = serde_json::from_slice(&bytes).unwrap_or_default();
            match body["method"].as_str().unwrap_or("") {
                "server/discover" => json_ok(&json!({"jsonrpc": "2.0", "id": body["id"], "result": {"resultType": "complete", "ttlMs": 0, "cacheScope": "private", "capabilities": {"tools": {}}}})),
                "initialize" => {
                    *inits_ref.lock().unwrap() += 1;
                    json_ok(&json!({"jsonrpc": "2.0", "id": body["id"], "result": {"protocolVersion": "2025-11-25", "capabilities": {"tools": {}}, "serverInfo": {"name": "dual", "version": "1.0.0"}}}))
                }
                "tools/call" => {
                    *calls_ref.lock().unwrap() += 1;
                    Response::builder()
                        .status(StatusCode::NOT_FOUND)
                        .body(Body::from("session or resource not found"))
                        .unwrap()
                }
                _ => Response::builder()
                    .status(StatusCode::BAD_REQUEST)
                    .body(Body::empty())
                    .unwrap(),
            }
        }
    })
    .await;

    let (_web, _gw, endpoint) =
        start_single_source_virtual_gateway("amb-bundle", "amb", dual_ambiguous.url.clone()).await;
    let client = reqwest::Client::new();
    let resp = send_modern_virtual_tool_call(&client, &endpoint, "amb__mutate").await;
    assert_eq!(resp.status(), StatusCode::NOT_FOUND);
    assert_eq!(*call_count.lock().unwrap(), 1);
    assert_eq!(*init_count.lock().unwrap(), 0);
}

#[test]
fn mcp_virtual_only_session_rejections_invalidate_a_cached_modern_route_on_rpc_server_error() {
    use super::{legacy_session::is_genuine_protocol_mismatch, protocol::McpProtocolEra};

    let rejection =
        br#"{"jsonrpc":"2.0","id":1,"error":{"code":-32000,"message":"Session not found"}}"#;
    let failure = br#"{"jsonrpc":"2.0","id":1,"error":{"code":-32000,"message":"Query failed","data":"session not found"}}"#;
    let mismatch = |era, body: &[u8]| is_genuine_protocol_mismatch(era, StatusCode::OK, body);
    assert!(mismatch(McpProtocolEra::Modern, rejection));
    assert!(!mismatch(McpProtocolEra::Legacy, rejection));
    assert!(!mismatch(McpProtocolEra::Modern, failure));
}

#[tokio::test]
async fn mcp_virtual_genuine_mismatch_invalidates_cache_for_next_request_without_replaying() {
    let counts = Arc::new(Mutex::new((0, 0)));
    let upstream_counts = Arc::clone(&counts);
    let upstream = FakeServer::start(move |req| {
        let counts = Arc::clone(&upstream_counts);
        async move {
            let ver = req
                .headers()
                .get("mcp-protocol-version")
                .and_then(|v| v.to_str().ok())
                .unwrap_or("")
                .to_owned();
            if req.method() == axum::http::Method::DELETE {
                return Response::builder()
                    .status(StatusCode::NO_CONTENT)
                    .body(Body::empty())
                    .unwrap();
            }
            let bytes = axum::body::to_bytes(req.into_body(), 64 * 1024)
                .await
                .unwrap();
            let body: Value = serde_json::from_slice(&bytes).unwrap_or_default();
            let mut counts = counts.lock().unwrap();
            let (discoveries, calls) = &mut *counts;
            if body["method"] == "server/discover" {
                *discoveries += 1;
            }
            match body["method"].as_str().unwrap_or("") {
                "server/discover" if *calls < 2 => json_ok(&json!({"jsonrpc": "2.0", "id": body["id"], "result": {"resultType": "complete", "ttlMs": 0, "cacheScope": "private", "capabilities": {"tools": {}}}})),
                "server/discover" => json_ok(&json!({"jsonrpc": "2.0", "id": body["id"], "error": {"code": -32022, "message": "Unsupported protocol version", "data": {"supported": ["2025-11-25"]}}})),
                "initialize" => Response::builder()
                    .status(StatusCode::OK)
                    .header(header::CONTENT_TYPE, "application/json")
                    .header("mcp-session-id", "rec-sid")
                    .body(Body::from(
                        json!({"jsonrpc": "2.0", "id": body["id"], "result": {"protocolVersion": "2025-11-25", "capabilities": {"tools": {}}, "serverInfo": {"name": "rec", "version": "1.0.0"}}})
                            .to_string(),
                    ))
                    .unwrap(),
                "notifications/initialized" => Response::builder()
                    .status(StatusCode::ACCEPTED)
                    .body(Body::empty())
                    .unwrap(),
                "tools/call" => {
                    *calls += 1;
                    if *calls >= 2 && ver == "2026-07-28" {
                        json_ok(&json!({"jsonrpc": "2.0", "id": body["id"], "error": {"code": -32022, "message": "Unsupported protocol version", "data": {"supported": ["2025-11-25"]}}}))
                    } else {
                        json_ok(&json!({"jsonrpc": "2.0", "id": body["id"], "result": {"content": [{"type": "text", "text": "recovered"}]}}))
                    }
                }
                _ => Response::builder()
                    .status(StatusCode::BAD_REQUEST)
                    .body(Body::empty())
                    .unwrap(),
            }
        }
    })
    .await;

    let web = single_source_control_plane("down-bundle", "down", upstream.url.clone()).await;
    let redis = std::env::var("LANGFUSE_AI_GATEWAY_REDIS_URL")
        .ok()
        .map(|url| SpendCountersConfig {
            nodes: vec![url],
            cluster: false,
        });
    let expected_discoveries = if redis.is_some() { 1 } else { 2 };
    let first_gateway = TestGateway::start_with_redis(&web.url, redis.clone()).await;
    let second_gateway = TestGateway::start_with_redis(&web.url, redis).await;
    let endpoint = format!("{}/mcp/down-bundle", first_gateway.url);
    let second_endpoint = format!("{}/mcp/down-bundle", second_gateway.url);
    let client = reqwest::Client::new();
    let first = send_modern_virtual_tool_call(&client, &endpoint, "down__mutate").await;
    assert_eq!(first.status(), StatusCode::OK);

    // With Redis, the second gateway reuses the first one's decision. The
    // upstream rejects it on dispatch, so only the next request may renegotiate.
    let mismatch = send_modern_virtual_tool_call(&client, &second_endpoint, "down__mutate").await;
    let mismatch_json: Value = serde_json::from_str(&mismatch.text().await.unwrap()).unwrap();
    assert_eq!(mismatch_json["error"]["code"], -32022);
    assert_eq!(*counts.lock().unwrap(), (expected_discoveries, 2));

    let recovered = send_modern_virtual_tool_call(&client, &endpoint, "down__mutate").await;
    let recovered_json: Value = serde_json::from_str(&recovered.text().await.unwrap()).unwrap();
    assert_eq!(recovered_json["result"]["resultType"], "complete");
    assert_eq!(recovered_json["result"]["content"][0]["text"], "recovered");
    assert_eq!(*counts.lock().unwrap(), (expected_discoveries + 1, 3));

    // The second gateway should now see the legacy version learned by the first.
    let next = send_modern_virtual_tool_call(&client, &second_endpoint, "down__mutate").await;
    assert_eq!(read_json(next).await["result"]["resultType"], "complete");
    assert_eq!(*counts.lock().unwrap(), (2 * expected_discoveries, 4));
}

fn gated_legacy_sse_body(rx: Option<oneshot::Receiver<()>>) -> Body {
    let (tx, stream_rx) = tokio::sync::mpsc::channel::<Result<Bytes, std::io::Error>>(4);
    tokio::spawn(async move {
        let _ = tx
            .send(Ok(Bytes::from_static(
                b"event: message\ndata: {\"jsonrpc\":\"2.0\",\"method\":\"notifications/progress\",\"params\":{\"progressToken\":\"p1\",\"progress\":1,\"total\":2}}\n\n",
            )))
            .await;
        if let Some(rx) = rx {
            let _ = rx.await;
        }
        let _ = tx
            .send(Ok(Bytes::from_static(
                b"event: message\ndata: {\"jsonrpc\":\"2.0\",\"id\":2,\"result\":{\"content\":[{\"type\":\"text\",\"text\":\"done\"}],\"structuredContent\":{\"big\":9007199254740993}}}\n\n",
            )))
            .await;
    });
    Body::from_stream(futures_util::stream::unfold(
        stream_rx,
        |mut rx| async move { rx.recv().await.map(|item| (item, rx)) },
    ))
}

#[tokio::test]
async fn mcp_virtual_live_sse_progress_followed_by_modernized_complete_result() {
    let deleted = Arc::new(Mutex::new(false));
    let deleted_ref = Arc::clone(&deleted);
    let (release_tx, release_rx) = oneshot::channel::<()>();
    let release_rx = Arc::new(Mutex::new(Some(release_rx)));
    let release_ref = Arc::clone(&release_rx);
    let sse_legacy_upstream = FakeServer::start(move |req| {
        let (deleted_ref, release_ref) = (Arc::clone(&deleted_ref), Arc::clone(&release_ref));
        async move {
            if req.method() == axum::http::Method::DELETE {
                *deleted_ref.lock().unwrap() = true;
                return Response::builder()
                    .status(StatusCode::NO_CONTENT)
                    .body(Body::empty())
                    .unwrap();
            }
            let bytes = axum::body::to_bytes(req.into_body(), 64 * 1024)
                .await
                .unwrap();
            let body: Value = serde_json::from_slice(&bytes).unwrap_or_default();
            match body["method"].as_str().unwrap_or("") {
                "server/discover" => Response::builder()
                    .status(StatusCode::BAD_REQUEST)
                    .body(Body::from("Missing Mcp-Session-Id"))
                    .unwrap(),
                "initialize" => Response::builder()
                    .status(StatusCode::OK)
                    .header(header::CONTENT_TYPE, "application/json")
                    .header("mcp-session-id", "sse-leg-sid")
                    .body(Body::from(
                        json!({"jsonrpc": "2.0", "id": body["id"], "result": {"protocolVersion": "2025-11-25", "capabilities": {"tools": {}}, "serverInfo": {"name": "sse-leg", "version": "1.0.0"}}})
                            .to_string(),
                    ))
                    .unwrap(),
                "notifications/initialized" => Response::builder()
                    .status(StatusCode::ACCEPTED)
                    .body(Body::empty())
                    .unwrap(),
                "tools/call" => Response::builder()
                    .status(StatusCode::OK)
                    .header(header::CONTENT_TYPE, "text/event-stream")
                    .body(gated_legacy_sse_body(release_ref.lock().unwrap().take()))
                    .unwrap(),
                _ => Response::builder()
                    .status(StatusCode::BAD_REQUEST)
                    .body(Body::empty())
                    .unwrap(),
            }
        }
    })
    .await;

    let (_web, _gw, endpoint) =
        start_single_source_virtual_gateway("sse-bundle", "sse", sse_legacy_upstream.url.clone())
            .await;
    let client = reqwest::Client::new();
    let mut sse_resp = send_modern_virtual_tool_call(&client, &endpoint, "sse__mutate").await;
    assert_eq!(sse_resp.status(), StatusCode::OK);
    assert!(
        sse_resp
            .headers()
            .get(header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .unwrap_or("")
            .starts_with("text/event-stream")
    );

    // Receive live progress BEFORE releasing the upstream final result (a buffering proxy would time out).
    let mut first_buf = String::new();
    tokio::time::timeout(Duration::from_secs(2), async {
        while !first_buf.contains("\"method\":\"notifications/progress\"") {
            let chunk = sse_resp
                .chunk()
                .await
                .unwrap()
                .expect("live progress chunk");
            first_buf.push_str(std::str::from_utf8(&chunk).unwrap());
        }
    })
    .await
    .expect("progress notification streamed live before final result");

    let _ = release_tx.send(());
    let mut tail_buf = String::new();
    while let Some(chunk) = sse_resp.chunk().await.unwrap() {
        tail_buf.push_str(std::str::from_utf8(&chunk).unwrap());
    }
    assert!(tail_buf.contains("\"resultType\":\"complete\""));
    assert!(tail_buf.contains("9007199254740993"));
    tokio::time::timeout(Duration::from_secs(2), async {
        while !*deleted.lock().unwrap() {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .expect("ephemeral 2025-11-25 session cleaned up via DELETE");
}
