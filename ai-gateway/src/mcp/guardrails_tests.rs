use std::{
    convert::Infallible,
    sync::{Arc, Mutex},
    time::Duration,
};

use axum::{
    body::{Body, Bytes},
    http::{HeaderMap, Response, StatusCode, header},
};
use futures_util::{Stream, StreamExt, stream};
use http_body_util::BodyExt;
use serde_json::{Value, json};
use tokio::time::Instant;

use super::proxy::MAX_MCP_RESPONSE_BYTES;
use super::tests::{TestGateway, json_ok, mcp_resolve_payload, read_json, span_string_attr};
use crate::test_support::{FakeServer, upload_json};

const MODERN: &str = "2026-07-28";
const LEGACY: &str = "2025-11-25";

#[tokio::test]
async fn tool_arguments_are_redacted_or_blocked_and_nothing_else_is_checked() {
    let harness = Harness::start(rules("request"), |_| {
        json_ok(&json!({"jsonrpc": "2.0", "id": 1, "result": {"content": []}}))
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

    harness.post(MODERN, &call).await;
    harness.post(LEGACY, &answer).await;
    let blocked = harness
        .call_tool("blocked", json!({"note": "bob@example.com SECRET_TOKEN"}))
        .await;
    assert_blocked(&read_json(blocked).await);

    call["params"]["arguments"]["rows"][0]["note"] = json!("[EMAIL]");
    assert_eq!(harness.upstream_bodies(), [call, answer]);

    let spans = harness.collect_spans().await;
    let redacted = assert_span(&spans, "SECRET_TOKEN", "WARNING", "redact");
    let input = span_string_attr(redacted, "langfuse.observation.input").unwrap();
    assert!(input.contains("[EMAIL]") && !input.contains("bob@example.com"));
    let blocked = assert_span(&spans, "blocked", "ERROR", "block");
    assert!(span_string_attr(blocked, "langfuse.observation.input").is_none());
    let metadata = span_metadata(blocked);
    assert_eq!(metadata["langfuse.gateway.guardrails.secret"], "block");
    assert_eq!(metadata["langfuse.gateway.error.origin"], "client");
    assert_eq!(metadata["langfuse.gateway.error.type"], "guardrail_blocked");
}

#[tokio::test]
async fn mirrored_param_headers_follow_redacted_arguments() {
    let harness = Harness::start(rules("request"), |_| {
        json_ok(&json!({"jsonrpc": "2.0", "id": 1, "result": {"content": []}}))
    })
    .await;

    let response = harness
        .request(MODERN)
        .header("mcp-param-email", "bob@example.com")
        .header(
            "mcp-param-city",
            "=?base64?WsO8cmljaCBib2JAZXhhbXBsZS5jb20=?=",
        )
        .header("mcp-param-amount", "20000000000000000000001")
        .header("mcp-param-smuggled", "eve@example.com")
        .body(r#"{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"lookup","arguments":{"email":"bob@example.com","nested":{"city":"Zürich bob@example.com"},"amount":20000000000000000000001}}}"#)
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);

    let requests = harness.upstream_requests.lock().unwrap();
    let headers = &requests[0].0;
    assert_eq!(headers["mcp-param-email"], "[EMAIL]");
    assert_eq!(headers["mcp-param-city"], "=?base64?WsO8cmljaCBbRU1BSUxd?=");
    assert_eq!(headers["mcp-param-amount"], "20000000000000000000001");
    assert!(!headers.contains_key("mcp-param-smuggled"));
}

#[tokio::test]
async fn tasks_are_refused_unless_response_guardrails_only_log() {
    let respond = |body: &Value| {
        json_ok(&json!({"jsonrpc": "2.0", "id": body["id"], "result": {"content": []}}))
    };
    let enforcing = Harness::start(rules("response"), respond).await;
    let mut guardrails = rules("request");
    guardrails.as_array_mut().unwrap().push(log_only_rule());
    let logging = Harness::start(guardrails, respond).await;

    for (method, params, is_refused) in [
        ("tasks/get", json!({"taskId": "t1"}), true),
        ("tasks/result", json!({"taskId": "t1"}), true),
        // Refused before the tool runs, since its result could never be fetched.
        (
            "tools/call",
            json!({"name": "lookup", "arguments": {}, "task": {}}),
            true,
        ),
        (
            "subscriptions/listen",
            json!({"notifications": {"taskIds": ["t1"]}}),
            true,
        ),
        ("tasks/cancel", json!({"taskId": "t1"}), false),
    ] {
        let body = json!({"jsonrpc": "2.0", "id": 1, "method": method, "params": params});
        let enforced = read_json(enforcing.post(LEGACY, &body).await).await;
        assert_eq!(enforced["error"]["code"] == -32601, is_refused, "{method}");
        let logged = read_json(logging.post(LEGACY, &body).await).await;
        assert!(logged["result"].is_object(), "{method}");
    }
}

#[tokio::test]
async fn json_responses_are_redacted_or_blocked() {
    // Echoes the arguments as the response.
    let harness = Harness::start(rules("response"), |body| {
        let mut response = body["params"]["arguments"].clone();
        response["jsonrpc"] = json!("2.0");
        response["id"] = body["id"].clone();
        json_ok(&response)
    })
    .await;
    let call = async |tool: &str, response: Value| {
        read_json(harness.call_tool(tool, response).await).await
    };

    for result in [
        json!({"content": [{"type": "text", "text": "SECRET_TOKEN"}]}),
        // Neither a key nor a number can be redacted, so a match blocks.
        json!({"content": [], "structuredContent": {"rows": [{"bob@example.com": 1}]}}),
        json!({"content": [], "structuredContent": {"card": 4_111_111_111_111_111_u64}}),
    ] {
        assert_blocked(&call("blocked", json!({"result": result})).await);
    }

    let mail = "Mail bob@example.com";
    let mut result = json!({
        "content": [
            {"type": "text", "text": mail},
            {"type": "image", "data": mail, "mimeType": "image/png"},
            {"type": "resource", "resource": {"uri": "file:///bob@example.com", "text": mail}}
        ],
        "structuredContent": {"score": 0.411_111_111_111_111_1, "owner": mail},
        "inputRequests": {"q": {"params": {"message": mail}}},
        "_meta": {"note": mail}
    });
    let redacted = call("redacted", json!({"result": result.clone()})).await;
    result["content"][0]["text"] = json!("Mail [EMAIL]");
    result["content"][2]["resource"]["text"] = json!("Mail [EMAIL]");
    result["structuredContent"]["owner"] = json!("Mail [EMAIL]");
    assert_eq!(redacted["result"], result);

    let error = json!({"error": {"code": -32000, "message": mail}});
    let failed = call("failed", error).await;
    assert_eq!(failed["error"]["message"], "Mail [EMAIL]");

    let spans = harness.collect_spans().await;
    let redacted = assert_span(&spans, "redacted", "WARNING", "redact");
    // The arguments went upstream unchanged, so the trace keeps them.
    assert!(span_string_attr(redacted, "langfuse.observation.input").is_some());
    let output = span_string_attr(redacted, "langfuse.observation.output").unwrap();
    assert!(output.contains("Mail [EMAIL]"));
    let blocked = assert_span(&spans, "blocked", "ERROR", "block");
    assert!(span_string_attr(blocked, "langfuse.observation.output").is_none());
}

#[tokio::test]
async fn compressed_responses_are_refused_because_they_cannot_be_checked() {
    let harness = Harness::start(rules("response"), |_| {
        Response::builder()
            .header(header::CONTENT_TYPE, "application/json")
            .header(header::CONTENT_ENCODING, "gzip")
            .body(Body::from("not-identity-bytes"))
            .unwrap()
    })
    .await;

    let refused = read_json(harness.call_tool("compressed", json!({})).await).await;
    assert_eq!(refused["error"]["code"], -32603);
    assert_eq!(
        refused["error"]["data"]["code"],
        "guardrail_evaluation_failed"
    );
}

#[tokio::test]
async fn streams_relay_server_questions_and_redact_or_block_the_result() {
    let answered = Arc::new(tokio::sync::Notify::new());
    let harness = Harness::start(rules("response"), move |body| {
        if body["method"] != "tools/call" {
            answered.notify_one();
            return Response::builder()
                .status(StatusCode::ACCEPTED)
                .body(Body::empty())
                .unwrap();
        }
        let question = json!({"jsonrpc": "2.0", "id": 7, "method": "elicitation/create", "params": {"message": "Is it dave@example.com?"}});
        let is_redacted = body["params"]["name"] == "redacted";
        let text = if is_redacted { "Mail dave@example.com" } else { "SECRET_TOKEN" };
        let result = json!({"jsonrpc": "2.0", "id": body["id"], "result": {"content": [{"type": "text", "text": text}]}});
        // The start of the result can arrive in the same chunk as the question.
        let (first, rest) = if is_redacted {
            (
                format!("\u{feff}data: {question}\r\n\r\nid: r-1\r\ndata: "),
                format!("{result}\n\n"),
            )
        } else {
            (
                format!("id: p-0\ndata:\n\ndata: {question}\n\n"),
                format!("data: {result}\n\n"),
            )
        };
        let answered = Arc::clone(&answered);
        sse_response(
            stream::iter([Bytes::from(first)])
                .chain(stream::once(async move {
                    answered.notified().await;
                    Bytes::from(rest)
                }))
                // Some MCP servers keep the stream open after the result.
                .chain(stream::pending()),
        )
    })
    .await;
    let answer = json!({"jsonrpc": "2.0", "id": 7, "result": {"action": "accept", "content": {"city": "Berlin"}}});

    for (tool, end) in [("redacted", "[EMAIL]"), ("blocked", "guardrail_blocked")] {
        let mut response = harness.call_tool(tool, json!({})).await;
        read_until(&mut response, "Is it dave@example.com?").await;
        let accepted = harness.post(LEGACY, &answer).await;
        assert_eq!(accepted.status(), StatusCode::ACCEPTED);
        let result = read_until(&mut response, end).await;
        assert!(!result.contains("dave@example.com") && !result.contains("SECRET_TOKEN"));
        assert_eq!(result.contains("id: r-1"), tool == "redacted");
        if tool == "blocked" {
            assert!(response.chunk().await.unwrap().is_none());
        }
    }

    let spans = harness.collect_spans().await;
    let redacted = assert_span(&spans, "redacted", "WARNING", "redact");
    let output = span_string_attr(redacted, "langfuse.observation.output").unwrap();
    assert!(output.contains("Mail [EMAIL]"));
    assert_span(&spans, "blocked", "ERROR", "block");
}

#[tokio::test]
async fn log_only_guardrails_relay_stream_events_too_large_to_check() {
    let text = "a".repeat(MAX_MCP_RESPONSE_BYTES + 128);
    let result =
        json!({"jsonrpc": "2.0", "id": 1, "result": {"content": [{"type": "text", "text": text}]}});
    let event = Bytes::from(format!("data: {result}\n\n"));
    let upstream_event = event.clone();
    let harness = Harness::start(json!([log_only_rule()]), move |_| {
        sse_response(stream::iter([upstream_event.clone()]))
    })
    .await;

    let response = harness.call_tool("large", json!({})).await;
    assert_eq!(response.bytes().await.unwrap(), event);
    assert_span(&harness.collect_spans().await, "large", "WARNING", "log");
}

fn rules(runs_on: &str) -> Value {
    json!([
        {"id": "card", "runs_on": [runs_on], "name": "Redact card", "type": "regex", "action": "redact",
         "redaction_label": "[CARD]", "patterns": [r"\b4\d{15}\b"]},
        {"id": "email", "runs_on": [runs_on], "name": "Redact email", "type": "regex", "action": "redact",
         "redaction_label": "[EMAIL]", "patterns": [r"\b\w+@example\.com\b"]},
        {"id": "secret", "runs_on": [runs_on], "name": "Block secret", "type": "regex", "action": "block",
         "patterns": ["SECRET_TOKEN"]}
    ])
}

fn log_only_rule() -> Value {
    json!({"id": "log", "runs_on": ["response"], "name": "Log secret", "type": "regex", "action": "log", "patterns": ["SECRET_TOKEN"]})
}

/// A gateway with fixed guardrails in front of an MCP server that records its requests.
struct Harness {
    _upstream: FakeServer,
    _web: FakeServer,
    gateway: TestGateway,
    client: reqwest::Client,
    upstream_requests: Arc<Mutex<Vec<(HeaderMap, Value)>>>,
    uploaded_spans: Arc<Mutex<Vec<Value>>>,
}

impl Harness {
    async fn start(
        guardrails: Value,
        respond: impl Fn(&Value) -> Response<Body> + Send + Sync + 'static,
    ) -> Self {
        let upstream_requests = Arc::new(Mutex::new(Vec::new()));
        let requests = Arc::clone(&upstream_requests);
        let respond = Arc::new(respond);
        let upstream = FakeServer::start(move |req| {
            let requests = Arc::clone(&requests);
            let respond = Arc::clone(&respond);
            async move {
                let (parts, body) = req.into_parts();
                let bytes = body.collect().await.unwrap().to_bytes();
                let body = serde_json::from_slice(&bytes).unwrap();
                let response = respond(&body);
                requests.lock().unwrap().push((parts.headers, body));
                response
            }
        })
        .await;

        let mut resolved = mcp_resolve_payload(&upstream.url, &[], "full");
        resolved["attribution"]["user_groups"] = json!([]);
        resolved["guardrails"] = guardrails;
        let uploaded_spans = Arc::new(Mutex::new(Vec::new()));
        let spans = Arc::clone(&uploaded_spans);
        let web = FakeServer::start(move |req| {
            let spans = Arc::clone(&spans);
            let resolved = resolved.clone();
            async move {
                if req.uri().path() == "/api/public/otel/v1/traces" {
                    let bytes = req.into_body().collect().await.unwrap().to_bytes();
                    spans.lock().unwrap().push(upload_json(&bytes));
                }
                json_ok(&resolved)
            }
        })
        .await;

        Self {
            gateway: TestGateway::start(&web.url).await,
            _upstream: upstream,
            _web: web,
            client: reqwest::Client::new(),
            upstream_requests,
            uploaded_spans,
        }
    }

    fn request(&self, version: &str) -> reqwest::RequestBuilder {
        self.client
            .post(format!("{}/mcp/docs", self.gateway.url))
            .timeout(Duration::from_secs(10))
            .header(header::CONTENT_TYPE, "application/json")
            .header("x-api-key", "lg_test")
            .header("mcp-protocol-version", version)
    }

    async fn post(&self, version: &str, body: &Value) -> reqwest::Response {
        let request = self.request(version).body(body.to_string());
        request.send().await.unwrap()
    }

    async fn call_tool(&self, name: &str, arguments: Value) -> reqwest::Response {
        let params = json!({"name": name, "arguments": arguments});
        let body = json!({"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": params});
        self.post(LEGACY, &body).await
    }

    fn upstream_bodies(&self) -> Vec<Value> {
        let requests = self.upstream_requests.lock().unwrap();
        requests.iter().map(|(_, body)| body.clone()).collect()
    }

    async fn collect_spans(&self) -> Vec<Value> {
        let telemetry = self.gateway.telemetry.as_ref().unwrap();
        telemetry
            .shutdown(Instant::now() + Duration::from_secs(2))
            .await;
        let batches = self.uploaded_spans.lock().unwrap();
        batches
            .iter()
            .flat_map(|batch| {
                batch["resourceSpans"][0]["scopeSpans"][0]["spans"]
                    .as_array()
                    .unwrap()
                    .clone()
            })
            .collect()
    }
}

fn sse_response(events: impl Stream<Item = Bytes> + Send + 'static) -> Response<Body> {
    Response::builder()
        .header(header::CONTENT_TYPE, "text/event-stream")
        .body(Body::from_stream(events.map(Ok::<_, Infallible>)))
        .unwrap()
}

/// Reads until the stream contains `end`, without waiting for it to close.
async fn read_until(response: &mut reqwest::Response, end: &str) -> String {
    let mut text = String::new();
    while !text.contains(end) {
        let chunk = response.chunk().await.unwrap().expect("stream ended early");
        text.push_str(std::str::from_utf8(&chunk).unwrap());
    }
    text
}

fn assert_blocked(body: &Value) {
    assert_eq!(body["error"]["code"], -32602);
    assert_eq!(body["error"]["data"]["code"], "guardrail_blocked");
}

fn span_metadata(span: &Value) -> Value {
    serde_json::from_str(span_string_attr(span, "langfuse.observation.metadata").unwrap()).unwrap()
}

fn assert_span<'a>(spans: &'a [Value], name: &str, level: &str, outcome: &str) -> &'a Value {
    let span = spans.iter().find(|span| span["name"] == name).unwrap();
    assert_eq!(
        span_string_attr(span, "langfuse.observation.level"),
        Some(level)
    );
    assert_eq!(
        span_metadata(span)["langfuse.gateway.guardrails.outcome"],
        outcome
    );
    span
}
