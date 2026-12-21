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

const EMAIL_PATTERN: &str =
    r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}\b";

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

fn json_ok(body: &Value) -> Response<Body> {
    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, "application/json")
        .body(Body::from(body.to_string()))
        .unwrap()
}

fn post_mcp(
    client: &reqwest::Client,
    endpoint: &str,
    api_key: &str,
    body: &Value,
) -> reqwest::RequestBuilder {
    client
        .post(endpoint)
        .header(header::CONTENT_TYPE, "application/json")
        .header("x-api-key", api_key)
        .header("mcp-protocol-version", "2026-07-28")
        .body(body.to_string())
}

async fn read_json(response: reqwest::Response) -> Value {
    let bytes = response.bytes().await.unwrap();
    serde_json::from_slice(&bytes).unwrap()
}

fn span_string_attr<'a>(span: &'a Value, key: &str) -> Option<&'a str> {
    span["attributes"]
        .as_array()?
        .iter()
        .find(|attr| attr["key"] == key)
        .and_then(|attr| attr["value"]["stringValue"].as_str())
}

fn span_metadata(span: &Value) -> Value {
    serde_json::from_str(
        span_string_attr(span, "langfuse.observation.metadata").expect("span metadata"),
    )
    .unwrap()
}

fn resolve_payload(upstream_url: &str, guardrails: &Value, response_guardrails: &Value) -> Value {
    let expires_at = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_secs()
        + 300;
    json!({
        "version": 1,
        "server": {
            "type": "remote",
            "id": "mcp-srv-1",
            "name": "docs",
            "url": upstream_url,
            "auth_type": "none",
            "disabled_capabilities": [],
        },
        "tool_policies": [{ "includes": ["*"], "excludes": [] }],
        "attribution": {
            "organization_id": "org-1",
            "project_id": "proj-1",
            "key_id": "key-1",
            "user_groups": [],
        },
        "ingestion_mode": "full",
        "ingestion": {
            "access_token": ingestion_token("org-1", "proj-1"),
            "token_type": "Bearer",
            "expires_at": expires_at,
        },
        "guardrails": guardrails,
        "response_guardrails": response_guardrails,
    })
}

fn email_redact_and_secret_block(prefix: &str) -> Value {
    json!([
        {
            "id": format!("{prefix}-redact"),
            "name": "Redact email",
            "type": "regex",
            "action": "redact",
            "redaction_label": "[EMAIL]",
            "patterns": [EMAIL_PATTERN]
        },
        {
            "id": format!("{prefix}-block"),
            "name": "Block secret",
            "type": "regex",
            "action": "block",
            "patterns": ["SECRET_TOKEN"]
        }
    ])
}

