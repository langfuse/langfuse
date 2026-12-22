use std::{
    sync::{Arc, Mutex},
    time::Duration,
};

use axum::{
    body::{Body, Bytes},
    http::{HeaderMap, Request, Response, StatusCode, header},
};
use futures_util::{StreamExt, stream};
use http_body_util::BodyExt;
use serde_json::{Value, json};
use tokio::time::Instant;

use super::proxy::MAX_MCP_RESPONSE_BYTES;
use super::tests::{TestGateway, json_ok, mcp_resolve_payload, read_json, span_string_attr};
use crate::test_support::{FakeServer, upload_json};

const EMAIL_PATTERN: &str =
    r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}\b";

async fn read_req_json(req: Request<Body>) -> Value {
    let bytes = req.into_body().collect().await.unwrap().to_bytes();
    serde_json::from_slice(&bytes).unwrap()
}

fn sse_response(chunks: Vec<Bytes>) -> Response<Body> {
    let stream = stream::iter(chunks.into_iter().map(Ok::<Bytes, std::io::Error>));
    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, "text/event-stream")
        .body(Body::from_stream(stream))
        .unwrap()
}

fn span_metadata(span: &Value) -> Value {
    serde_json::from_str(
        span_string_attr(span, "langfuse.observation.metadata").expect("span metadata"),
    )
    .unwrap()
}

fn find_span<'a>(spans: &'a [Value], name: &str) -> &'a Value {
    spans
        .iter()
        .find(|span| span["name"] == name)
        .unwrap_or_else(|| panic!("expected span named {name}"))
}

fn assert_blocked_rpc(body: &Value, rpc_code: i64, data_code: &str) {
    assert_eq!(body["error"]["code"], rpc_code);
    assert_eq!(body["error"]["data"]["code"], data_code);
}

fn assert_span_guardrail(span: &Value, level: &str, outcome: Option<&str>) {
    assert_eq!(
        span_string_attr(span, "langfuse.observation.level"),
        Some(level)
    );
    if let Some(outcome) = outcome {
        assert_eq!(
            span_metadata(span)["langfuse.gateway.guardrails.outcome"],
            outcome
        );
    }
}

fn resolve_payload(upstream_url: &str, guardrails: &Value, response_guardrails: &Value) -> Value {
    let mut payload = mcp_resolve_payload(upstream_url, &[], "full");
    payload["attribution"]["user_groups"] = json!([]);
    payload["guardrails"] = guardrails.clone();
    payload["response_guardrails"] = response_guardrails.clone();
    payload
}

