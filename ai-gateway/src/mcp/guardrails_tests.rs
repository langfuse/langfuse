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
use tokio::{sync::Semaphore, time::Instant};

use super::proxy::MAX_MCP_RESPONSE_BYTES;
use super::sse::end_after_json_rpc_response;
use super::tests::{TestGateway, json_ok, mcp_resolve_payload, read_json, span_string_attr};
use crate::cpu::CpuWork;
use crate::guardrails::{Outcome, response::ResponseFormat};
use crate::providers::{
    GuardedStreamFailure, GuardedStreamOutcome, GuardedStreamParams, buffer_and_check_response,
};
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
async fn request_guardrails_scan_everything_sent_to_the_tool_server() {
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
        resolve_payload(
            upstream_url,
            &email_redact_and_secret_block("gr"),
            &json!([]),
        )
    })
    .await;
    let call = |params: Value| json!({"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": params});

    for params in [
        json!({"name": "lookup", "arguments": {"rows": [{"SECRET_TOKEN": 1}]}}),
        // Neither a key nor the tool name can be redacted, so a match blocks.
        json!({"name": "lookup", "arguments": {"bob@example.com": 1}}),
        json!({"name": "bob@example.com", "arguments": {}}),
        json!({"name": "lookup", "arguments": {"cards": [4_111_111_111_111_111_u64]}}),
        json!({"name": "lookup", "arguments": {}, "_meta": {"note": "SECRET_TOKEN"}}),
        json!({"name": "lookup", "arguments": {}, "requestState": {"note": "SECRET_TOKEN"}}),
        json!({"name": "lookup", "arguments": {}, "SECRET_TOKEN": 1}),
        // Form answers can have the fields of an image without being one.
        json!({"name": "lookup", "arguments": {}, "inputResponses": {
            "q": {"action": "accept", "content": {"type": "image", "data": "SECRET_TOKEN"}}
        }}),
    ] {
        let blocked = read_json(harness.post("docs", "lg_test", &call(params)).await).await;
        assert_blocked_rpc(&blocked, -32602, "guardrail_blocked");
    }

    let mut extra_member = call(json!({"name": "lookup", "arguments": {}}));
    extra_member["note"] = json!("SECRET_TOKEN");
    let blocked = read_json(harness.post("docs", "lg_test", &extra_member).await).await;
    assert_blocked_rpc(&blocked, -32602, "guardrail_blocked");

    let answer_with = |result: Value| {
        harness
            .request("docs", "lg_test", "2025-11-25")
            .body(json!({"jsonrpc": "2.0", "id": 7, "result": result}).to_string())
            .send()
    };
    let answer = |note: &str| answer_with(json!({"action": "accept", "content": {"note": note}}));
    let blocked = answer("SECRET_TOKEN").await.unwrap();
    assert_eq!(blocked.status(), StatusCode::BAD_REQUEST);
    assert_blocked_rpc(&read_json(blocked).await, -32602, "guardrail_blocked");
    // The server learns that its question failed, so the tool call does not hang.
    let failed = upstream_bodies.lock().unwrap().remove(0);
    assert_eq!(failed["id"], 7);
    assert!(failed["error"].is_object() && !failed.to_string().contains("SECRET_TOKEN"));

    answer("bob@example.com").await.unwrap();
    let state = "opaque bob@example.com";
    harness
        .post(
            "docs",
            "lg_test",
            &call(json!({
                "name": "lookup",
                "arguments": {},
                "inputResponses": {"q": {"action": "accept", "content": {"email": "bob@example.com"}}},
                "requestState": state
            })),
        )
        .await;
    {
        let bodies = upstream_bodies.lock().unwrap();
        assert_eq!(bodies[0]["result"]["content"]["note"], "[EMAIL]");
        let params = &bodies[1]["params"];
        assert_eq!(params["inputResponses"]["q"]["content"]["email"], "[EMAIL]");
        assert_eq!(params["requestState"], state);
    }

    // The base64 of images in answers to sampling questions reaches the server unchanged.
    let image = json!({"role": "assistant", "content": {"type": "image", "data": state, "mimeType": "image/png"}});
    answer_with(image.clone()).await.unwrap();
    harness
        .post(
            "docs",
            "lg_test",
            &call(json!({"name": "lookup", "arguments": {}, "inputResponses": {"q": image}})),
        )
        .await;
    {
        let bodies = upstream_bodies.lock().unwrap();
        assert_eq!(bodies[2]["result"], image);
        assert_eq!(bodies[3]["params"]["inputResponses"]["q"], image);
    }

    answer("nothing to find").await.unwrap();
    let spans = harness.collect_spans().await;
    let answers: Vec<_> = spans
        .iter()
        .filter(|span| span["name"] == "client/response")
        .collect();
    assert_eq!(answers.len(), 2);
    assert_span_guardrail(answers[0], "ERROR", Some("block"));
    assert_span_guardrail(answers[1], "WARNING", Some("redact"));
    for span in answers {
        assert!(span_string_attr(span, "langfuse.observation.input").is_none());
        assert!(span_string_attr(span, "langfuse.observation.output").is_none());
    }
}