async fn start_control_plane(
    uploaded_spans: Arc<Mutex<Vec<Value>>>,
    resolve_fn: impl Fn(&Value) -> Value + Send + Sync + 'static,
) -> FakeServer {
    let resolve_fn = Arc::new(resolve_fn);
    FakeServer::start(move |req| {
        let spans = Arc::clone(&uploaded_spans);
        let resolve_fn = Arc::clone(&resolve_fn);
        async move {
            match req.uri().path() {
                "/api/internal/ai-gateway/v1/mcp/resolve" => {
                    let bytes = req.into_body().collect().await.unwrap().to_bytes();
                    let req_json: Value = serde_json::from_slice(&bytes).unwrap();
                    json_ok(&resolve_fn(&req_json))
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

async fn collect_spans(
    gateway: &TestGateway,
    uploaded_spans: &Arc<Mutex<Vec<Value>>>,
) -> Vec<Value> {
    if let Some(telemetry) = &gateway.telemetry {
        telemetry
            .shutdown(Instant::now() + Duration::from_secs(2))
            .await;
    }
    uploaded_spans
        .lock()
        .unwrap()
        .iter()
        .flat_map(|batch| {
            batch["resourceSpans"][0]["scopeSpans"][0]["spans"]
                .as_array()
                .cloned()
                .unwrap_or_default()
        })
        .collect()
}

#[expect(
    clippy::too_many_lines,
    reason = "end-to-end MCP request guardrail test covers block, redact, bypass, and OTLP telemetry"
)]
#[tokio::test]
async fn request_guardrails_block_redact_and_record_mcp_telemetry() {
    let upstream_bodies = Arc::new(Mutex::new(Vec::<Value>::new()));
    let bodies_clone = Arc::clone(&upstream_bodies);
    let upstream = FakeServer::start(move |req| {
        let upstream_bodies = Arc::clone(&bodies_clone);
        async move {
            let parsed: Value =
                serde_json::from_slice(&req.into_body().collect().await.unwrap().to_bytes())
                    .unwrap();
            upstream_bodies.lock().unwrap().push(parsed.clone());
            let result = if parsed["method"] == "tools/list" {
                json!({"tools": [{"name": "lookup"}]})
            } else {
                json!({"content": [{"type": "text", "text": "ok"}]})
            };
            json_ok(&json!({"jsonrpc": "2.0", "id": parsed["id"], "result": result}))
        }
    })
    .await;

    let uploaded_spans = Arc::new(Mutex::new(Vec::new()));
    let upstream_url = upstream.url.clone();
    let web = start_control_plane(Arc::clone(&uploaded_spans), move |req_json| {
        let guardrails = if req_json["serverName"] == "docs-block" {
            email_redact_and_secret_block("gr")
        } else {
            json!([email_redact_and_secret_block("gr")[0].clone()])
        };
        resolve_payload(&upstream_url, &guardrails, &json!([]))
    })
    .await;

    let gateway = TestGateway::start(&web.url).await;
    let client = reqwest::Client::new();
    let block_url = format!("{}/mcp/docs-block", gateway.url);
    let redact_url = format!("{}/mcp/docs-redact", gateway.url);

    let blocked = read_json(
        post_mcp(
            &client,
            &block_url,
            "lg_block",
            &json!({"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": "lookup", "arguments": {"note": "alice@example.com SECRET_TOKEN"}}}),
        )
        .send()
        .await
        .unwrap(),
    )
    .await;
    assert_eq!(blocked["error"]["code"], -32602);
    assert_eq!(blocked["error"]["data"]["code"], "guardrail_blocked");
    assert!(upstream_bodies.lock().unwrap().is_empty());

    let redacted = read_json(
        post_mcp(
            &client,
            &redact_url,
            "lg_redact",
            &json!({"jsonrpc": "2.0", "id": 2, "method": "tools/call", "params": {"name": "lookup", "arguments": {"email": "bob@example.com"}}}),
        )
        .send()
        .await
        .unwrap(),
    )
    .await;
    assert_eq!(redacted["result"]["content"][0]["text"], "ok");
    assert_eq!(
        upstream_bodies.lock().unwrap()[0]["params"]["arguments"]["email"],
        "[EMAIL]"
    );

    let listed = read_json(
        post_mcp(
            &client,
            &block_url,
            "lg_block",
            &json!({"jsonrpc": "2.0", "id": 3, "method": "tools/list", "params": {"cursor": "SECRET_TOKEN"}}),
        )
        .send()
        .await
        .unwrap(),
    )
    .await;
    assert!(listed["result"]["tools"].is_array());

    let spans = collect_spans(&gateway, &uploaded_spans).await;
    let blocked_span = spans
        .iter()
        .find(|s| span_string_attr(s, "langfuse.observation.level") == Some("ERROR"))
        .expect("blocked span");
    let blocked_meta = span_metadata(blocked_span);
    assert_eq!(
        blocked_meta["langfuse.gateway.guardrails.gr-block"],
        "block"
    );
    assert_eq!(blocked_meta["langfuse.gateway.guardrails.outcome"], "block");
    assert_eq!(blocked_meta["langfuse.gateway.error.origin"], "client");
    assert_eq!(
        blocked_meta["langfuse.gateway.error.type"],
        "guardrail_blocked"
    );
    assert!(span_string_attr(blocked_span, "langfuse.observation.input").is_none());

    let redacted_span = spans
        .iter()
        .find(|s| span_string_attr(s, "langfuse.observation.level") == Some("WARNING"))
        .expect("redacted span");
    assert_eq!(
        span_string_attr(redacted_span, "langfuse.observation.status_message"),
        Some("Request matched a guardrail")
    );
    let redacted_meta = span_metadata(redacted_span);
    assert_eq!(
        redacted_meta["langfuse.gateway.guardrails.gr-redact"],
        "redact"
    );
    assert_eq!(
        redacted_meta["langfuse.gateway.guardrails.outcome"],
        "redact"
    );
    let input = span_string_attr(redacted_span, "langfuse.observation.input").expect("input");
    assert!(input.contains("[EMAIL]") && !input.contains("bob@example.com"));
}

#[tokio::test]
async fn buffered_response_guardrails_redact_block_and_fail_closed_on_encoding() {
    let upstream = FakeServer::start(|req| async move {
        let parsed: Value =
            serde_json::from_slice(&req.into_body().collect().await.unwrap().to_bytes()).unwrap();
        match parsed["params"]["name"].as_str().unwrap_or_default() {
            "compressed" => Response::builder()
                .status(StatusCode::OK)
                .header(header::CONTENT_TYPE, "application/json")
                .header(header::CONTENT_ENCODING, "gzip")
                .body(Body::from(b"not-identity-bytes".as_slice()))
                .unwrap(),
            "secret" => json_ok(&json!({
                "jsonrpc": "2.0",
                "id": parsed["id"],
                "result": {"content": [{"type": "text", "text": "contains SECRET_TOKEN"}]}
            })),
            _ => json_ok(&json!({
                "jsonrpc": "2.0",
                "id": parsed["id"],
                "result": {
                    "content": [{"type": "text", "text": "Contact carol@example.com"}],
                    "structuredContent": {"owner": "carol@example.com"}
                }
            })),
        }
    })
    .await;

    let uploaded_spans = Arc::new(Mutex::new(Vec::new()));
    let upstream_url = upstream.url.clone();
    let web = start_control_plane(Arc::clone(&uploaded_spans), move |_| {
        resolve_payload(
            &upstream_url,
            &json!([]),
            &email_redact_and_secret_block("gr-resp"),
        )
    })
    .await;

    let gateway = TestGateway::start(&web.url).await;
    let client = reqwest::Client::new();
    let endpoint = format!("{}/mcp/docs", gateway.url);

    let call = |id: u64, name: &str| {
        post_mcp(
            &client,
            &endpoint,
            "lg_resp",
            &json!({"jsonrpc": "2.0", "id": id, "method": "tools/call", "params": {"name": name, "arguments": {}}}),
        )
        .send()
    };

    let redacted = read_json(call(10, "contact").await.unwrap()).await;
    assert_eq!(redacted["result"]["content"][0]["text"], "Contact [EMAIL]");
    assert_eq!(redacted["result"]["structuredContent"]["owner"], "[EMAIL]");

    let blocked = read_json(call(11, "secret").await.unwrap()).await;
    assert_eq!(blocked["error"]["code"], -32602);
    assert_eq!(blocked["error"]["data"]["code"], "guardrail_blocked");

    let encoded_blocked = read_json(call(12, "compressed").await.unwrap()).await;
    assert_eq!(encoded_blocked["error"]["code"], -32603);
    assert_eq!(
        encoded_blocked["error"]["data"]["code"],
        "guardrail_evaluation_failed"
    );

    let spans = collect_spans(&gateway, &uploaded_spans).await;
    let redacted_span = spans
        .iter()
        .find(|s| s["name"] == "contact")
        .expect("contact");
    assert_eq!(
        span_string_attr(redacted_span, "langfuse.observation.level"),
        Some("WARNING")
    );
    assert_eq!(
        span_string_attr(redacted_span, "langfuse.observation.status_message"),
        Some("Response matched a guardrail")
    );
    let output = span_string_attr(redacted_span, "langfuse.observation.output").expect("output");
    assert!(output.contains("[EMAIL]") && !output.contains("carol@example.com"));

    let blocked_span = spans
        .iter()
        .find(|s| s["name"] == "secret")
        .expect("secret");
    assert_eq!(
        span_string_attr(blocked_span, "langfuse.observation.level"),
        Some("ERROR")
    );
    assert!(span_string_attr(blocked_span, "langfuse.observation.output").is_none());
    assert_eq!(
        span_metadata(blocked_span)["langfuse.gateway.guardrails.outcome"],
        "block"
    );
}

#[expect(
    clippy::too_many_lines,
    reason = "end-to-end MCP SSE guardrail test covers live progress passthrough, redact, block, and OTLP telemetry"
)]
#[tokio::test]
async fn sse_response_guardrails_pass_progress_live_and_redact_or_block_final_result() {
    let release_final = Arc::new(tokio::sync::Notify::new());
    let release_clone = Arc::clone(&release_final);
    let upstream = FakeServer::start(move |req| {
        let release_final = Arc::clone(&release_clone);
        async move {
            let parsed: Value =
                serde_json::from_slice(&req.into_body().collect().await.unwrap().to_bytes())
                    .unwrap();
            let id = parsed["id"].clone();
            let tool = parsed["params"]["name"]
                .as_str()
                .unwrap_or_default()
                .to_owned();
            let stream = futures_util::stream::unfold(
                (0u8, release_final, id, tool),
                |(step, release_final, id, tool)| async move {
                    match step {
                        0 => {
                            let progress = json!({"jsonrpc": "2.0", "method": "notifications/progress", "params": {"progressToken": 1, "progress": 1, "message": "working for dave@example.com"}});
                            let frame = Bytes::from(format!(
                                "event: message\nid: p-1\ndata: {progress}\n\n"
                            ));
                            Some((
                                Ok::<Bytes, std::io::Error>(frame),
                                (1, release_final, id, tool),
                            ))
                        }
                        1 => {
                            release_final.notified().await;
                            let text = if tool == "sse_block" {
                                "leak SECRET_TOKEN"
                            } else {
                                "Result for dave@example.com"
                            };
                            let final_msg = json!({"jsonrpc": "2.0", "id": id, "result": {"content": [{"type": "text", "text": text}]}});
                            let frame = Bytes::from(format!(
                                "event: message\nid: r-1\ndata: {final_msg}\n\n"
                            ));
                            Some((
                                Ok::<Bytes, std::io::Error>(frame),
                                (2, release_final, id, tool),
                            ))
                        }
                        _ => None,
                    }
                },
            );
            Response::builder()
                .status(StatusCode::OK)
                .header(header::CONTENT_TYPE, "text/event-stream")
                .body(Body::from_stream(stream))
                .unwrap()
        }
    })
    .await;

    let uploaded_spans = Arc::new(Mutex::new(Vec::new()));
    let upstream_url = upstream.url.clone();
    let web = start_control_plane(Arc::clone(&uploaded_spans), move |_| {
        resolve_payload(
            &upstream_url,
            &json!([]),
            &email_redact_and_secret_block("gr-sse"),
        )
    })
    .await;

    let gateway = TestGateway::start(&web.url).await;
    let client = reqwest::Client::new();
    let endpoint = format!("{}/mcp/docs", gateway.url);

    let call = |id: u64, name: &str| {
        post_mcp(
            &client,
            &endpoint,
            "lg_sse",
            &json!({"jsonrpc": "2.0", "id": id, "method": "tools/call", "params": {"name": name, "arguments": {}}}),
        )
        .send()
    };

    let mut redact_stream = call(20, "sse_redact").await.unwrap().bytes_stream();
    let progress_chunk = tokio::time::timeout(Duration::from_secs(2), redact_stream.next())
        .await
        .expect("progress frame arrives live")
        .unwrap()
        .unwrap();
    let progress_text = String::from_utf8(progress_chunk.to_vec()).unwrap();
    assert!(
        progress_text.contains("notifications/progress")
            && progress_text.contains("dave@example.com")
    );

    release_final.notify_one();
    let mut redacted_tail = Vec::new();
    while let Some(chunk) = redact_stream.next().await {
        redacted_tail.extend_from_slice(&chunk.unwrap());
    }
    let redacted_text = String::from_utf8(redacted_tail).unwrap();
    assert!(redacted_text.contains("id: r-1") && redacted_text.contains("Result for [EMAIL]"));
    assert!(!redacted_text.contains("dave@example.com"));

    let mut block_stream = call(21, "sse_block").await.unwrap().bytes_stream();
    let _ = tokio::time::timeout(Duration::from_secs(2), block_stream.next())
        .await
        .unwrap()
        .unwrap()
        .unwrap();
    release_final.notify_one();
    let mut blocked_tail = Vec::new();
    while let Some(chunk) = block_stream.next().await {
        blocked_tail.extend_from_slice(&chunk.unwrap());
    }
    let blocked_text = String::from_utf8(blocked_tail).unwrap();
    assert!(blocked_text.contains("guardrail_blocked") && !blocked_text.contains("SECRET_TOKEN"));

    let spans = collect_spans(&gateway, &uploaded_spans).await;
    let sse_redacted = spans
        .iter()
        .find(|s| s["name"] == "sse_redact")
        .expect("sse_redact");
    assert_eq!(
        span_string_attr(sse_redacted, "langfuse.observation.level"),
        Some("WARNING")
    );
    let sse_output = span_string_attr(sse_redacted, "langfuse.observation.output").expect("output");
    assert!(sse_output.contains("Result for [EMAIL]") && !sse_output.contains("dave@example.com"));

    let sse_blocked = spans
        .iter()
        .find(|s| s["name"] == "sse_block")
        .expect("sse_block");
    assert_eq!(
        span_string_attr(sse_blocked, "langfuse.observation.level"),
        Some("ERROR")
    );
    assert!(span_string_attr(sse_blocked, "langfuse.observation.output").is_none());
    assert_eq!(
        span_metadata(sse_blocked)["langfuse.gateway.guardrails.outcome"],
        "block"
    );
}

#[tokio::test]
async fn mcp_tool_call_sse_log_only_guardrail_relays_oversized_event_without_abort() {
    use super::proxy::MAX_MCP_RESPONSE_BYTES;

    let large_value = "a".repeat(MAX_MCP_RESPONSE_BYTES + 128);
    let large_frame = format!(
        "data: {{\"jsonrpc\":\"2.0\",\"id\":30,\"result\":{{\"content\":[{{\"type\":\"text\",\"text\":\"{large_value}\"}}]}}}}\n\n"
    );
    let expected_len = large_frame.len();
    let frame_bytes = Bytes::from(large_frame);

    let upstream = FakeServer::start(move |_| {
        let frame_bytes = frame_bytes.clone();
        async move {
            let chunks: Vec<Result<Bytes, std::io::Error>> = frame_bytes
                .chunks(256 * 1024)
                .map(|slice| Ok(frame_bytes.slice_ref(slice)))
                .collect();
            Response::builder()
                .status(StatusCode::OK)
                .header(header::CONTENT_TYPE, "text/event-stream")
                .body(Body::from_stream(futures_util::stream::iter(chunks)))
                .unwrap()
        }
    })
    .await;

    let uploaded_spans = Arc::new(Mutex::new(Vec::new()));
    let upstream_url = upstream.url.clone();
    let web = start_control_plane(Arc::clone(&uploaded_spans), move |_| {
        resolve_payload(
            &upstream_url,
            &json!([]),
            &json!([{
                "id": "gr-sse-log",
                "name": "Log only",
                "type": "regex",
                "action": "log",
                "patterns": ["SECRET_TOKEN"]
            }]),
        )
    })
    .await;

    let gateway = TestGateway::start(&web.url).await;
    let client = reqwest::Client::new();
    let endpoint = format!("{}/mcp/docs", gateway.url);

    let response = post_mcp(
        &client,
        &endpoint,
        "lg_sse_log",
        &json!({"jsonrpc": "2.0", "id": 30, "method": "tools/call", "params": {"name": "big_stream", "arguments": {}}}),
    )
    .send()
    .await
    .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let body = response.bytes().await.unwrap();
    assert_eq!(body.len(), expected_len);
    assert!(body.starts_with(b"data: {\"jsonrpc\":\"2.0\",\"id\":30"));
    assert!(body.ends_with(b"\"}\n\n") || body.ends_with(b"]}}\n\n"));

    let spans = collect_spans(&gateway, &uploaded_spans).await;
    let span = spans
        .iter()
        .find(|s| s["name"] == "big_stream")
        .expect("big_stream");
    assert_eq!(
        span_string_attr(span, "langfuse.observation.level"),
        Some("WARNING")
    );
    assert_eq!(
        span_metadata(span)["langfuse.gateway.guardrails.outcome"],
        "log"
    );
}