fn email_redact_and_secret_block(prefix: &str) -> Value {
    json!([
        {
            "id": format!("{prefix}-card"),
            "name": "Redact card",
            "type": "regex",
            "action": "redact",
            "redaction_label": "[CARD]",
            "patterns": [r"\b4\d{15}\b"]
        },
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

struct GuardrailTestHarness {
    _upstream: FakeServer,
    _web: FakeServer,
    gateway: TestGateway,
    client: reqwest::Client,
    uploaded_spans: Arc<Mutex<Vec<Value>>>,
}

impl GuardrailTestHarness {
    async fn start(
        upstream: FakeServer,
        resolve_fn: impl Fn(&str, &Value) -> Value + Send + Sync + 'static,
    ) -> Self {
        let uploaded_spans = Arc::new(Mutex::new(Vec::new()));
        let spans = Arc::clone(&uploaded_spans);
        let upstream_url = upstream.url.clone();
        let resolve_fn = Arc::new(resolve_fn);
        let web = FakeServer::start(move |req| {
            let spans = Arc::clone(&spans);
            let upstream_url = upstream_url.clone();
            let resolve_fn = Arc::clone(&resolve_fn);
            async move {
                match req.uri().path() {
                    "/api/internal/ai-gateway/v1/mcp/resolve" => {
                        let req_json = read_req_json(req).await;
                        json_ok(&resolve_fn(&upstream_url, &req_json))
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

        let gateway = TestGateway::start(&web.url).await;
        Self {
            _upstream: upstream,
            _web: web,
            gateway,
            client: reqwest::Client::new(),
            uploaded_spans,
        }
    }

    async fn with_response_guardrails(upstream: FakeServer, response_guardrails: Value) -> Self {
        Self::start(upstream, move |upstream_url, _| {
            resolve_payload(upstream_url, &json!([]), &response_guardrails)
        })
        .await
    }

    fn request(&self, server: &str, api_key: &str, version: &str) -> reqwest::RequestBuilder {
        self.client
            .post(format!("{}/mcp/{server}", self.gateway.url))
            .header(header::CONTENT_TYPE, "application/json")
            .header("x-api-key", api_key)
            .header("mcp-protocol-version", version)
    }

    async fn post(&self, server: &str, api_key: &str, body: &Value) -> reqwest::Response {
        self.request(server, api_key, "2026-07-28")
            .body(body.to_string())
            .send()
            .await
            .unwrap()
    }

    async fn call_tool_on(
        &self,
        server: &str,
        api_key: &str,
        id: u64,
        name: &str,
        arguments: Value,
    ) -> reqwest::Response {
        self.post(
            server,
            api_key,
            &json!({
                "jsonrpc": "2.0",
                "id": id,
                "method": "tools/call",
                "params": {"name": name, "arguments": arguments}
            }),
        )
        .await
    }

    async fn call_tool(&self, id: u64, name: &str, arguments: Value) -> reqwest::Response {
        self.call_tool_on("docs", "lg_test", id, name, arguments)
            .await
    }

    async fn call_tool_json(&self, id: u64, name: &str, arguments: Value) -> Value {
        read_json(self.call_tool(id, name, arguments).await).await
    }

    async fn collect_spans(&self) -> Vec<Value> {
        if let Some(telemetry) = &self.gateway.telemetry {
            telemetry
                .shutdown(Instant::now() + Duration::from_secs(2))
                .await;
        }
        self.uploaded_spans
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
}

#[tokio::test]
async fn request_guardrails_block_redact_and_record_mcp_telemetry() {
    let upstream_bodies = Arc::new(Mutex::new(Vec::<Value>::new()));
    let bodies_clone = Arc::clone(&upstream_bodies);
    let upstream = FakeServer::start(move |req| {
        let upstream_bodies = Arc::clone(&bodies_clone);
        async move {
            let parsed = read_req_json(req).await;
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

    let harness = GuardrailTestHarness::start(upstream, |upstream_url, req_json| {
        let guardrails = if req_json["serverName"] == "docs-block" {
            email_redact_and_secret_block("gr")
        } else {
            json!([email_redact_and_secret_block("gr")[1].clone()])
        };
        resolve_payload(upstream_url, &guardrails, &json!([]))
    })
    .await;

    let blocked = read_json(
        harness
            .call_tool_on(
                "docs-block",
                "lg_block",
                1,
                "lookup",
                json!({"note": "alice@example.com SECRET_TOKEN"}),
            )
            .await,
    )
    .await;
    assert_blocked_rpc(&blocked, -32602, "guardrail_blocked");
    assert!(upstream_bodies.lock().unwrap().is_empty());

    let redacted = read_json(
        harness
            .call_tool_on(
                "docs-redact",
                "lg_redact",
                2,
                "lookup",
                json!({"email": "bob@example.com"}),
            )
            .await,
    )
    .await;
    assert_eq!(redacted["result"]["content"][0]["text"], "ok");
    assert_eq!(
        upstream_bodies.lock().unwrap()[0]["params"]["arguments"]["email"],
        "[EMAIL]"
    );

    let listed = read_json(
        harness
            .post(
                "docs-block",
                "lg_block",
                &json!({"jsonrpc": "2.0", "id": 3, "method": "tools/list", "params": {"cursor": "SECRET_TOKEN"}}),
            )
            .await,
    )
    .await;
    assert!(listed["result"]["tools"].is_array());

    let spans = harness.collect_spans().await;
    let blocked_span = spans
        .iter()
        .find(|s| span_string_attr(s, "langfuse.observation.level") == Some("ERROR"))
        .expect("blocked span");
    assert_span_guardrail(blocked_span, "ERROR", Some("block"));
    let blocked_meta = span_metadata(blocked_span);
    assert_eq!(
        blocked_meta["langfuse.gateway.guardrails.gr-block"],
        "block"
    );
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
    assert_span_guardrail(redacted_span, "WARNING", Some("redact"));
    assert_eq!(
        span_string_attr(redacted_span, "langfuse.observation.status_message"),
        Some("Request matched a guardrail")
    );
    assert_eq!(
        span_metadata(redacted_span)["langfuse.gateway.guardrails.gr-redact"],
        "redact"
    );
    let input = span_string_attr(redacted_span, "langfuse.observation.input").expect("input");
    assert!(input.contains("[EMAIL]") && !input.contains("bob@example.com"));
}

#[tokio::test]
async fn request_guardrails_check_only_the_strings_in_tool_arguments() {
    let upstream_bodies = Arc::new(Mutex::new(Vec::<Value>::new()));
    let bodies_clone = Arc::clone(&upstream_bodies);
    let upstream = FakeServer::start(move |req| {
        let upstream_bodies = Arc::clone(&bodies_clone);
        async move {
            let body = read_req_json(req).await;
            upstream_bodies.lock().unwrap().push(body);
            json_ok(&json!({"jsonrpc": "2.0", "id": 1, "result": {"content": []}}))
        }
    })
    .await;
    let harness = GuardrailTestHarness::start(upstream, |upstream_url, _| {
        let rules = email_redact_and_secret_block("gr");
        resolve_payload(upstream_url, &rules, &json!([]))
    })
    .await;
    let mut call = json!({"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {
        "name": "SECRET_TOKEN",
        "arguments": {"rows": [{"SECRET_TOKEN": 4_111_111_111_111_111_u64, "note": "bob@example.com"}]},
        "_meta": {"note": "SECRET_TOKEN"},
        "inputResponses": {"q": {"content": {"note": "SECRET_TOKEN"}}},
        "requestState": "SECRET_TOKEN"
    }});
    let answer =
        json!({"jsonrpc": "2.0", "id": 7, "result": {"content": {"note": "SECRET_TOKEN"}}});

    harness.post("docs", "lg_test", &call).await;
    harness
        .request("docs", "lg_test", "2025-11-25")
        .body(answer.to_string())
        .send()
        .await
        .unwrap();
    call["params"]["arguments"]["rows"][0]["note"] = json!("[EMAIL]");
    assert_eq!(*upstream_bodies.lock().unwrap(), [call.clone(), answer]);

    call["params"]["arguments"]["rows"][0]["note"] = json!("SECRET_TOKEN");
    let blocked = read_json(harness.post("docs", "lg_test", &call).await).await;
    assert_blocked_rpc(&blocked, -32602, "guardrail_blocked");
}

#[tokio::test]
async fn tasks_are_refused_unless_response_guardrails_only_log() {
    let upstream = FakeServer::start(|req| async move {
        let body = read_req_json(req).await;
        json_ok(&json!({"jsonrpc": "2.0", "id": body["id"], "result": {"content": []}}))
    })
    .await;
    let harness = GuardrailTestHarness::start(upstream, |upstream_url, req_json| {
        let rules = email_redact_and_secret_block("gr");
        if req_json["serverName"] == "checks-results" {
            resolve_payload(upstream_url, &json!([]), &rules)
        } else {
            let mut log_only = rules[2].clone();
            log_only["action"] = json!("log");
            resolve_payload(upstream_url, &rules, &json!([log_only]))
        }
    })
    .await;
    let send = async |server: &str, key: &str, method: &str, params: Value| {
        let body = json!({"jsonrpc": "2.0", "id": 1, "method": method, "params": params});
        let request = harness.request(server, key, "2025-11-25");
        read_json(request.body(body.to_string()).send().await.unwrap()).await
    };

    let task_id = json!({"taskId": "t1"});
    for (method, params) in [
        ("tasks/get", task_id.clone()),
        ("tasks/result", task_id.clone()),
        // Refused before the tool runs, since its result could never be fetched.
        (
            "tools/call",
            json!({"name": "lookup", "arguments": {}, "task": {}}),
        ),
    ] {
        let refused = send("checks-results", "lg_results", method, params.clone()).await;
        assert_eq!(refused["error"]["code"], -32601);
        let relayed = send("logs-results", "lg_logs", method, params).await;
        assert!(relayed["result"].is_object());
    }
    let relayed = send("checks-results", "lg_results", "tasks/cancel", task_id).await;
    assert!(relayed["result"].is_object());
}

#[tokio::test]
async fn response_guardrails_check_text_structured_content_and_error_messages() {
    let upstream = FakeServer::start(|req| async move {
        let parsed = read_req_json(req).await;
        // Echoes the arguments as the response.
        let mut response = parsed["params"]["arguments"].clone();
        response["jsonrpc"] = json!("2.0");
        response["id"] = parsed["id"].clone();
        json_ok(&response)
    })
    .await;
    let harness = GuardrailTestHarness::with_response_guardrails(
        upstream,
        email_redact_and_secret_block("gr"),
    )
    .await;

    for response in [
        json!({"result": {"content": [{"type": "text", "text": "SECRET_TOKEN"}]}}),
        // Neither a key nor a number can be redacted, so a match blocks.
        json!({"result": {"content": [], "structuredContent": {"rows": [{"bob@example.com": 1}]}}}),
        json!({"result": {"content": [], "structuredContent": {"card": 4_111_111_111_111_111_u64}}}),
    ] {
        let blocked = harness.call_tool_json(1, "echo", response).await;
        assert_blocked_rpc(&blocked, -32602, "guardrail_blocked");
    }

    let mail = "Mail bob@example.com";
    let mut result = json!({
        "content": [
            {"type": "image", "data": mail, "mimeType": "image/png"},
            {"type": "resource", "resource": {"uri": "file:///bob@example.com", "text": mail}}
        ],
        "structuredContent": {"score": 0.411_111_111_111_111_1, "owner": mail},
        "inputRequests": {"q": {"params": {"message": mail}}},
        "_meta": {"note": mail}
    });
    let redacted = harness
        .call_tool_json(2, "echo", json!({"result": result.clone()}))
        .await;
    result["content"][1]["resource"]["text"] = json!("Mail [EMAIL]");
    result["structuredContent"]["owner"] = json!("Mail [EMAIL]");
    assert_eq!(redacted["result"], result);

    let failed = harness
        .call_tool_json(
            3,
            "echo",
            json!({"error": {"code": -32000, "message": mail}}),
        )
        .await;
    assert_eq!(failed["error"]["message"], "Mail [EMAIL]");
}

#[tokio::test]
async fn mirrored_param_headers_follow_guardrail_checked_arguments() {
    let upstream_headers = Arc::new(Mutex::new(HeaderMap::new()));
    let headers_clone = Arc::clone(&upstream_headers);
    let upstream = FakeServer::start(move |req| {
        *headers_clone.lock().unwrap() = req.headers().clone();
        async { json_ok(&json!({"jsonrpc": "2.0", "id": 1, "result": {"content": []}})) }
    })
    .await;
    let harness = GuardrailTestHarness::start(upstream, |upstream_url, _| {
        let redact_email = json!([email_redact_and_secret_block("gr")[1].clone()]);
        resolve_payload(upstream_url, &redact_email, &json!([]))
    })
    .await;

    let request = r#"{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"lookup","arguments":{"email":"bob@example.com","nested":{"city":"Zürich bob@example.com"},"amount":20000000000000000000001}}}"#;
    let response = harness
        .request("docs", "lg_test", "2026-07-28")
        .header("mcp-param-email", "bob@example.com")
        .header(
            "mcp-param-city",
            "=?base64?WsO8cmljaCBib2JAZXhhbXBsZS5jb20=?=",
        )
        .header("mcp-param-amount", "20000000000000000000001")
        .header("mcp-param-smuggled", "eve@example.com")
        .body(request)
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);

    let headers = upstream_headers.lock().unwrap();
    assert_eq!(headers["mcp-param-email"], "[EMAIL]");
    assert_eq!(headers["mcp-param-city"], "=?base64?WsO8cmljaCBbRU1BSUxd?=");
    assert_eq!(headers["mcp-param-amount"], "20000000000000000000001");
    assert!(!headers.contains_key("mcp-param-smuggled"));
}

#[tokio::test]
async fn buffered_response_guardrails_redact_block_and_fail_closed_on_encoding() {
    let upstream = FakeServer::start(|req| async move {
        let parsed = read_req_json(req).await;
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

    let harness = GuardrailTestHarness::with_response_guardrails(
        upstream,
        email_redact_and_secret_block("gr-resp"),
    )
    .await;

    let redacted = harness.call_tool_json(10, "contact", json!({})).await;
    assert_eq!(redacted["result"]["content"][0]["text"], "Contact [EMAIL]");
    assert_eq!(redacted["result"]["structuredContent"]["owner"], "[EMAIL]");

    assert_blocked_rpc(
        &harness.call_tool_json(11, "secret", json!({})).await,
        -32602,
        "guardrail_blocked",
    );
    assert_blocked_rpc(
        &harness.call_tool_json(12, "compressed", json!({})).await,
        -32603,
        "guardrail_evaluation_failed",
    );

    let spans = harness.collect_spans().await;
    let redacted_span = find_span(&spans, "contact");
    assert_span_guardrail(redacted_span, "WARNING", Some("redact"));
    assert_eq!(
        span_string_attr(redacted_span, "langfuse.observation.status_message"),
        Some("Response matched a guardrail")
    );
    let output = span_string_attr(redacted_span, "langfuse.observation.output").expect("output");
    assert!(output.contains("[EMAIL]") && !output.contains("carol@example.com"));

    let blocked_span = find_span(&spans, "secret");
    assert_span_guardrail(blocked_span, "ERROR", Some("block"));
    assert!(span_string_attr(blocked_span, "langfuse.observation.output").is_none());
}

/// Reads a stream that stays open until it contains `end`.
async fn read_until(mut response: reqwest::Response, end: &str) -> String {
    let mut text = String::new();
    while !text.contains(end) {
        let chunk = response.chunk().await.unwrap().expect("stream ended early");
        text.push_str(std::str::from_utf8(&chunk).unwrap());
    }
    text
}

#[tokio::test]
async fn sse_response_guardrails_preserve_progress_and_redact_or_block_final_result() {
    let upstream = FakeServer::start(|req| async move {
        let parsed = read_req_json(req).await;
        let text = if parsed["params"]["name"] == "sse_block" {
            "leak SECRET_TOKEN"
        } else {
            "Result for dave@example.com"
        };
        let progress = json!({"jsonrpc": "2.0", "method": "notifications/progress", "params": {"progressToken": 1, "progress": 1, "message": "working for dave@example.com"}});
        let final_msg = json!({"jsonrpc": "2.0", "id": parsed["id"], "result": {"content": [{"type": "text", "text": text}]}});
        sse_response(vec![
            Bytes::from_static(b"\xEF\xBB\xBFid: p-0\ndata:\n\n"),
            Bytes::from(format!("event: message\nid: p-1\ndata: {progress}\n\n")),
            Bytes::from(format!("event: message\nid: r-1\ndata: {final_msg}\n\n")),
        ])
        // Keeps the stream open after the response, as some MCP servers do.
        .map(|body| Body::from_stream(body.into_data_stream().chain(stream::pending())))
    })
    .await;

    let harness = GuardrailTestHarness::with_response_guardrails(
        upstream,
        email_redact_and_secret_block("gr-sse"),
    )
    .await;

    let redacted_response = harness.call_tool(20, "sse_redact", json!({})).await;
    assert_eq!(redacted_response.status(), StatusCode::OK);
    let redacted_text = read_until(redacted_response, "[EMAIL]").await;
    assert!(
        redacted_text.contains("notifications/progress")
            && redacted_text.contains("working for dave@example.com")
    );
    assert!(redacted_text.contains("id: r-1") && redacted_text.contains("Result for [EMAIL]"));
    assert!(!redacted_text.contains("Result for dave@example.com"));

    let blocked_response = harness.call_tool(21, "sse_block", json!({})).await;
    assert_eq!(blocked_response.status(), StatusCode::OK);
    let blocked_text = blocked_response.text().await.unwrap();
    assert!(blocked_text.contains("notifications/progress"));
    assert!(!blocked_text.contains("SECRET_TOKEN"));
    let blocked_body = blocked_text.trim_end().rsplit("data: ").next().unwrap();
    assert_blocked_rpc(
        &serde_json::from_str(blocked_body).unwrap(),
        -32602,
        "guardrail_blocked",
    );

    let spans = harness.collect_spans().await;
    let sse_redacted = find_span(&spans, "sse_redact");
    assert_span_guardrail(sse_redacted, "WARNING", Some("redact"));
    let sse_output = span_string_attr(sse_redacted, "langfuse.observation.output").expect("output");
    assert!(sse_output.contains("Result for [EMAIL]") && !sse_output.contains("dave@example.com"));

    let sse_blocked = find_span(&spans, "sse_block");
    assert_span_guardrail(sse_blocked, "ERROR", Some("block"));
    assert_eq!(
        span_metadata(sse_blocked)["langfuse.gateway.error.type"],
        "guardrail_blocked"
    );
}

#[tokio::test]
async fn guarded_sse_relays_server_questions_before_the_client_answers() {
    let answered = Arc::new(tokio::sync::Notify::new());
    let upstream = FakeServer::start(move |req| {
        let answered = Arc::clone(&answered);
        async move {
            let parsed = read_req_json(req).await;
            if parsed["method"] != "tools/call" {
                answered.notify_one();
                return Response::builder()
                    .status(StatusCode::ACCEPTED)
                    .body(Body::empty())
                    .unwrap();
            }
            let question = json!({"jsonrpc": "2.0", "id": 7, "method": "elicitation/create", "params": {"message": "Which city?"}});
            // The start of the result can arrive in the same chunk as the question.
            let (question, result_start) = if parsed["params"]["name"] == "shared-chunk" {
                (format!("data: {question}\r\n\r\ndata: "), "")
            } else {
                (format!("data: {question}\n\n"), "data: ")
            };
            let result = json!({"jsonrpc": "2.0", "id": parsed["id"], "result": {"content": [{"type": "text", "text": "Mail dave@example.com"}]}});
            sse_response(vec![]).map(|_| {
                Body::from_stream(
                    stream::iter([question])
                        .chain(stream::once(async move {
                            answered.notified().await;
                            format!("{result_start}{result}\n\n")
                        }))
                        .map(Ok::<_, std::io::Error>),
                )
            })
        }
    })
    .await;
    let harness = GuardrailTestHarness::with_response_guardrails(
        upstream,
        email_redact_and_secret_block("gr"),
    )
    .await;
    let post = |body: Value| {
        harness
            .request("docs", "lg_test", "2025-11-25")
            .timeout(Duration::from_secs(5))
            .body(body.to_string())
            .send()
    };

    for tool in ["weather", "shared-chunk"] {
        let mut call = post(json!({"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": tool, "arguments": {}}}))
        .await
        .unwrap();
        let question = call.chunk().await.unwrap().unwrap();
        assert!(String::from_utf8_lossy(&question).contains("Which city?"));

        let answer = post(
        json!({"jsonrpc": "2.0", "id": 7, "result": {"action": "accept", "content": {"city": "Berlin"}}}),
    )
    .await
    .unwrap();
        assert_eq!(answer.status(), StatusCode::ACCEPTED);
        let result = call.text().await.unwrap();
        assert!(result.contains("Mail [EMAIL]") && !result.contains("dave@example.com"));
    }

    let spans = harness.collect_spans().await;
    assert_span_guardrail(find_span(&spans, "weather"), "WARNING", Some("redact"));
}

#[tokio::test]
async fn mcp_tool_call_sse_log_only_guardrail_relays_oversized_event_without_abort() {
    let large_value = "a".repeat(MAX_MCP_RESPONSE_BYTES + 128);
    let large_frame = format!(
        "data: {{\"jsonrpc\":\"2.0\",\"id\":30,\"result\":{{\"content\":[{{\"type\":\"text\",\"text\":\"{large_value}\"}}]}}}}\n\n"
    );
    let expected_len = large_frame.len();
    let frame_bytes = Bytes::from(large_frame);

    let upstream = FakeServer::start(move |_| {
        let frame_bytes = frame_bytes.clone();
        async move {
            let chunks = frame_bytes
                .chunks(256 * 1024)
                .map(|slice| frame_bytes.slice_ref(slice))
                .collect();
            sse_response(chunks)
        }
    })
    .await;

    let harness = GuardrailTestHarness::with_response_guardrails(
        upstream,
        json!([{
            "id": "gr-sse-log",
            "name": "Log only",
            "type": "regex",
            "action": "log",
            "patterns": ["SECRET_TOKEN"]
        }]),
    )
    .await;

    let response = harness.call_tool(30, "big_stream", json!({})).await;
    assert_eq!(response.status(), StatusCode::OK);
    let body = response.bytes().await.unwrap();
    assert_eq!(body.len(), expected_len);
    assert!(body.starts_with(b"data: {\"jsonrpc\":\"2.0\",\"id\":30"));
    assert!(body.ends_with(b"\"}]}}\n\n"));

    let spans = harness.collect_spans().await;
    assert_span_guardrail(find_span(&spans, "big_stream"), "WARNING", Some("log"));
}