#[tokio::test]
async fn guardrails_check_task_results_and_answers() {
    let upstream_params = Arc::new(Mutex::new(Vec::<Value>::new()));
    let params_clone = Arc::clone(&upstream_params);
    let upstream = FakeServer::start(move |req| {
        let upstream_params = Arc::clone(&params_clone);
        async move {
            let task_header = req.headers().get("mcp-name").cloned();
            let body = read_req_json(req).await;
            let task_id = body["params"]["taskId"].as_str().unwrap();
            if body["method"] != "tasks/result" {
                assert_eq!(task_header.unwrap(), task_id);
            }
            let text = match task_id {
                "secret" => "SECRET_TOKEN",
                "email" => "Mail bob@example.com",
                _ => "clean",
            };
            let tool_result = json!({"content": [
                {"type": "text", "text": text},
                {"type": "image", "data": "opaque bob@example.com", "mimeType": "image/png"}
            ]});
            let result = match body["method"].as_str().unwrap() {
                "tasks/get" => json!({
                    "resultType": "complete",
                    "taskId": task_id,
                    "status": "completed",
                    "ttlMs": null,
                    "result": tool_result
                }),
                "tasks/result" => tool_result,
                _ => json!({"resultType": "complete"}),
            };
            upstream_params.lock().unwrap().push(body["params"].clone());
            json_ok(&json!({"jsonrpc": "2.0", "id": body["id"], "result": result}))
        }
    })
    .await;
    let harness = GuardrailTestHarness::start(upstream, |upstream_url, _| {
        let rules = email_redact_and_secret_block("gr");
        resolve_payload(upstream_url, &rules, &rules)
    })
    .await;
    let send = async |version: &str, method: &str, params: Value| {
        let mut request = harness.request("docs", "lg_test", version);
        if version == "2026-07-28" {
            request = request.header("mcp-name", params["taskId"].as_str().unwrap());
        }
        let body = json!({"jsonrpc": "2.0", "id": 1, "method": method, "params": params});
        read_json(request.body(body.to_string()).send().await.unwrap()).await
    };

    for (version, method, tool_result) in [
        ("2026-07-28", "tasks/get", "/result/result"),
        ("2025-11-25", "tasks/result", "/result"),
    ] {
        send(version, method, json!({"taskId": "clean"})).await;
        let redacted = send(version, method, json!({"taskId": "email"})).await;
        let content = &redacted.pointer(tool_result).unwrap()["content"];
        assert_eq!(content[0]["text"], "Mail [EMAIL]");
        assert_eq!(content[1]["data"], "opaque bob@example.com");
        let blocked = send(version, method, json!({"taskId": "secret"})).await;
        assert_blocked_rpc(&blocked, -32602, "guardrail_blocked");
        assert_eq!(blocked["error"]["data"]["tool"], "");
    }

    let answer =
        |note: &str| json!({"taskId": "t1", "inputResponses": {"q": {"content": {"note": note}}}});
    upstream_params.lock().unwrap().clear();
    let blocked = send("2026-07-28", "tasks/update", answer("SECRET_TOKEN")).await;
    assert_blocked_rpc(&blocked, -32602, "guardrail_blocked");
    send("2026-07-28", "tasks/update", answer("bob@example.com")).await;
    assert_eq!(*upstream_params.lock().unwrap(), [answer("[EMAIL]")]);

    let spans = harness.collect_spans().await;
    for method in ["tasks/get", "tasks/result", "tasks/update"] {
        let recorded: Vec<_> = spans.iter().filter(|span| span["name"] == method).collect();
        assert_eq!(recorded.len(), 2, "{method} is traced only when matched");
        for span in recorded {
            assert!(span_string_attr(span, "langfuse.observation.input").is_none());
            assert!(span_string_attr(span, "langfuse.observation.output").is_none());
        }
    }
}

