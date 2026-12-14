use std::{
    net::IpAddr,
    sync::{Arc, Mutex},
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use axum::{
    body::Body,
    http::{Response, StatusCode, header},
};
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
            "id": "mcp-srv-1",
            "name": "docs",
            "url": upstream_url,
            "auth_type": "none",
            "disabled_capabilities": disabled_capabilities,
        },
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

type CapturedAuthHeaders = Arc<Mutex<Vec<(Option<String>, Option<String>)>>>;

async fn start_static_auth_upstream(captured: CapturedAuthHeaders) -> FakeServer {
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
            captured.lock().unwrap().push((auth, custom));
            if is_valid {
                return Response::builder()
                    .status(StatusCode::OK)
                    .header(header::CONTENT_TYPE, "application/json")
                    .body(Body::from(
                        r#"{"jsonrpc":"2.0","id":11,"result":{"tools":[{"name":"ping"}]}}"#,
                    ))
                    .unwrap();
            }
            Response::builder()
                .status(StatusCode::UNAUTHORIZED)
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

#[tokio::test]
async fn injects_static_auth_header_and_translates_upstream_401_to_setup_hint() {
    let captured_headers: CapturedAuthHeaders = Arc::new(Mutex::new(Vec::new()));
    let upstream = start_static_auth_upstream(Arc::clone(&captured_headers)).await;

    let setup_url =
        "https://cloud.langfuse.com/organization/org-1/ai-gateway/mcp/srv-1?tab=connect";
    let upstream_url = upstream.url.clone();
    let web = FakeServer::start(move |req| {
        let upstream_url = upstream_url.clone();
        async move {
            let auth = req
                .headers()
                .get(header::AUTHORIZATION)
                .and_then(|v| v.to_str().ok())
                .unwrap_or_default()
                .to_owned();
            let secret = if auth == "Bearer lg_valid_user" {
                "valid-user-secret"
            } else {
                "expired-user-secret"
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
    .await;

    let gateway = TestGateway::start(&web.url).await;
    let client = reqwest::Client::new();
    let endpoint = format!("{}/mcp/docs", gateway.url);

    let ok_res = post_json(
        &client,
        &endpoint,
        &json!({"jsonrpc": "2.0", "id": 11, "method": "tools/list"}),
    )
    .header(header::AUTHORIZATION, "Bearer lg_valid_user")
    .header("mcp-protocol-version", "2026-07-28")
    .send()
    .await
    .unwrap();
    assert_eq!(ok_res.status(), StatusCode::OK);
    assert_eq!(
        read_json(ok_res).await["result"]["tools"][0]["name"],
        "ping"
    );

    let rejected_res = post_json(
        &client,
        &endpoint,
        &json!({"jsonrpc": "2.0", "id": 12, "method": "tools/call", "params": {"name": "ping", "arguments": {}}}),
    )
    .header(header::AUTHORIZATION, "Bearer lg_expired_user")
    .header("mcp-protocol-version", "2026-07-28")
    .send()
    .await
    .unwrap();
    assert_eq!(rejected_res.status(), StatusCode::UNAUTHORIZED);
    assert!(
        rejected_res
            .headers()
            .get(header::WWW_AUTHENTICATE)
            .is_none()
    );
    let rejected_body = read_json(rejected_res).await;
    assert_eq!(rejected_body["id"], 12);
    assert_eq!(rejected_body["error"]["code"], -32603);
    assert_eq!(
        rejected_body["error"]["data"]["code"],
        "mcp_upstream_credential_invalid"
    );
    assert_eq!(rejected_body["error"]["data"]["setupUrl"], setup_url);
    assert!(
        rejected_body["error"]["message"]
            .as_str()
            .unwrap()
            .contains(setup_url)
    );

    let seen = captured_headers.lock().unwrap();
    assert_eq!(seen.len(), 2);
    assert_eq!(seen[0], (None, Some("valid-user-secret".to_owned())));
    assert_eq!(seen[1], (None, Some("expired-user-secret".to_owned())));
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
            let payload = mcp_auth_resolve_payload(
                &upstream_url,
                "api_key_user",
                status,
                None,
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
            .header("mcp-protocol-version", "2026-07-28")
            .send()
    };

    let discover_res = send(
        "lg_member_key",
        json!({"jsonrpc": "2.0", "id": 21, "method": "server/discover"}),
    )
    .await
    .unwrap();
    assert_eq!(discover_res.status(), StatusCode::UNAUTHORIZED);
    assert!(
        discover_res
            .headers()
            .get(header::WWW_AUTHENTICATE)
            .is_none()
    );
    let discover = read_json(discover_res).await;
    assert_eq!(discover["error"]["code"], -32603);
    assert_eq!(
        discover["error"]["data"]["code"],
        "mcp_upstream_credential_required"
    );
    assert!(
        discover["error"]["message"]
            .as_str()
            .unwrap()
            .contains(setup_url)
    );

    let elicit_req = json!({
        "jsonrpc": "2.0",
        "id": 23,
        "method": "tools/call",
        "params": {
            "name": "list_issues",
            "arguments": {},
            "_meta": {
                "io.modelcontextprotocol/protocolVersion": "2026-07-28",
                "io.modelcontextprotocol/clientCapabilities": { "elicitation": { "url": {} } }
            }
        }
    });
    let elicited_res = send("lg_member_key", elicit_req).await.unwrap();
    assert_eq!(elicited_res.status(), StatusCode::OK);
    let elicited = read_json(elicited_res).await;
    assert_eq!(elicited["result"]["resultType"], "input_required");
    let auth_req = &elicited["result"]["inputRequests"]["auth"];
    assert_eq!(auth_req["method"], "elicitation/create");
    assert_eq!(auth_req["params"]["mode"], "url");
    assert_eq!(auth_req["params"]["url"], setup_url);

    let prompt_res = send(
        "lg_org_key",
        json!({"jsonrpc": "2.0", "id": 22, "method": "prompts/get", "params": {"name": "hello"}}),
    )
    .await
    .unwrap();
    assert_eq!(prompt_res.status(), StatusCode::FORBIDDEN);
    let prompt = read_json(prompt_res).await;
    assert_eq!(prompt["error"]["code"], -32603);
    assert_eq!(
        prompt["error"]["data"]["code"],
        "mcp_user_gateway_key_required"
    );
    let notif = send(
        "lg_member_key",
        json!({"jsonrpc": "2.0", "method": "notifications/cancelled"}),
    )
    .await
    .unwrap();
    assert_eq!(notif.status(), StatusCode::ACCEPTED);
    assert_eq!(*upstream_calls.lock().unwrap(), 0);
}