#[tokio::test]
async fn response_guardrails_scan_everything_except_opaque_data() {
    let upstream = FakeServer::start(|req| async move {
        let parsed = read_req_json(req).await;
        // Echoes the arguments as the tool result.
        json_ok(&json!({
            "jsonrpc": "2.0",
            "id": parsed["id"],
            "result": parsed["params"]["arguments"]
        }))
    })
    .await;
    let harness = GuardrailTestHarness::with_response_guardrails(
        upstream,
        email_redact_and_secret_block("gr"),
    )
    .await;

    for result in [
        json!({"content": [], "structuredContent": {"rows": [{"SECRET_TOKEN": 1}]}}),
        json!({"content": [], "_meta": {"note": "SECRET_TOKEN"}}),
        json!({"content": [], "structuredContent": {"card": 4_111_111_111_111_111_u64}}),
        json!({"content": [{"type": "resource_link", "name": "a", "uri": "file:///SECRET_TOKEN"}]}),
        json!({"content": [{"type": "resource", "resource": {"uri": "file:///SECRET_TOKEN", "text": "a"}}]}),
        json!({"content": [{"type": "image", "data": "aGk=", "mimeType": "image/png", "text": "SECRET_TOKEN"}]}),
        json!({"content": [{"type": "text", "text": "a", "data": "SECRET_TOKEN"}]}),
        json!({"content": [{"type": "SECRET_TOKEN"}]}),
        // Task IDs cannot be redacted: the client needs them to fetch the result.
        json!({"task": {"taskId": "bob@example.com", "status": "working"}}),
        json!({"resultType": "task", "taskId": "bob@example.com", "status": "working"}),
        json!({"content": [], "_meta": {"io.modelcontextprotocol/related-task": {"taskId": "bob@example.com"}}}),
        json!({"resultType": "input_required", "inputRequests": {"q": {"method": "elicitation/create", "params": {"message": "SECRET_TOKEN"}}}}),
        json!({"inputRequests": {"q": {"params": {"messages": [{"content": {"type": "text", "text": "a", "data": "SECRET_TOKEN"}}]}}}}),
        // Nor can the values that tell the client how to read a question.
        json!({"inputRequests": {"q": {"method": "bob@example.com"}}}),
        json!({"inputRequests": {"q": {"params": {"messages": [{"role": "bob@example.com"}]}}}}),
        json!({"inputRequests": {"q": {"params": {"messages": [{"role": "user", "content": {"type": "bob@example.com"}}]}}}}),
        json!({"inputRequests": {"q": {"params": {"messages": [{"role": "user", "content": {"type": "tool_result", "toolUseId": "bob@example.com", "content": []}}]}}}}),
    ] {
        let blocked = harness.call_tool_json(1, "echo", result).await;
        assert_blocked_rpc(&blocked, -32602, "guardrail_blocked");
    }

    let mut result = json!({
        "resultType": "input_required",
        "content": [
            {"type": "image", "data": "opaque bob@example.com", "mimeType": "image/png"},
            {"type": "audio", "data": "opaque bob@example.com", "mimeType": "audio/wav"},
            {"type": "resource", "resource": {"uri": "file:///a", "blob": "opaque bob@example.com"}}
        ],
        "inputRequests": {
            "q": {"method": "elicitation/create", "params": {"message": "Mail bob@example.com?"}},
            "s": {"method": "sampling/createMessage", "params": {"messages": [
                {"role": "user", "content": {"type": "audio", "data": "opaque bob@example.com", "mimeType": "audio/wav"}},
                {"role": "user", "content": [{"type": "tool_result", "toolUseId": "t", "content": [
                    {"type": "resource", "resource": {"uri": "file:///a", "blob": "opaque bob@example.com"}}
                ]}]}
            ]}}
        },
        "structuredContent": {"score": 0.411_111_111_111_111_1},
        "requestState": "opaque bob@example.com"
    });
    let redacted = harness.call_tool_json(2, "echo", result.clone()).await;
    result["inputRequests"]["q"]["params"]["message"] = json!("Mail [EMAIL]?");
    assert_eq!(redacted["result"], result);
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

#[tokio::test]
async fn guarded_sse_reports_missing_gateway_memory_as_busy() {
    let upstream = Response::new("data: {\"jsonrpc\":\"2.0\",\"id\":1,\"result\":{}}\n\n");
    let limited = end_after_json_rpc_response(
        upstream.into(),
        Some(json!(1)),
        Arc::new(Semaphore::new(1)),
        CpuWork::with_permits(1),
    );
    let outcome = buffer_and_check_response(
        limited,
        GuardedStreamParams {
            format: Some(ResponseFormat::Sse),
            max_bytes: MAX_MCP_RESPONSE_BYTES,
            response_guardrails: &[],
            memory_budget: &Arc::new(Semaphore::new(MAX_MCP_RESPONSE_BYTES)),
            deadline: Instant::now() + Duration::from_secs(5),
            stall_timeout: Duration::from_secs(5),
        },
        |_, _| async { Ok(Outcome::default()) },
    )
    .await;
    assert!(matches!(
        outcome,
        GuardedStreamOutcome::Failed {
            cause: GuardedStreamFailure::Busy,
            ..
        }
    ));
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
    let redacted_text = redacted_response.text().await.unwrap();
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
