use super::*;
use crate::config::ExecutionLimits;
use crate::test_support::{
    FakeServer, ingestion_token, resolved_custom_base_url_context, resolved_request_context,
    resolved_request_context_for,
};
use crate::{resolution::ControlPlaneConfig, telemetry::Telemetry};
use axum::{
    body::to_bytes,
    http::{HeaderName, StatusCode},
};
use futures_util::{StreamExt, stream};
use serde_json::{Value, json};
use std::{convert::Infallible, future::pending, sync::Arc};
use tokio::sync::Notify;

fn provider(server: &FakeServer) -> ProviderTransport {
    ProviderTransport::for_test(format!("{}/v1", server.url), ProviderLimits::default())
}

/// Consumed as generation context; never forwarded upstream.
const CALLER_CONTEXT_HEADERS: [(&str, &str); 9] = [
    (
        "traceparent",
        "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01",
    ),
    ("tracestate", "caller=private"),
    ("baggage", "langfuse_user_id=private"),
    ("langfuse-trace-name", "private-trace"),
    ("langfuse-session-id", "private-session"),
    ("langfuse-user-id", "private-user"),
    ("langfuse-environment", "private-environment"),
    ("langfuse-tags", "private-tag"),
    ("langfuse-metadata", "private:value"),
];

fn rewrite_body(
    body: Bytes,
    model_range: Range<usize>,
    provider_model: &str,
) -> Result<Bytes, ProviderError> {
    let (prefix, suffix, _) = forward::split_upstream_body(
        Route::OpenAiResponses,
        body,
        model_range,
        false,
        &StreamOptions::default(),
        Vec::new(),
    )?;
    let model = serde_json::to_vec(provider_model).map_err(|_| ProviderError::Configuration)?;
    Ok(Bytes::from(
        [prefix.as_ref(), model.as_slice(), suffix.as_ref()].concat(),
    ))
}

#[test]
fn model_rewrite_changes_only_the_top_level_model_bytes() {
    let original = Bytes::from_static(
        br#"{ "z": {"second":2, "first":1}, "model" : "connection:model", "number": 1.0e2, "escaped":"\u00e9" }"#,
    );
    let expected = Bytes::from_static(
        br#"{ "z": {"second":2, "first":1}, "model" : "provider-model", "number": 1.0e2, "escaped":"\u00e9" }"#,
    );
    let model_range = model_range(&original).unwrap();
    assert_eq!(
        rewrite_body(original, model_range, "provider-model").unwrap(),
        expected
    );
}

#[test]
fn model_rewrite_fails_closed_for_an_invalid_model_range() {
    let missing = Bytes::from_static(br#"{"input":{"model":"nested-model"}}"#);
    assert!(matches!(
        rewrite_body(missing, 100..110, "provider-model"),
        Err(ProviderError::Configuration)
    ));
}

#[tokio::test]
async fn invalid_model_rewrite_never_reaches_the_provider() {
    let upstream = FakeServer::start(|_| async { Response::new(Body::empty()) }).await;
    let relay = provider(&upstream);
    let result = relay
        .forward_route(
            ForwardRequest {
                permit: relay.admit(None),
                context: resolved_request_context("provider-secret").await,
                headers: &HeaderMap::new(),
                request: RequestBody {
                    bytes: Bytes::from_static(br#"{"model":"requested"}"#),
                    model_range: 100..110,
                    streaming: true,
                    reservation: None,
                    parse_growth: None,
                    stream_options: StreamOptions::from_body(br#"{"model":"requested"}"#),
                },
                route: Route::OpenAiResponses,
                guardrails: None,
            },
            &mut RequestCorrelation::default(),
        )
        .await;

    assert!(matches!(
        result,
        Err(ForwardError::Provider(ProviderError::Configuration))
    ));
    assert_eq!(upstream.calls(), 0);
}

#[test]
fn tcp_keepalive_retries_cover_timeout_within_kernel_bounds() {
    assert_eq!(tcp_keepalive_retries(Duration::from_secs(600)), 38);
    assert_eq!(tcp_keepalive_retries(Duration::from_secs(605)), 39);
    assert_eq!(tcp_keepalive_retries(Duration::from_secs(60)), 2);
    assert_eq!(tcp_keepalive_retries(Duration::from_secs(1)), 1);
    assert_eq!(tcp_keepalive_retries(Duration::from_millis(30)), 1);
    assert_eq!(
        tcp_keepalive_retries(Duration::from_secs(u64::from(u32::MAX))),
        MAX_TCP_KEEPALIVE_RETRIES
    );
}

fn provider_with_policy(origin: String, policy: OutboundPolicy) -> ProviderTransport {
    let mut provider = ProviderTransport::with_limits(ProviderLimits::default(), policy).unwrap();
    provider.destinations.origin_override = Some(origin);
    provider
}

#[tokio::test]
async fn private_destinations_need_an_operator_exemption() {
    let upstream = FakeServer::start(|_| async { Response::new(Body::empty()) }).await;
    let port = upstream.url.rsplit(':').next().unwrap().to_owned();
    let send = |relay: ProviderTransport| async move {
        relay
            .forward(
                relay.admit(None),
                resolved_custom_base_url_context("https://llm-proxy.example/v1").await,
                &HeaderMap::new(),
                Bytes::from_static(br#"{"model":"requested"}"#),
            )
            .await
    };

    // A rejected destination records no generation, since nothing reached the provider.
    let sink = FakeServer::start(|_| async { Response::new(Body::from("{}")) }).await;
    let telemetry =
        Telemetry::for_test(&ControlPlaneConfig::new(&sink.url, "service-key").unwrap());
    for origin in [upstream.url.clone(), format!("http://localhost:{port}")] {
        let relay = provider_with_policy(origin, OutboundPolicy::default())
            .with_telemetry(telemetry.clone());
        let blocked = send(relay).await;
        assert!(matches!(blocked, Err(ProviderError::Configuration)));
    }
    telemetry
        .shutdown(Instant::now() + Duration::from_secs(1))
        .await;
    assert_eq!(upstream.calls(), 0);
    assert_eq!(sink.calls(), 0);

    // A whitelisted hostname goes through the resolver, which skips its address check.
    let exempt = OutboundPolicy {
        whitelisted_hosts: vec!["localhost".to_owned()],
        ..OutboundPolicy::default()
    };
    let response = send(provider_with_policy(
        format!("http://localhost:{port}"),
        exempt,
    ))
    .await
    .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(upstream.calls(), 1);

    // Official origins may resolve to private VPC-endpoint addresses, so they skip the address checks.
    let relay = provider_with_policy(upstream.url.clone(), OutboundPolicy::default());
    let response = relay
        .forward(
            relay.admit(None),
            resolved_request_context("provider-secret").await,
            &HeaderMap::new(),
            Bytes::from_static(br#"{"model":"requested"}"#),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(upstream.calls(), 2);

    // A configured allowlist still binds official origins.
    let proxy_only = OutboundPolicy {
        allowed_hosts: vec!["proxy.corp".to_owned()],
        ..OutboundPolicy::default()
    };
    let relay = provider_with_policy(upstream.url.clone(), proxy_only);
    let blocked = relay
        .forward(
            relay.admit(None),
            resolved_request_context("provider-secret").await,
            &HeaderMap::new(),
            Bytes::from_static(br#"{"model":"requested"}"#),
        )
        .await;
    assert!(matches!(blocked, Err(ProviderError::Configuration)));
    assert_eq!(upstream.calls(), 2);
}

#[tokio::test]
async fn custom_base_url_forwarding_sets_gateway_hop_header() {
    let hop_seen = Arc::new(std::sync::Mutex::new(Vec::<Option<String>>::new()));
    let recorded = hop_seen.clone();
    let hop_server = FakeServer::start(move |request| {
        let recorded = recorded.clone();
        async move {
            let value = request
                .headers()
                .get(crate::http::GATEWAY_HOP_HEADER)
                .and_then(|value| value.to_str().ok())
                .map(str::to_owned);
            recorded.lock().unwrap().push(value);
            Response::new(Body::empty())
        }
    })
    .await;
    let hop_port = hop_server.url.rsplit(':').next().unwrap().to_owned();
    let custom_relay = provider_with_policy(
        format!("http://localhost:{hop_port}"),
        OutboundPolicy {
            whitelisted_hosts: vec!["localhost".to_owned()],
            ..OutboundPolicy::default()
        },
    )
    .with_hop_token("fedcba9876543210");
    custom_relay
        .forward(
            custom_relay.admit(None),
            resolved_custom_base_url_context("https://llm-proxy.example/v1").await,
            &HeaderMap::new(),
            Bytes::from_static(br#"{"model":"requested"}"#),
        )
        .await
        .unwrap();
    let official_relay = provider_with_policy(hop_server.url.clone(), OutboundPolicy::default())
        .with_hop_token("fedcba9876543210");
    official_relay
        .forward(
            official_relay.admit(None),
            resolved_request_context("provider-secret").await,
            &HeaderMap::new(),
            Bytes::from_static(br#"{"model":"requested"}"#),
        )
        .await
        .unwrap();
    let mut chained_headers = HeaderMap::new();
    chained_headers.insert(
        axum::http::HeaderName::from_static(crate::http::GATEWAY_HOP_HEADER),
        HeaderValue::from_static("0123456789abcdef"),
    );
    custom_relay
        .forward(
            custom_relay.admit(None),
            resolved_custom_base_url_context("https://llm-proxy.example/v1").await,
            &chained_headers,
            Bytes::from_static(br#"{"model":"requested"}"#),
        )
        .await
        .unwrap();
    assert_eq!(
        *hop_seen.lock().unwrap(),
        vec![
            Some("fedcba9876543210".to_owned()),
            None,
            Some("0123456789abcdef,fedcba9876543210".to_owned())
        ]
    );
}

#[test]
fn model_rewrite_accepts_a_shorter_provider_model() {
    let original = Bytes::from_static(br#"{"model":"connection:model","input":"large"}"#);
    let model_range = model_range(&original).unwrap();
    assert_eq!(
        rewrite_body(original, model_range, "m").unwrap(),
        r#"{"model":"m","input":"large"}"#
    );
}

#[tokio::test]
async fn missing_provider_model_fails_resolution() {
    let web = FakeServer::start(|_| async {
        let bytes = to_bytes(
            crate::test_support::resolution_response("provider-secret").into_body(),
            4096,
        )
        .await
        .unwrap();
        let mut body: Value = serde_json::from_slice(&bytes).unwrap();
        body["connection"]
            .as_object_mut()
            .unwrap()
            .remove("provider_model");
        Response::new(Body::from(body.to_string()))
    })
    .await;
    let result = web
        .control_plane()
        .resolve(
            "gateway-secret",
            ApiFormat::OpenAiResponses,
            "Production key:gpt-4o",
            0,
            "test-request-id",
        )
        .await;

    assert!(matches!(
        result,
        Err(crate::resolution::ResolutionError::InvalidResponse)
    ));
}

#[tokio::test]
async fn rewrites_the_model_and_isolates_request_and_response_headers() {
    const REQUEST: &[u8] =
        br#"{ "model": "opaque", "future_field": {"model":"opaque","values":[true,3]} }"#;
    const UPSTREAM_REQUEST: &[u8] =
        br#"{ "model": "provider-model", "future_field": {"model":"opaque","values":[true,3]} }"#;
    const RESPONSE: &[u8] = b"\x1f\x8b\x08\x00opaque-encoded-response";
    let upstream = FakeServer::start(|request| async move {
        assert_eq!(request.uri(), "/v1/responses");
        assert_eq!(request.method(), "POST");
        assert_eq!(
            request.headers()[header::AUTHORIZATION],
            "Bearer provider-secret"
        );
        assert_eq!(request.headers()[header::CONTENT_TYPE], "application/json");
        assert_eq!(request.headers()[header::ACCEPT_ENCODING], "identity");
        assert_eq!(request.headers()["x-team"], "research");
        assert_eq!(
            request.headers()[header::CONTENT_LENGTH].to_str().unwrap(),
            UPSTREAM_REQUEST.len().to_string()
        );
        for name in [
            "cookie",
            "langfuse-gateway-authorization",
            "openai-organization",
            "openai-project",
            "x-api-key",
            "x-forwarded-host",
        ]
        .into_iter()
        .chain(CALLER_CONTEXT_HEADERS.map(|(name, _)| name))
        {
            assert!(!request.headers().contains_key(name), "forwarded {name}");
        }
        assert_eq!(
            to_bytes(request.into_body(), 1024).await.unwrap(),
            UPSTREAM_REQUEST
        );
        Response::builder()
            .status(201)
            .header("content-type", "application/json")
            .header("content-encoding", "gzip")
            .header("x-request-id", "request-123")
            .header("set-cookie", "private-cookie")
            .header("connection", "openai-version")
            .header("openai-version", "private-hop-value")
            .body(Body::from(RESPONSE))
            .unwrap()
    })
    .await;
    let relay = provider(&upstream);
    let mut headers = HeaderMap::new();
    for (name, value) in [
        ("authorization", "Bearer gateway-secret"),
        ("cookie", "session=secret"),
        ("langfuse-gateway-authorization", "service-signature"),
        ("openai-organization", "wrong-org"),
        ("openai-project", "wrong-project"),
        ("x-api-key", "wrong-key"),
        ("x-forwarded-host", "attacker.example"),
        ("content-type", "application/json"),
        ("accept-encoding", "gzip"),
        ("connection", "accept-encoding"),
    ]
    .into_iter()
    .chain(CALLER_CONTEXT_HEADERS)
    {
        headers.insert(
            axum::http::HeaderName::from_static(name),
            HeaderValue::from_static(value),
        );
    }
    let response = relay
        .forward(
            relay.admit(None),
            resolved_request_context("provider-secret").await,
            &headers,
            Bytes::from_static(REQUEST),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::CREATED);
    assert_eq!(response.headers()["content-encoding"], "gzip");
    assert_eq!(response.headers()["x-request-id"], "request-123");
    for name in [
        "set-cookie",
        "connection",
        "openai-version",
        "content-length",
        "transfer-encoding",
    ] {
        assert!(!response.headers().contains_key(name));
    }
    assert_eq!(
        to_bytes(response.into_body(), 1024).await.unwrap(),
        RESPONSE
    );
    assert_eq!(upstream.calls(), 1);
}

#[tokio::test]
async fn preserves_provider_failures_without_retries_or_redirects() {
    let target = FakeServer::start(|_| async { Response::new(Body::empty()) }).await;
    for status in [307, 429, 500, 503] {
        let location = target.url.clone();
        let upstream = FakeServer::start(move |_| {
            let location = location.clone();
            async move {
                Response::builder()
                    .status(status)
                    .header("location", location)
                    .header("retry-after", "7")
                    .body(Body::from("native-provider-body"))
                    .unwrap()
            }
        })
        .await;
        let relay = provider(&upstream);
        let response = relay
            .forward(
                relay.admit(None),
                resolved_request_context("provider-secret").await,
                &HeaderMap::new(),
                Bytes::from_static(br#"{"model":"requested"}"#),
            )
            .await
            .unwrap();
        assert_eq!(response.status().as_u16(), status);
        assert_eq!(response.headers()["retry-after"], "7");
        assert!(!response.headers().contains_key("location"));
        assert_eq!(
            to_bytes(response.into_body(), 1024).await.unwrap(),
            "native-provider-body"
        );
        assert_eq!(upstream.calls(), 1);
    }
    assert_eq!(target.calls(), 0);
}

#[tokio::test]
async fn streams_sse_incrementally() {
    let release = Arc::new(Notify::new());
    let upstream_release = release.clone();
    let upstream = FakeServer::start(move |_| {
        let release = upstream_release.clone();
        async move {
            let chunks = stream::once(async { Ok::<_, Infallible>("data: first\n\n") }).chain(
                stream::once(async move {
                    release.notified().await;
                    Ok("data: [DONE]\n\n")
                }),
            );
            Response::builder()
                .header("content-type", "text/event-stream")
                .body(Body::from_stream(chunks))
                .unwrap()
        }
    })
    .await;
    let relay = provider(&upstream);
    let response = relay
        .forward(
            relay.admit(None),
            resolved_request_context("provider-secret").await,
            &HeaderMap::new(),
            Bytes::from_static(br#"{"model":"requested"}"#),
        )
        .await
        .unwrap();
    assert_eq!(response.headers()["content-type"], "text/event-stream");
    let mut body = response.into_body().into_data_stream();
    assert_eq!(
        tokio::time::timeout(Duration::from_secs(1), body.next())
            .await
            .unwrap()
            .unwrap()
            .unwrap(),
        "data: first\n\n"
    );
    release.notify_one();
    let mut remaining = Vec::new();
    while let Some(chunk) = body.next().await {
        remaining.extend_from_slice(&chunk.unwrap());
    }
    assert_eq!(remaining, b"data: [DONE]\n\n");
}

#[tokio::test]
async fn simultaneous_requests_keep_provider_credentials_and_bodies_isolated() {
    let upstream = FakeServer::start(|request| async move {
        let authorization = request.headers()[header::AUTHORIZATION]
            .to_str()
            .unwrap()
            .to_owned();
        let body = to_bytes(request.into_body(), 1024).await.unwrap();
        Response::new(Body::from(format!(
            "{authorization}:{}",
            String::from_utf8(body.to_vec()).unwrap()
        )))
    })
    .await;
    let relay = provider(&upstream);
    let alice = resolved_request_context("alice-secret").await;
    let bob = resolved_request_context("bob-secret").await;
    let headers = HeaderMap::new();
    let (alice, bob) = tokio::join!(
        relay.forward(
            relay.admit(None),
            alice,
            &headers,
            Bytes::from_static(br#"{"model":"requested","owner":"alice"}"#)
        ),
        relay.forward(
            relay.admit(None),
            bob,
            &headers,
            Bytes::from_static(br#"{"model":"requested","owner":"bob"}"#)
        ),
    );
    assert_eq!(
        to_bytes(alice.unwrap().into_body(), 1024).await.unwrap(),
        r#"Bearer alice-secret:{"model":"provider-model","owner":"alice"}"#
    );
    assert_eq!(
        to_bytes(bob.unwrap().into_body(), 1024).await.unwrap(),
        r#"Bearer bob-secret:{"model":"provider-model","owner":"bob"}"#
    );
    assert_eq!(upstream.calls(), 2);
}

struct Dropped(Arc<Notify>);
impl Drop for Dropped {
    fn drop(&mut self) {
        self.0.notify_one();
    }
}

async fn stalled_provider(dropped: Arc<Notify>) -> FakeServer {
    FakeServer::start(move |_| {
        let guard = Dropped(dropped.clone());
        async move {
            let tail = stream::once(async move {
                let _guard = guard;
                pending::<Result<&str, Infallible>>().await
            });
            Response::new(Body::from_stream(
                stream::once(async { Ok::<_, Infallible>("first") }).chain(tail),
            ))
        }
    })
    .await
}

#[tokio::test]
async fn dropping_downstream_cancels_upstream() {
    let dropped = Arc::new(Notify::new());
    let upstream = stalled_provider(dropped.clone()).await;
    let relay = provider(&upstream);
    let response = relay
        .forward(
            relay.admit(None),
            resolved_request_context("provider-secret").await,
            &HeaderMap::new(),
            Bytes::from_static(br#"{"model":"requested"}"#),
        )
        .await
        .unwrap();
    let mut body = response.into_body().into_data_stream();
    assert_eq!(body.next().await.unwrap().unwrap(), "first");
    drop(body);
    tokio::time::timeout(Duration::from_secs(1), dropped.notified())
        .await
        .expect("upstream body should be dropped on cancellation");
}

#[tokio::test]
async fn deadlines_bound_headers_and_stalled_bodies_without_exposing_transport_details() {
    let upstream = FakeServer::start(|_| async {
        pending::<()>().await;
        Response::new(Body::empty())
    })
    .await;
    let relay = ProviderTransport::for_test(
        upstream.url.clone(),
        ProviderLimits {
            execution: ExecutionLimits {
                stall_timeout: Duration::from_millis(30),
                ..ExecutionLimits::default()
            },
        },
    );
    let response = relay
        .forward(
            relay.admit(None),
            resolved_request_context("provider-secret").await,
            &HeaderMap::new(),
            Bytes::from_static(br#"{"model":"requested"}"#),
        )
        .await;
    assert!(matches!(response, Err(ProviderError::Timeout)));

    let dropped = Arc::new(Notify::new());
    let upstream = stalled_provider(dropped.clone()).await;
    let relay = ProviderTransport::for_test(
        upstream.url.clone(),
        ProviderLimits {
            execution: ExecutionLimits {
                max_execution_time: Duration::from_millis(100),
                ..ExecutionLimits::default()
            },
        },
    );
    let context = resolved_request_context("provider-secret").await;
    let response = relay
        .forward(
            relay.admit(None),
            context,
            &HeaderMap::new(),
            Bytes::from_static(br#"{"model":"requested"}"#),
        )
        .await
        .unwrap();
    // The deadline must cancel upstream even when downstream does not poll its body.
    tokio::time::timeout(Duration::from_secs(1), dropped.notified())
        .await
        .expect("deadline must run without downstream polling");
    let error = to_bytes(response.into_body(), 1024).await.unwrap_err();
    assert!(!error.to_string().contains(&upstream.url));
    assert!(!error.to_string().contains("provider-secret"));
}

#[tokio::test]
async fn completed_json_and_sse_upload_once_without_waiting_for_ingestion() {
    use crate::{
        resolution::ControlPlaneConfig, telemetry::Telemetry,
        test_support::resolved_request_context_with_mode,
    };

    const JSON: &str = r#"{"id":"resp-1","model":"actual","status":"completed","output":[],"usage":{"input_tokens":2,"output_tokens":1,"total_tokens":3}}"#;
    const SSE: &str = "data: {\"type\":\"response.output_text.delta\",\"delta\":\"hello\"}\n\ndata: {\"type\":\"response.completed\",\"response\":{\"id\":\"resp-1\",\"model\":\"actual\",\"status\":\"completed\",\"output\":[],\"usage\":{\"input_tokens\":2,\"output_tokens\":1,\"total_tokens\":3}}}\n\n";
    for (content_type, native, sink_status, close_before_eof) in [
        ("application/json", JSON, 200, false),
        ("text/event-stream", SSE, 503, false),
        ("text/event-stream", SSE, 200, true),
    ] {
        let (sent, mut received) = tokio::sync::mpsc::channel(2);
        let release = Arc::new(Notify::new());
        let sink_release = release.clone();
        let sink = FakeServer::start(move |request| {
            let sent = sent.clone();
            let release = sink_release.clone();
            async move {
                let bytes = to_bytes(request.into_body(), 65536).await.unwrap();
                sent.send(crate::test_support::upload_json(&bytes))
                    .await
                    .unwrap();
                release.notified().await;
                Response::builder()
                    .status(sink_status)
                    .body(Body::from("{}"))
                    .unwrap()
            }
        })
        .await;
        let telemetry =
            Telemetry::for_test(&ControlPlaneConfig::new(&sink.url, "service-key").unwrap());
        let upstream = FakeServer::start(move |_| async move {
            let body = if close_before_eof {
                Body::from_stream(
                    stream::iter([Ok::<_, Infallible>(Bytes::from_static(native.as_bytes()))])
                        .chain(stream::pending()),
                )
            } else {
                Body::from(native)
            };
            Response::builder()
                .header("content-type", content_type)
                .header("x-request-id", "req-1")
                .body(body)
                .unwrap()
        })
        .await;
        let relay = provider(&upstream).with_telemetry(telemetry.clone());
        let headers = HeaderMap::from_iter([
            (
                axum::http::HeaderName::from_static("traceparent"),
                HeaderValue::from_static("00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-00"),
            ),
            (
                axum::http::HeaderName::from_static("tracestate"),
                HeaderValue::from_static("caller=state"),
            ),
            (
                axum::http::HeaderName::from_static("langfuse-user-id"),
                HeaderValue::from_static("caller-user"),
            ),
        ]);
        let response = relay
            .forward(
                relay.admit(None),
                resolved_request_context_with_mode("provider-secret", "full").await,
                &headers,
                Bytes::from_static(br#"{"model":"requested","input":"hello"}"#),
            )
            .await
            .unwrap();
        // Neither the last byte nor the provider permit waits for the sink response.
        let mut body = response.into_body().into_data_stream();
        let mut forwarded = Vec::new();
        while let Some(chunk) = tokio::time::timeout(Duration::from_secs(1), body.next())
            .await
            .unwrap()
        {
            forwarded.extend_from_slice(&chunk.unwrap());
            if close_before_eof && forwarded.len() == native.len() {
                break;
            }
        }
        drop(body);
        assert_eq!(forwarded, native.as_bytes());
        let payload = tokio::time::timeout(Duration::from_secs(1), received.recv())
            .await
            .unwrap()
            .unwrap();
        assert_completed_upload(&payload, content_type == "text/event-stream");
        release.notify_one();
        telemetry
            .shutdown(Instant::now() + Duration::from_secs(1))
            .await;
        assert!(received.try_recv().is_err());
        assert_eq!(sink.calls(), 1);
        assert_eq!(upstream.calls(), 1);
    }
}

#[tokio::test]
async fn ingestion_mode_none_relays_without_uploading() {
    use crate::{
        resolution::ControlPlaneConfig, telemetry::Telemetry,
        test_support::resolved_request_context_with_mode,
    };

    const JSON: &str = r#"{"id":"resp-1","model":"actual","status":"completed","output":[],"usage":{"input_tokens":2,"output_tokens":1,"total_tokens":3}}"#;
    let sink = FakeServer::start(|_| async { Response::new(Body::from("{}")) }).await;
    let telemetry =
        Telemetry::for_test(&ControlPlaneConfig::new(&sink.url, "service-key").unwrap());
    let upstream = FakeServer::start(|_| async {
        Response::builder()
            .header("content-type", "application/json")
            .body(Body::from(JSON))
            .unwrap()
    })
    .await;
    let relay = provider(&upstream).with_telemetry(telemetry.clone());
    let response = relay
        .forward(
            relay.admit(None),
            resolved_request_context_with_mode("provider-secret", "none").await,
            &HeaderMap::new(),
            Bytes::from_static(br#"{"model":"requested","input":"prompt-canary"}"#),
        )
        .await
        .unwrap();
    assert_eq!(to_bytes(response.into_body(), 4096).await.unwrap(), JSON);
    telemetry
        .shutdown(Instant::now() + Duration::from_secs(1))
        .await;
    assert_eq!(upstream.calls(), 1);
    assert_eq!(sink.calls(), 0);
}

#[tokio::test]
async fn cancelled_and_timed_out_executions_upload_after_provider_context_is_released() {
    use crate::{resolution::ControlPlaneConfig, telemetry::Telemetry};

    for cancelled in [true, false] {
        let (sent, mut received) = tokio::sync::mpsc::channel(2);
        let sink = FakeServer::start(move |request| {
            let sent = sent.clone();
            async move {
                assert_eq!(
                    request.headers()[header::AUTHORIZATION],
                    format!("Bearer {}", ingestion_token("org-1", "project-1")).as_str()
                );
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
        let dropped = Arc::new(Notify::new());
        let upstream = stalled_provider(dropped).await;
        let relay = ProviderTransport::for_test(
            upstream.url.clone(),
            ProviderLimits {
                execution: ExecutionLimits {
                    max_execution_time: Duration::from_millis(150),
                    ..ExecutionLimits::default()
                },
            },
        )
        .with_telemetry(telemetry.clone());
        let context = resolved_request_context("provider-secret").await;
        let response = relay
            .forward(
                relay.admit(None),
                context,
                &HeaderMap::new(),
                Bytes::from_static(br#"{"model":"requested","input":"prompt-canary"}"#),
            )
            .await
            .unwrap();
        let mut body = response.into_body().into_data_stream();
        assert_eq!(body.next().await.unwrap().unwrap(), "first");
        assert_eq!(sink.calls(), 0);
        if cancelled {
            drop(body);
        } else {
            assert!(body.next().await.unwrap().is_err());
            drop(body);
        }
        let payload = tokio::time::timeout(Duration::from_secs(1), received.recv())
            .await
            .unwrap()
            .unwrap();
        assert!(!payload.to_string().contains("prompt-canary"));
        let attrs = payload["resourceSpans"][0]["scopeSpans"][0]["spans"][0]["attributes"]
            .as_array()
            .unwrap();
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
            attrs
                .iter()
                .find(|a| a["key"] == "langfuse.observation.level")
                .unwrap()["value"]["stringValue"],
            if cancelled { "WARNING" } else { "ERROR" }
        );
        assert_eq!(
            attrs
                .iter()
                .find(|a| a["key"] == "langfuse.observation.model.name")
                .unwrap()["value"]["stringValue"],
            "provider-model"
        );
        assert_eq!(metadata["langfuse.gateway.response.status_code"], 200);
        assert!(metadata.get("relay_outcome").is_none());
        telemetry
            .shutdown(Instant::now() + Duration::from_secs(1))
            .await;
        assert!(received.try_recv().is_err());
        assert_eq!(sink.calls(), 1);
    }
}

#[tokio::test]
async fn compact_posts_compact_path_and_captures_ingestion() {
    use crate::{resolution::ControlPlaneConfig, telemetry::Telemetry};

    const COMPACT: &[u8] =
        br#"{"model":"gpt-4.1","input":[{"encrypted_content":"opaque-ciphertext"}]}"#;
    const UPSTREAM_COMPACT: &[u8] =
        br#"{"model":"provider-model","input":[{"encrypted_content":"opaque-ciphertext"}]}"#;
    const COMPACT_RESPONSE: &str =
        r#"{"id":"comp_1","output":[{"encrypted_content":"opaque-ciphertext"}]}"#;
    let (sent, mut received) = tokio::sync::mpsc::channel(2);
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
    let upstream = FakeServer::start(|request| async move {
        assert_eq!(request.uri(), "/v1/responses/compact");
        assert_eq!(request.method(), "POST");
        let body = to_bytes(request.into_body(), 4096).await.unwrap();
        assert_eq!(body, UPSTREAM_COMPACT);
        Response::builder()
            .header("content-type", "application/json")
            .body(Body::from(COMPACT_RESPONSE))
            .unwrap()
    })
    .await;
    let relay = provider(&upstream).with_telemetry(telemetry.clone());
    let compact = relay
        .forward_route(
            ForwardRequest {
                permit: relay.admit(None),
                context: resolved_request_context("provider-secret").await,
                headers: &HeaderMap::new(),
                request: RequestBody {
                    bytes: Bytes::from_static(COMPACT),
                    model_range: model_range(COMPACT).unwrap(),
                    streaming: true,
                    reservation: None,
                    parse_growth: None,
                    stream_options: StreamOptions::from_body(COMPACT),
                },
                route: Route::OpenAiResponsesCompact,
                guardrails: None,
            },
            &mut RequestCorrelation::default(),
        )
        .await
        .unwrap();
    assert_eq!(
        to_bytes(compact.into_body(), 4096).await.unwrap(),
        COMPACT_RESPONSE
    );
    let payload = tokio::time::timeout(Duration::from_secs(1), received.recv())
        .await
        .unwrap()
        .unwrap();
    assert_eq!(
        payload["resourceSpans"][0]["scopeSpans"][0]["spans"][0]["name"],
        "openai.responses"
    );
    assert!(received.try_recv().is_err());
    telemetry
        .shutdown(Instant::now() + Duration::from_secs(1))
        .await;
    assert_eq!(sink.calls(), 1);
    assert_eq!(upstream.calls(), 1);
}

#[tokio::test]
async fn decisions_records_questions_answers_and_usage() {
    use crate::{resolution::ControlPlaneConfig, telemetry::Telemetry};
    use serde_json::{Value, json};

    const DECISION: &[u8] = br#"{"model":"gpt-6-luna","input":"The sky is green.","questions":[{"type":"predicate","name":"false","instructions":"Is the statement false?"}],"prompt_cache_key":"cache-1"}"#;
    const DECISION_RESPONSE: &str = r#"{"model":"gpt-6-luna","answers":[{"type":"predicate","name":"false","probability":0.98}],"usage":{"input_tokens":40,"input_tokens_details":{"cached_tokens":0,"cache_write_tokens":0},"output_tokens":0,"output_tokens_details":{"reasoning_tokens":0},"total_tokens":40}}"#;
    let (sent, mut received) = tokio::sync::mpsc::channel(2);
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
    let upstream = FakeServer::start(|request| async move {
        assert_eq!(request.uri(), "/v1/decisions");
        Response::builder()
            .header("content-type", "application/json")
            .body(Body::from(DECISION_RESPONSE))
            .unwrap()
    })
    .await;
    let relay = provider(&upstream).with_telemetry(telemetry.clone());
    let response = relay
        .forward_route(
            ForwardRequest {
                permit: relay.admit(None),
                context: resolved_request_context_for(
                    ApiFormat::OpenAiDecisions,
                    "provider-secret",
                    "full",
                )
                .await,
                headers: &HeaderMap::new(),
                request: RequestBody {
                    bytes: Bytes::from_static(DECISION),
                    model_range: model_range(DECISION).unwrap(),
                    streaming: false,
                    reservation: None,
                    parse_growth: None,
                    stream_options: StreamOptions::from_body(DECISION),
                },
                route: Route::OpenAiDecisions,
                guardrails: None,
            },
            &mut RequestCorrelation::default(),
        )
        .await
        .unwrap();
    assert_eq!(
        to_bytes(response.into_body(), 4096).await.unwrap(),
        DECISION_RESPONSE
    );
    let payload = tokio::time::timeout(Duration::from_secs(1), received.recv())
        .await
        .unwrap()
        .unwrap();
    let span = &payload["resourceSpans"][0]["scopeSpans"][0]["spans"][0];
    assert_eq!(span["name"], "openai.decisions");
    let attribute = |key: &str| -> Value {
        let value = span["attributes"]
            .as_array()
            .unwrap()
            .iter()
            .find(|attribute| attribute["key"] == key)
            .unwrap()["value"]["stringValue"]
            .as_str()
            .unwrap();
        serde_json::from_str(value).unwrap_or_else(|_| json!(value))
    };
    assert_eq!(
        attribute("langfuse.observation.input"),
        json!({
            "input": "The sky is green.",
            "questions": [{"type": "predicate", "name": "false", "instructions": "Is the statement false?"}],
        })
    );
    assert_eq!(
        attribute("langfuse.observation.output"),
        json!([{"type": "predicate", "name": "false", "probability": 0.98}])
    );
    assert_eq!(
        attribute("langfuse.observation.usage_details"),
        json!({
            "input_tokens": 40, "output_tokens": 0, "total_tokens": 40,
            "input_tokens_details": {"cached_tokens": 0, "cache_write_tokens": 0},
            "output_tokens_details": {"reasoning_tokens": 0},
        })
    );
    assert_eq!(attribute("langfuse.observation.model.name"), "gpt-6-luna");
    telemetry
        .shutdown(Instant::now() + Duration::from_secs(1))
        .await;
}

#[tokio::test]
async fn embeddings_records_input_vector_summary_and_usage() {
    const EMBEDDING: &[u8] = br#"{"model":"text-embedding-3-small","input":["hello","world"],"dimensions":3,"user":"user-1"}"#;
    const EMBEDDING_RESPONSE: &str = r#"{"object":"list","data":[{"object":"embedding","index":0,"embedding":[0.1,0.2,0.3]},{"object":"embedding","index":1,"embedding":[0.4,0.5,0.6]}],"model":"text-embedding-3-small","usage":{"prompt_tokens":2,"total_tokens":2}}"#;
    let (sent, mut received) = tokio::sync::mpsc::channel(2);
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
    let upstream = FakeServer::start(|request| async move {
        assert_eq!(request.uri(), "/v1/embeddings");
        Response::builder()
            .header("content-type", "application/json")
            .body(Body::from(EMBEDDING_RESPONSE))
            .unwrap()
    })
    .await;
    let relay = provider(&upstream).with_telemetry(telemetry.clone());
    let response = relay
        .forward_route(
            ForwardRequest {
                permit: relay.admit(None),
                context: resolved_request_context_for(
                    ApiFormat::OpenAiEmbeddings,
                    "provider-secret",
                    "full",
                )
                .await,
                headers: &HeaderMap::new(),
                request: RequestBody {
                    bytes: Bytes::from_static(EMBEDDING),
                    model_range: model_range(EMBEDDING).unwrap(),
                    streaming: false,
                    reservation: None,
                    parse_growth: None,
                    stream_options: StreamOptions::from_body(EMBEDDING),
                },
                route: Route::OpenAiEmbeddings,
                guardrails: None,
            },
            &mut RequestCorrelation::default(),
        )
        .await
        .unwrap();
    assert_eq!(
        to_bytes(response.into_body(), 4096).await.unwrap(),
        EMBEDDING_RESPONSE
    );
    let payload = tokio::time::timeout(Duration::from_secs(1), received.recv())
        .await
        .unwrap()
        .unwrap();
    let span = &payload["resourceSpans"][0]["scopeSpans"][0]["spans"][0];
    assert_eq!(span["name"], "openai.embeddings");
    let attribute = |key: &str| -> Value {
        let value = span["attributes"]
            .as_array()
            .unwrap()
            .iter()
            .find(|attribute| attribute["key"] == key)
            .unwrap()["value"]["stringValue"]
            .as_str()
            .unwrap();
        serde_json::from_str(value).unwrap_or_else(|_| json!(value))
    };
    assert_eq!(attribute("langfuse.observation.type"), "embedding");
    assert_eq!(
        attribute("langfuse.observation.input"),
        json!(["hello", "world"])
    );
    assert_eq!(
        attribute("langfuse.observation.output"),
        json!({"dimensions": 3, "count": 2})
    );
    assert_eq!(
        attribute("langfuse.observation.usage_details"),
        json!({"input": 2})
    );
    assert_eq!(
        attribute("langfuse.observation.model.parameters"),
        json!({"dimensions": 3})
    );
    assert_eq!(
        attribute("langfuse.observation.model.name"),
        "text-embedding-3-small"
    );
    telemetry
        .shutdown(Instant::now() + Duration::from_secs(1))
        .await;
}

fn assert_completed_upload(payload: &Value, streaming: bool) {
    use serde_json::{Value, json};

    let generation = &payload["resourceSpans"][0]["scopeSpans"][0]["spans"][0];
    assert_eq!(generation["traceId"], "4bf92f3577b34da6a3ce929d0e0e4736");
    assert_eq!(generation["parentSpanId"], "00f067aa0ba902b7");
    assert_eq!(generation["traceState"], "caller=state");
    assert!(
        generation["attributes"]
            .as_array()
            .unwrap()
            .iter()
            .any(|attribute| {
                attribute["key"] == "user.id" && attribute["value"]["stringValue"] == "caller-user"
            })
    );
    let span = &payload["resourceSpans"][0]["scopeSpans"][0]["spans"][0];
    let attrs = span["attributes"].as_array().unwrap();
    assert!(attrs.iter().any(
        |a| a["key"] == "langfuse.observation.level" && a["value"]["stringValue"] == "DEFAULT"
    ));
    assert!(
        !attrs
            .iter()
            .any(|a| a["key"] == "langfuse.observation.status_message")
    );
    assert!(
        attrs
            .iter()
            .any(|a| a["key"] == "langfuse.observation.model.name"
                && a["value"]["stringValue"] == "actual")
    );
    assert_eq!(
        attrs
            .iter()
            .any(|a| a["key"] == "langfuse.observation.completion_start_time"),
        streaming,
    );
    let metadata: Value = serde_json::from_str(
        attrs
            .iter()
            .find(|a| a["key"] == "langfuse.observation.metadata")
            .unwrap()["value"]["stringValue"]
            .as_str()
            .unwrap(),
    )
    .unwrap();
    assert!(metadata.get("relay_outcome").is_none());
    assert!(metadata.get("native_usage").is_none());
    assert_eq!(metadata["langfuse.gateway.upstream.response.id"], "resp-1");
    assert_eq!(metadata["langfuse.gateway.upstream.request.id"], "req-1");
    assert!(metadata["langfuse.gateway.request.id"].is_string());
    assert!(metadata.get("langfuse.gateway.client.request.id").is_none());
    let usage: Value = serde_json::from_str(
        attrs
            .iter()
            .find(|a| a["key"] == "langfuse.observation.usage_details")
            .unwrap()["value"]["stringValue"]
            .as_str()
            .unwrap(),
    )
    .unwrap();
    assert_eq!(
        usage,
        json!({"input_tokens":2,"output_tokens":1,"total_tokens":3})
    );
    for secret in [
        "provider-secret",
        "private-ingestion-token",
        "gateway-secret",
        "service-key",
    ] {
        assert!(!payload.to_string().contains(secret));
    }
}

async fn resolved_bedrock_sigv4_context() -> ResolvedRequestContext {
    let expires_at = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_secs()
        + 300;
    let body = json!({
        "version": 1,
        "connection": {
            "id": "connection-bedrock",
            "name": "Bedrock Role",
            "provider": "bedrock",
            "api_format": "openai.responses",
            "provider_model": "global.openai.gpt-5.4",
            "base_url": "https://bedrock-runtime.us-east-1.amazonaws.com/openai/v1",
            "auth": {
                "type": "aws-sigv4",
                "access_key_id": "ASIA-BEDROCK-KEY",
                "secret_access_key": "bedrock-secret-access-key",
                "session_token": "bedrock-session-token",
                "region": "us-east-1",
                "service": "bedrock"
            }
        },
        "attribution": {
            "organization_id": "org-1",
            "project_id": "project-1",
            "key_id": "key-1",
            "key_metadata": {},
            "provider_connection_id": "connection-bedrock"
        },
        "ingestion_mode": "usage",
        "ingestion": {
            "access_token": ingestion_token("org-1", "project-1"),
            "token_type": "Bearer",
            "expires_at": expires_at
        }
    });
    let web = FakeServer::start(move |_| {
        let body = body.clone();
        async move {
            Response::builder()
                .header("content-type", "application/json")
                .body(Body::from(body.to_string()))
                .unwrap()
        }
    })
    .await;
    web.control_plane()
        .resolve(
            "gateway-secret",
            ApiFormat::OpenAiResponses,
            "bedrock-prod:global.openai.gpt-5.4",
            0,
            "test-request-id",
        )
        .await
        .unwrap()
}

#[tokio::test]
async fn bedrock_sigv4_signs_the_rewritten_request_body_and_redacts_secrets() {
    use crate::{resolution::ControlPlaneConfig, telemetry::Telemetry};

    const REQUEST: &[u8] = br#"{"model":"bedrock-prod:global.openai.gpt-5.4","input":"hello"}"#;
    const UPSTREAM_REQUEST: &[u8] = br#"{"model":"global.openai.gpt-5.4","input":"hello"}"#;
    const RESPONSE_BODY: &str = r#"{"id":"resp-bedrock","model":"global.openai.gpt-5.4","status":"completed","output":[],"usage":{"input_tokens":3,"output_tokens":2,"total_tokens":5}}"#;

    let (sent, mut received) = tokio::sync::mpsc::channel(2);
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

    let upstream = FakeServer::start(|request| async move {
        assert_eq!(request.uri(), "/openai/v1/responses");
        assert_eq!(request.method(), "POST");
        let auth = request.headers()[header::AUTHORIZATION].to_str().unwrap();
        assert!(
            auth.starts_with("AWS4-HMAC-SHA256 Credential=ASIA-BEDROCK-KEY/"),
            "expected SigV4 authorization, got {auth}"
        );
        assert!(auth.contains("/us-east-1/bedrock/aws4_request"));
        assert!(auth.contains("x-amz-date"));
        assert!(auth.contains("x-amz-security-token"));
        assert!(request.headers().contains_key("x-amz-date"));
        assert_eq!(
            request.headers()["x-amz-security-token"],
            "bedrock-session-token"
        );
        assert!(!request.headers().contains_key("x-api-key"));
        assert_eq!(
            to_bytes(request.into_body(), 4096).await.unwrap(),
            UPSTREAM_REQUEST
        );
        Response::builder()
            .header("content-type", "application/json")
            .body(Body::from(RESPONSE_BODY))
            .unwrap()
    })
    .await;

    let relay = ProviderTransport::for_test(
        format!("{}/openai/v1", upstream.url),
        ProviderLimits::default(),
    )
    .with_telemetry(telemetry.clone());
    let response = relay
        .forward_route(
            ForwardRequest {
                permit: relay.admit(None),
                context: resolved_bedrock_sigv4_context().await,
                headers: &headers(&[("content-type", "application/json")]),
                request: RequestBody {
                    bytes: Bytes::from_static(REQUEST),
                    model_range: model_range(REQUEST).unwrap(),
                    streaming: false,
                    reservation: None,
                    parse_growth: None,
                    stream_options: StreamOptions::from_body(REQUEST),
                },
                route: Route::OpenAiResponses,
                guardrails: None,
            },
            &mut RequestCorrelation::default(),
        )
        .await
        .unwrap();

    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(
        to_bytes(response.into_body(), 4096).await.unwrap(),
        RESPONSE_BODY
    );
    let payload = tokio::time::timeout(Duration::from_secs(1), received.recv())
        .await
        .unwrap()
        .unwrap();
    for secret in [
        "ASIA-BEDROCK-KEY",
        "bedrock-secret-access-key",
        "bedrock-session-token",
    ] {
        assert!(!payload.to_string().contains(secret));
    }
    telemetry
        .shutdown(Instant::now() + Duration::from_secs(1))
        .await;
    assert_eq!(upstream.calls(), 1);
}

fn transport(server: &FakeServer) -> ProviderTransport {
    ProviderTransport::for_test(format!("{}/v1", server.url), ProviderLimits::default())
}

/// Headers the gateway consumes for attribution or that belong to the client
/// hop; none may reach the provider.
const CONSUMED_HEADERS: &[(&str, &str)] = &[
    ("x-claude-code-session-id", "session-1"),
    ("x-claude-code-agent-id", "agent-1"),
    ("cookie", "session=secret"),
    ("langfuse-gateway-authorization", "service-signature"),
    (
        "traceparent",
        "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01",
    ),
    ("baggage", "langfuse_user_id=private"),
    ("langfuse-session-id", "private-session"),
    ("x-forwarded-host", "attacker.example"),
    ("x-stainless-retry-count", "0"),
];

fn headers(pairs: &[(&'static str, &'static str)]) -> HeaderMap {
    let mut headers = HeaderMap::new();
    for (name, value) in pairs {
        headers.append(
            HeaderName::from_static(name),
            HeaderValue::from_static(value),
        );
    }
    headers
}

#[tokio::test]
async fn sends_the_x_api_key_credential_and_forwards_the_open_anthropic_header_family() {
    const REQUEST: &[u8] = br#"{"model":"claude-sonnet-4-5","system":[{"type":"text","text":"attribution","cache_control":{"type":"ephemeral"}}],"future_field":true}"#;
    const UPSTREAM_REQUEST: &[u8] = br#"{"model":"provider-model","system":[{"type":"text","text":"attribution","cache_control":{"type":"ephemeral"}}],"future_field":true}"#;
    let upstream = FakeServer::start(|request| async move {
        assert_eq!(request.uri(), "/v1/messages");
        assert_eq!(request.method(), "POST");
        assert_eq!(request.headers()["x-api-key"], "provider-secret");
        assert!(!request.headers().contains_key(header::AUTHORIZATION));
        assert_eq!(request.headers()["anthropic-version"], "2023-06-01");
        assert_eq!(
            request.headers()["anthropic-beta"],
            "interleaved-thinking-2025-05-14,context-1m-2025-08-07"
        );
        assert_eq!(request.headers()["anthropic-future-capability"], "on");
        assert_eq!(request.headers()[header::ACCEPT_ENCODING], "identity");
        for (name, _) in CONSUMED_HEADERS {
            assert!(!request.headers().contains_key(*name), "forwarded {name}");
        }
        assert_eq!(
            to_bytes(request.into_body(), 1024).await.unwrap(),
            UPSTREAM_REQUEST
        );
        Response::builder()
            .status(StatusCode::OK)
            .header("content-type", "application/json")
            .header("request-id", "req_123")
            .header("x-should-retry", "false")
            .header("anthropic-ratelimit-unified-status", "allowed")
            .header("anthropic-ratelimit-input-tokens-remaining", "1000")
            .header("anthropic-organization-id", "org_456")
            .header("retry-after", "7")
            .header("set-cookie", "private-cookie")
            .header("cf-ray", "edge-private")
            .body(Body::from(r#"{"type":"message","content":[]}"#))
            .unwrap()
    })
    .await;
    let relay = transport(&upstream);
    let context =
        resolved_request_context_for(ApiFormat::AnthropicMessages, "provider-secret", "usage")
            .await;
    let response = relay
        .forward_route(
            ForwardRequest {
                permit: relay.admit(None),
                context,
                headers: &headers(
                    &[
                        &[
                            ("x-api-key", "gateway-secret"),
                            ("authorization", "Bearer gateway-secret"),
                            ("anthropic-version", "2023-06-01"),
                            (
                                "anthropic-beta",
                                "interleaved-thinking-2025-05-14,context-1m-2025-08-07",
                            ),
                            ("anthropic-future-capability", "on"),
                            ("content-type", "application/json"),
                            ("accept-encoding", "gzip"),
                        ],
                        CONSUMED_HEADERS,
                    ]
                    .concat(),
                ),
                request: RequestBody {
                    bytes: Bytes::from_static(REQUEST),
                    model_range: model_range(REQUEST).unwrap(),
                    streaming: true,
                    reservation: None,
                    parse_growth: None,
                    stream_options: StreamOptions::from_body(REQUEST),
                },
                route: Route::AnthropicMessages,
                guardrails: None,
            },
            &mut RequestCorrelation::default(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let response_headers = response.headers().clone();
    for (name, value) in [
        ("request-id", "req_123"),
        ("x-should-retry", "false"),
        ("anthropic-ratelimit-unified-status", "allowed"),
        ("anthropic-ratelimit-input-tokens-remaining", "1000"),
        ("anthropic-organization-id", "org_456"),
        ("retry-after", "7"),
        ("content-type", "application/json"),
    ] {
        assert_eq!(response_headers[name], value, "missing {name}");
    }
    for name in ["set-cookie", "cf-ray"] {
        assert!(!response_headers.contains_key(name), "retained {name}");
    }
    assert_eq!(
        to_bytes(response.into_body(), 1024).await.unwrap(),
        r#"{"type":"message","content":[]}"#
    );
    assert_eq!(upstream.calls(), 1);
}

#[tokio::test]
async fn count_tokens_relays_the_body() {
    let upstream = FakeServer::start(|request| async move {
        assert_eq!(request.uri(), "/v1/messages/count_tokens");
        assert_eq!(request.method(), "POST");
        assert_eq!(
            to_bytes(request.into_body(), 1024).await.unwrap(),
            r#"{"model":"provider-model","messages":[]}"#
        );
        Response::builder()
            .header("content-type", "application/json")
            .body(Body::from(r#"{"input_tokens":42}"#))
            .unwrap()
    })
    .await;
    let relay = transport(&upstream);
    let context =
        resolved_request_context_for(ApiFormat::AnthropicMessages, "provider-secret", "usage")
            .await;
    let response = relay
        .forward_route(
            ForwardRequest {
                permit: relay.admit(None),
                context,
                headers: &headers(&[("content-type", "application/json")]),
                request: RequestBody {
                    bytes: Bytes::from_static(br#"{"model":"claude-sonnet-4-5","messages":[]}"#),
                    model_range: model_range(br#"{"model":"claude-sonnet-4-5","messages":[]}"#)
                        .unwrap(),
                    streaming: true,
                    reservation: None,
                    parse_growth: None,
                    stream_options: StreamOptions::from_body(
                        br#"{"model":"claude-sonnet-4-5","messages":[]}"#,
                    ),
                },
                route: Route::AnthropicCountTokens,
                guardrails: None,
            },
            &mut RequestCorrelation::default(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(
        to_bytes(response.into_body(), 1024).await.unwrap(),
        r#"{"input_tokens":42}"#
    );
    assert_eq!(upstream.calls(), 1);
}

const CHAT_CONTENT_CHUNK: &str = "data: {\"id\":\"chatcmpl-1\",\"object\":\"chat.completion.chunk\",\"model\":\"gpt-4.1-mini-2025-04-14\",\"choices\":[{\"index\":0,\"delta\":{\"role\":\"assistant\",\"content\":\"Hello\"},\"finish_reason\":\"stop\"}],\"usage\":null}\n\n";
const CHAT_USAGE_CHUNK: &str = "data: {\"id\":\"chatcmpl-1\",\"object\":\"chat.completion.chunk\",\"model\":\"gpt-4.1-mini-2025-04-14\",\"choices\":[],\"usage\":{\"prompt_tokens\":9,\"completion_tokens\":1,\"total_tokens\":10,\"prompt_tokens_details\":{\"cached_tokens\":4},\"completion_tokens_details\":{\"reasoning_tokens\":0}}}\n\n";
const CHAT_DONE: &str = "data: [DONE]\n\n";

/// Generation context headers in the shape SDK users send them.
const CHAT_CONTEXT_HEADERS: [(&str, &str); 8] = [
    (
        "traceparent",
        "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01",
    ),
    ("langfuse-user-id", "chat-user"),
    ("langfuse-session-id", "chat-session"),
    ("langfuse-trace-name", "chat-trace"),
    ("langfuse-environment", "staging"),
    ("langfuse-tags", "tag-a,tag-b"),
    ("langfuse-metadata", "team:search"),
    ("content-type", "application/json"),
];

#[tokio::test]
async fn chat_completions_streams_request_usage_and_relay_the_usage_chunk() {
    use crate::{resolution::ControlPlaneConfig, telemetry::Telemetry, test_support::upload_json};

    const UNREQUESTED: &str = r#"{"model":"gpt-4.1-mini","messages":[{"role":"user","content":"Say hello"}],"stream":true}"#;
    const REQUESTED: &str = r#"{"model":"gpt-4.1-mini","messages":[{"role":"user","content":"Say hello"}],"stream":true,"stream_options":{"include_usage":true}}"#;
    // Callers receive the usage chunk whether or not they asked for it.
    let relayed = [CHAT_CONTENT_CHUNK, CHAT_USAGE_CHUNK, CHAT_DONE].concat();
    for request in [UNREQUESTED, REQUESTED] {
        let (sent, mut received) = tokio::sync::mpsc::channel(2);
        let sink = FakeServer::start(move |request| {
            let sent = sent.clone();
            async move {
                let bytes = to_bytes(request.into_body(), 65536).await.unwrap();
                sent.send(upload_json(&bytes)).await.unwrap();
                Response::new(Body::from("{}"))
            }
        })
        .await;
        let telemetry =
            Telemetry::for_test(&ControlPlaneConfig::new(&sink.url, "service-key").unwrap());
        let upstream = FakeServer::start(move |request| async move {
            assert_eq!(request.uri(), "/v1/chat/completions");
            assert_eq!(
                request.headers()[header::AUTHORIZATION],
                "Bearer provider-secret"
            );
            for (name, _) in CHAT_CONTEXT_HEADERS {
                if name != "content-type" {
                    assert!(!request.headers().contains_key(name), "forwarded {name}");
                }
            }
            assert_eq!(
                to_bytes(request.into_body(), 4096).await.unwrap(),
                r#"{"model":"provider-model","messages":[{"role":"user","content":"Say hello"}],"stream":true,"stream_options":{"include_usage":true}}"#
            );
            // Arrive split mid-event, as a provider stream may.
            let native = [CHAT_CONTENT_CHUNK, CHAT_USAGE_CHUNK, CHAT_DONE].concat();
            let (head, tail) = native.split_at(CHAT_CONTENT_CHUNK.len() + 20);
            Response::builder()
                .header("content-type", "text/event-stream; charset=utf-8")
                .header("x-request-id", "req-chat")
                .body(Body::from_stream(stream::iter([
                    Ok::<_, Infallible>(head.to_owned()),
                    Ok(tail.to_owned()),
                ])))
                .unwrap()
        })
        .await;
        let relay = provider(&upstream).with_telemetry(telemetry.clone());
        let response = relay
            .forward_route(
                ForwardRequest {
                    permit: relay.admit(None),
                    context: resolved_request_context_for(
                        ApiFormat::OpenAiChatCompletions,
                        "provider-secret",
                        "full",
                    )
                    .await,
                    headers: &headers(
                        &[
                            CHAT_CONTEXT_HEADERS.as_slice(),
                            &[("authorization", "Bearer gateway-secret")],
                        ]
                        .concat(),
                    ),
                    request: RequestBody {
                        bytes: Bytes::from_static(request.as_bytes()),
                        model_range: model_range(request.as_bytes()).unwrap(),
                        streaming: true,
                        reservation: None,
                        parse_growth: None,
                        stream_options: StreamOptions::from_body(request.as_bytes()),
                    },
                    route: Route::OpenAiChatCompletions,
                    guardrails: None,
                },
                &mut RequestCorrelation::default(),
            )
            .await
            .unwrap();
        assert_eq!(response.headers()["x-request-id"], "req-chat");
        assert_eq!(
            to_bytes(response.into_body(), 65536).await.unwrap(),
            relayed
        );
        let payload = tokio::time::timeout(Duration::from_secs(5), received.recv())
            .await
            .unwrap()
            .unwrap();
        assert_chat_upload(&payload, request);
        telemetry
            .shutdown(Instant::now() + Duration::from_secs(1))
            .await;
    }
}

#[tokio::test]
async fn chat_completions_rewrite_non_streamed_models() {
    const JSON_REQUEST: &str = r#"{"model":"gpt-4.1-mini", "messages":[]}"#;
    let upstream = FakeServer::start(|request| async move {
        assert_eq!(
            to_bytes(request.into_body(), 4096).await.unwrap(),
            r#"{"model":"provider-model", "messages":[]}"#
        );
        Response::builder()
            .header("content-type", "application/json")
            .body(Body::from(r#"{"id":"chatcmpl-1","choices":[]}"#))
            .unwrap()
    })
    .await;
    let relay = transport(&upstream);
    let response = relay
        .forward_route(
            ForwardRequest {
                permit: relay.admit(None),
                context: resolved_request_context_for(
                    ApiFormat::OpenAiChatCompletions,
                    "provider-secret",
                    "usage",
                )
                .await,
                headers: &headers(&[("content-type", "application/json")]),
                request: RequestBody {
                    bytes: Bytes::from_static(JSON_REQUEST.as_bytes()),
                    model_range: model_range(JSON_REQUEST.as_bytes()).unwrap(),
                    streaming: false,
                    reservation: None,
                    parse_growth: None,
                    stream_options: StreamOptions::from_body(JSON_REQUEST.as_bytes()),
                },
                route: Route::OpenAiChatCompletions,
                guardrails: None,
            },
            &mut RequestCorrelation::default(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(
        to_bytes(response.into_body(), 4096).await.unwrap(),
        r#"{"id":"chatcmpl-1","choices":[]}"#
    );
    assert_eq!(upstream.calls(), 1);
}

fn assert_chat_upload(payload: &Value, request: &str) {
    use serde_json::{Value, json};

    let span = &payload["resourceSpans"][0]["scopeSpans"][0]["spans"][0];
    assert_eq!(span["name"], "openai.chat-completions");
    assert_eq!(span["traceId"], "4bf92f3577b34da6a3ce929d0e0e4736");
    assert_eq!(span["parentSpanId"], "00f067aa0ba902b7");
    let attribute = |key: &str| {
        let attribute = span["attributes"]
            .as_array()
            .unwrap()
            .iter()
            .find(|attribute| attribute["key"] == key)
            .unwrap_or_else(|| panic!("missing {key}"));
        attribute["value"]["stringValue"].clone()
    };
    let parsed =
        |key: &str| -> Value { serde_json::from_str(attribute(key).as_str().unwrap()).unwrap() };
    for (key, value) in [
        ("user.id", "chat-user"),
        ("session.id", "chat-session"),
        ("langfuse.trace.name", "chat-trace"),
        ("langfuse.environment", "staging"),
        ("langfuse.observation.level", "DEFAULT"),
        ("langfuse.observation.model.name", "gpt-4.1-mini-2025-04-14"),
    ] {
        assert_eq!(attribute(key), value, "{key}");
    }
    assert_eq!(parsed("langfuse.trace.tags"), json!(["tag-a", "tag-b"]));
    assert_eq!(
        parsed("langfuse.observation.usage_details"),
        json!({"prompt_tokens":9,"completion_tokens":1,"total_tokens":10,"prompt_tokens_details":{"cached_tokens":4},"completion_tokens_details":{"reasoning_tokens":0}})
    );
    // The recorded input is the caller's request, not the upstream rewrite.
    assert_eq!(
        parsed("langfuse.observation.input"),
        json!({"messages":[{"role":"user","content":"Say hello"}]})
    );
    assert_eq!(
        parsed("langfuse.observation.model.parameters").get("stream_options"),
        serde_json::from_str::<Value>(request)
            .unwrap()
            .get("stream_options")
    );
    assert_eq!(
        parsed("langfuse.observation.output"),
        json!({"choices":[{"index":0,"finish_reason":"stop","message":{"role":"assistant","content":"Hello"}}]})
    );
    attribute("langfuse.observation.completion_start_time");
    let metadata = parsed("langfuse.observation.metadata");
    assert_eq!(metadata["team"], "search");
    assert_eq!(
        metadata["langfuse.gateway.request.api_format"],
        "openai.chat-completions"
    );
    assert_eq!(
        metadata["langfuse.gateway.upstream.response.id"],
        "chatcmpl-1"
    );
    assert_eq!(metadata["langfuse.gateway.upstream.request.id"], "req-chat");
    for (key, value) in [
        ("langfuse.gateway.model.requested", json!("gpt-4.1-mini")),
        ("langfuse.gateway.model.upstream", json!("provider-model")),
        (
            "langfuse.gateway.model.response",
            json!("gpt-4.1-mini-2025-04-14"),
        ),
        ("langfuse.gateway.connection.name", json!("Production key")),
        ("langfuse.gateway.connection.provider", json!("openai")),
        ("langfuse.gateway.upstream.status_code", json!(200)),
        ("langfuse.gateway.request.body_bytes", json!(request.len())),
    ] {
        assert_eq!(metadata[key], value, "{key}");
    }
    assert!(metadata["langfuse.gateway.response.body_bytes"].as_u64() > Some(0));
    for secret in [
        "provider-secret",
        "gateway-secret",
        "private-ingestion-token",
    ] {
        assert!(!payload.to_string().contains(secret));
    }
}

async fn resolved_virtual_model_config_context(
    api_format: ApiFormat,
    steps: Value,
) -> ResolvedRequestContext {
    let expires_at = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_secs()
        + 300;
    let body = json!({
        "version": 2,
        "attribution": {
            "organization_id": "org-1",
            "project_id": "project-1",
            "key_id": "key-1",
            "key_metadata": {},
            "provider_connection_id": "conn-1"
        },
        "ingestion_mode": "usage",
        "ingestion": {
            "access_token": ingestion_token("org-1", "project-1"),
            "token_type": "Bearer",
            "expires_at": expires_at
        },
        "virtual_model": { "id": "vm-1", "slug": "coding" },
        "steps": steps
    });
    let web = FakeServer::start(move |_| {
        let body = body.clone();
        async move {
            Response::builder()
                .header("content-type", "application/json")
                .body(Body::from(body.to_string()))
                .unwrap()
        }
    })
    .await;
    web.control_plane()
        .resolve(
            "gateway-secret",
            api_format,
            "route:coding",
            0,
            "test-request-id",
        )
        .await
        .unwrap()
}

fn openai_configured_step(id: &str, model: &str, request_config: Option<Value>) -> Value {
    let mut target = json!({
        "connection": {
            "id": id,
            "name": id,
            "provider": "openai",
            "provider_model": model,
            "api_format": "openai.responses",
            "base_url": "https://api.openai.com/v1",
            "extra_headers": {},
            "auth": { "type": "Bearer", "token": format!("sk-{id}") }
        },
        "pricing": null,
        "weight": 100
    });
    if let Some(config) = request_config {
        target["request_config"] = config;
    }
    json!({ "strategy": "weighted", "targets": [target] })
}

fn anthropic_configured_step(id: &str, model: &str, request_config: Option<Value>) -> Value {
    let mut target = json!({
        "connection": {
            "id": id,
            "name": id,
            "provider": "anthropic",
            "provider_model": model,
            "api_format": "anthropic.messages",
            "base_url": "https://api.anthropic.com/v1",
            "extra_headers": {},
            "auth": { "type": "x-api-key", "header": "x-api-key", "value": format!("sk-ant-{id}") }
        },
        "pricing": null,
        "weight": 100
    });
    if let Some(config) = request_config {
        target["request_config"] = config;
    }
    json!({ "strategy": "weighted", "targets": [target] })
}

async fn forward_test_request(
    relay: &ProviderTransport,
    context: ResolvedRequestContext,
    route: Route,
    request_headers: &HeaderMap,
    request_bytes: &'static [u8],
    streaming: bool,
) -> Response<Body> {
    relay
        .forward_route(
            ForwardRequest {
                permit: relay.admit(None),
                context,
                headers: request_headers,
                request: RequestBody {
                    bytes: Bytes::from_static(request_bytes),
                    model_range: model_range(request_bytes).unwrap(),
                    streaming,
                    reservation: None,
                    parse_growth: None,
                    stream_options: StreamOptions::from_body(request_bytes),
                },
                route,
                guardrails: None,
            },
            &mut RequestCorrelation::default(),
        )
        .await
        .unwrap()
}

fn span_model_parameters_for_attempt(payload: &Value, routing_attempt: usize) -> Value {
    let needle = format!(r#""langfuse.gateway.routing.attempt":{routing_attempt}"#);
    let span = payload["resourceSpans"][0]["scopeSpans"][0]["spans"]
        .as_array()
        .unwrap()
        .iter()
        .find(|span| {
            span["attributes"].as_array().unwrap().iter().any(|attr| {
                attr["key"] == "langfuse.observation.metadata"
                    && attr["value"]["stringValue"]
                        .as_str()
                        .is_some_and(|meta| meta.contains(&needle))
            })
        })
        .expect("routing attempt span");
    span["attributes"]
        .as_array()
        .unwrap()
        .iter()
        .find(|attr| attr["key"] == "langfuse.observation.model.parameters")
        .map(|attr| serde_json::from_str(attr["value"]["stringValue"].as_str().unwrap()).unwrap())
        .unwrap()
}

#[tokio::test]
async fn virtual_model_config_applies_isolated_param_edits_and_updates_capture_parameters() {
    use std::sync::atomic::{AtomicUsize, Ordering};

    const REQUEST: &[u8] = br#"{"model":"route:coding","input":"hello","temperature":0.7,"service_tier":"default","thinking":{"type":"enabled","budget_tokens":2000}}"#;

    let call_count = Arc::new(AtomicUsize::new(0));
    let seen_bodies = Arc::new(tokio::sync::Mutex::new(Vec::<Value>::new()));
    let (sent, mut received) = tokio::sync::mpsc::channel(4);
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

    let upstream_calls = call_count.clone();
    let upstream_bodies = seen_bodies.clone();
    let upstream = FakeServer::start(move |request| {
        let upstream_calls = upstream_calls.clone();
        let upstream_bodies = upstream_bodies.clone();
        async move {
            let body = to_bytes(request.into_body(), 8192).await.unwrap();
            upstream_bodies
                .lock()
                .await
                .push(serde_json::from_slice(&body).unwrap());
            if upstream_calls.fetch_add(1, Ordering::SeqCst) == 0 {
                return Response::builder()
                    .status(StatusCode::TOO_MANY_REQUESTS)
                    .header("content-type", "application/json")
                    .body(Body::from(r#"{"error":"rate_limited"}"#))
                    .unwrap();
            }
            Response::builder()
                .header("content-type", "application/json")
                .body(Body::from(r#"{"id":"resp-2","model":"gpt-4.1","status":"completed","output":[],"usage":{"input_tokens":5,"output_tokens":3,"total_tokens":8}}"#))
                .unwrap()
        }
    })
    .await;

    let context = resolved_virtual_model_config_context(
        ApiFormat::OpenAiResponses,
        json!([
            openai_configured_step(
                "conn-1",
                "gpt-5",
                Some(json!({
                    "override_params": { "max_output_tokens": 4096, "service_tier": "priority", "instructions": "private system prompt" }
                })),
            ),
            openai_configured_step(
                "conn-2",
                "gpt-4.1",
                Some(json!({ "drop_params": ["thinking", "service_tier"] })),
            ),
        ]),
    )
    .await;

    let relay = provider(&upstream).with_telemetry(telemetry.clone());
    let response = forward_test_request(
        &relay,
        context,
        Route::OpenAiResponses,
        &headers(&[("content-type", "application/json")]),
        REQUEST,
        false,
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
    let _ = to_bytes(response.into_body(), 8192).await.unwrap();

    let bodies = seen_bodies.lock().await;
    assert_eq!(bodies.len(), 2);
    assert_eq!(bodies[0]["model"], "gpt-5");
    assert_eq!(bodies[0]["max_output_tokens"], 4096);
    assert_eq!(bodies[0]["temperature"], 0.7);
    assert_eq!(bodies[0]["service_tier"], "priority");
    assert!(bodies[0].get("thinking").is_some());
    assert_eq!(bodies[1]["model"], "gpt-4.1");
    assert!(bodies[1].get("max_output_tokens").is_none());
    assert!(bodies[1].get("service_tier").is_none());
    assert!(bodies[1].get("thinking").is_none());
    assert_eq!(bodies[1]["temperature"], 0.7);

    telemetry
        .shutdown(Instant::now() + Duration::from_secs(2))
        .await;
    let payload = tokio::time::timeout(Duration::from_secs(2), received.recv())
        .await
        .unwrap()
        .unwrap();
    let attempt_1_params = span_model_parameters_for_attempt(&payload, 1);
    assert_eq!(attempt_1_params["service_tier"], "priority");
    assert!(attempt_1_params.get("instructions").is_none());
    let model_params = span_model_parameters_for_attempt(&payload, 2);
    assert!(model_params.get("service_tier").is_none());
}

#[tokio::test]
async fn virtual_model_config_applies_header_overrides_before_bedrock_sigv4() {
    const REQUEST: &[u8] =
        br#"{"model":"route:coding","messages":[{"role":"user","content":"hi"}]}"#;

    let upstream = FakeServer::start(|request| async move {
        let auth = request.headers()[header::AUTHORIZATION].to_str().unwrap();
        assert!(auth.starts_with("AWS4-HMAC-SHA256 Credential=ASIA-BEDROCK-KEY/"));
        assert!(auth.contains("x-custom-tag"));
        assert!(!request.headers().contains_key("anthropic-beta"));
        assert!(!request.headers().contains_key("x-unlisted-caller"));
        assert_eq!(request.headers()["x-custom-tag"], "vm-header-value");
        Response::builder()
            .header("content-type", "application/json")
            .body(Body::from(r#"{"id":"msg_1","type":"message","role":"assistant","model":"claude-sonnet-4-6","content":[],"usage":{"input_tokens":1,"output_tokens":1}}"#))
            .unwrap()
    })
    .await;

    let context = resolved_virtual_model_config_context(
        ApiFormat::AnthropicMessages,
        json!([{
            "strategy": "weighted",
            "targets": [{
                "connection": {
                    "id": "conn-bedrock",
                    "name": "Bedrock",
                    "provider": "bedrock",
                    "provider_model": "us.anthropic.claude-sonnet-4-6",
                    "api_format": "anthropic.messages",
                    "base_url": "https://bedrock-runtime.us-east-1.amazonaws.com/anthropic/v1",
                    "extra_headers": {},
                    "auth": {
                        "type": "aws-sigv4",
                        "access_key_id": "ASIA-BEDROCK-KEY",
                        "secret_access_key": "bedrock-secret-access-key",
                        "session_token": "bedrock-session-token",
                        "region": "us-east-1",
                        "service": "bedrock"
                    }
                },
                "pricing": null,
                "weight": 100,
                "request_config": {
                    "headers": {
                        "set": { "x-custom-tag": "vm-header-value" },
                        "remove": ["anthropic-beta"]
                    }
                }
            }]
        }]),
    )
    .await;

    let relay = ProviderTransport::for_test(
        format!("{}/anthropic/v1", upstream.url),
        ProviderLimits::default(),
    );
    let response = forward_test_request(
        &relay,
        context,
        Route::AnthropicMessages,
        &headers(&[
            ("content-type", "application/json"),
            ("anthropic-beta", "context-1m-2025-08-07"),
            ("x-unlisted-caller", "should-drop"),
        ]),
        REQUEST,
        false,
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
}

#[tokio::test]
async fn virtual_model_config_retries_transient_errors_and_skips_same_target_retry_on_auth_error() {
    use std::sync::atomic::{AtomicUsize, Ordering};

    const REQUEST: &[u8] = br#"{"model":"route:coding","input":"hello"}"#;

    let calls = Arc::new(AtomicUsize::new(0));
    let upstream_calls = calls.clone();
    let upstream = FakeServer::start(move |request| {
        let upstream_calls = upstream_calls.clone();
        async move {
            let body = to_bytes(request.into_body(), 4096).await.unwrap();
            let parsed: Value = serde_json::from_slice(&body).unwrap();
            match upstream_calls.fetch_add(1, Ordering::SeqCst) {
                0 => {
                    assert_eq!(parsed["model"], "gpt-5");
                    Response::builder()
                        .status(StatusCode::TOO_MANY_REQUESTS)
                        .header("retry-after", "0")
                        .body(Body::from(r#"{"error":"rate_limited"}"#))
                        .unwrap()
                }
                1 => {
                    assert_eq!(parsed["model"], "gpt-5");
                    Response::builder()
                        .status(StatusCode::UNAUTHORIZED)
                        .body(Body::from(r#"{"error":"invalid_api_key"}"#))
                        .unwrap()
                }
                _ => {
                    assert_eq!(parsed["model"], "gpt-4.1");
                    Response::builder()
                        .status(StatusCode::OK)
                        .header("content-type", "application/json")
                        .body(Body::from(r#"{"id":"resp-ok","model":"gpt-4.1","status":"completed","output":[]}"#))
                        .unwrap()
                }
            }
        }
    })
    .await;

    let context = resolved_virtual_model_config_context(
        ApiFormat::OpenAiResponses,
        json!([
            openai_configured_step("conn-1", "gpt-5", Some(json!({ "retries": 2 }))),
            openai_configured_step("conn-2", "gpt-4.1", None),
        ]),
    )
    .await;

    let relay = provider(&upstream);
    let response = forward_test_request(
        &relay,
        context,
        Route::OpenAiResponses,
        &headers(&[("content-type", "application/json")]),
        REQUEST,
        false,
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(calls.load(Ordering::SeqCst), 3);
}

#[tokio::test]
async fn virtual_model_config_last_target_with_retries_returns_upstream_429_when_retry_exceeds_deadline()
 {
    const REQUEST: &[u8] = br#"{"model":"route:coding","input":"hello"}"#;

    let upstream = FakeServer::start(|request| async move {
        let _ = to_bytes(request.into_body(), 4096).await.unwrap();
        Response::builder()
            .status(StatusCode::TOO_MANY_REQUESTS)
            .header("retry-after", "5")
            .header("content-type", "application/json")
            .body(Body::from(r#"{"error":"rate_limited"}"#))
            .unwrap()
    })
    .await;

    let context = resolved_virtual_model_config_context(
        ApiFormat::OpenAiResponses,
        json!([openai_configured_step(
            "conn-1",
            "gpt-5",
            Some(json!({ "retries": 2 })),
        )]),
    )
    .await;

    // Execution deadline is 2s, shorter than the 5s Retry-After delay, so no
    // retry fits; the caller must receive the upstream 429, never a 503 config error.
    let limits = ProviderLimits {
        execution: ExecutionLimits {
            max_execution_time: Duration::from_secs(2),
            ..ExecutionLimits::default()
        },
    };
    let relay = ProviderTransport::for_test(format!("{}/v1", upstream.url), limits);
    let response = forward_test_request(
        &relay,
        context,
        Route::OpenAiResponses,
        &headers(&[("content-type", "application/json")]),
        REQUEST,
        false,
    )
    .await;
    assert_eq!(response.status(), StatusCode::TOO_MANY_REQUESTS);
    let body = to_bytes(response.into_body(), 4096).await.unwrap();
    assert_eq!(body.as_ref(), br#"{"error":"rate_limited"}"#);
}

#[tokio::test]
async fn virtual_model_config_streaming_timeout_cannot_exceed_configured_gateway_stall_timeout() {
    use std::sync::atomic::{AtomicUsize, Ordering};

    const REQUEST: &[u8] =
        br#"{"model":"route:coding","stream":true,"messages":[{"role":"user","content":"hi"}]}"#;

    let calls = Arc::new(AtomicUsize::new(0));
    let upstream_calls = calls.clone();
    let upstream = FakeServer::start(move |request| {
        let upstream_calls = upstream_calls.clone();
        async move {
            let _ = to_bytes(request.into_body(), 4096).await.unwrap();
            if upstream_calls.fetch_add(1, Ordering::SeqCst) == 0 {
                // Primary stalls before sending headers.
                pending::<()>().await;
            }
            Response::builder()
                .status(StatusCode::OK)
                .header("content-type", "text/event-stream")
                .body(Body::from(
                    "event: content_block_delta\ndata: {\"type\":\"content_block_delta\",\"index\":0,\"delta\":{\"type\":\"text_delta\",\"text\":\"ok\"}}\n\n",
                ))
                .unwrap()
        }
    })
    .await;

    // Target requests a 60s timeout, but the gateway is configured with a 150ms
    // stall_timeout; the gateway's configured timeout must win and fail over promptly.
    let context = resolved_virtual_model_config_context(
        ApiFormat::AnthropicMessages,
        json!([
            anthropic_configured_step(
                "conn-1",
                "claude-primary",
                Some(json!({ "timeout_ms": 60_000 }))
            ),
            anthropic_configured_step("conn-2", "claude-fallback", None),
        ]),
    )
    .await;

    let limits = ProviderLimits {
        execution: ExecutionLimits {
            max_execution_time: Duration::from_secs(10),
            stall_timeout: Duration::from_millis(150),
        },
    };
    let relay = ProviderTransport::for_test(format!("{}/v1", upstream.url), limits);
    let started = Instant::now();
    let response = forward_test_request(
        &relay,
        context,
        Route::AnthropicMessages,
        &headers(&[("content-type", "application/json")]),
        REQUEST,
        true,
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
    assert!(
        started.elapsed() < Duration::from_secs(2),
        "expected stall_timeout clamp, took {:?}",
        started.elapsed()
    );
    assert_eq!(calls.load(Ordering::SeqCst), 2);
}

async fn resolved_policy_limited_context(steps: Value) -> ResolvedRequestContext {
    let expires_at = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_secs()
        + 300;
    let body = json!({
        "version": 2,
        "attribution": {
            "organization_id": "org-1",
            "project_id": "project-1",
            "key_id": "key-1",
            "key_metadata": {},
            "provider_connection_id": "conn-1"
        },
        "ingestion_mode": "usage",
        "ingestion": {
            "access_token": ingestion_token("org-1", "project-1"),
            "token_type": "Bearer",
            "expires_at": expires_at
        },
        "request_limits": {
            "allow_fast_mode": false,
            "max_reasoning_level": "low"
        },
        "virtual_model": { "id": "vm-1", "slug": "coding" },
        "steps": steps
    });
    let web = FakeServer::start(move |_| {
        let body = body.clone();
        async move {
            Response::builder()
                .header("content-type", "application/json")
                .body(Body::from(body.to_string()))
                .unwrap()
        }
    })
    .await;
    web.control_plane()
        .resolve(
            "gateway-secret",
            ApiFormat::OpenAiResponses,
            "route:coding",
            0,
            "test-request-id",
        )
        .await
        .unwrap()
}

#[tokio::test]
async fn virtual_model_config_refuses_target_override_violating_request_policy_limits() {
    use std::sync::atomic::{AtomicUsize, Ordering};

    const REQUEST: &[u8] = br#"{"model":"route:coding","input":"hello"}"#;

    let calls = Arc::new(AtomicUsize::new(0));
    let upstream_calls = calls.clone();
    let upstream = FakeServer::start(move |_| {
        let upstream_calls = upstream_calls.clone();
        async move {
            upstream_calls.fetch_add(1, Ordering::SeqCst);
            Response::builder()
                .status(StatusCode::OK)
                .body(Body::empty())
                .unwrap()
        }
    })
    .await;

    let context = resolved_policy_limited_context(json!([openai_configured_step(
        "conn-1",
        "gpt-5",
        Some(json!({ "override_params": { "service_tier": "priority" } })),
    )]))
    .await;

    let relay = provider(&upstream);
    let result = relay
        .forward_route(
            ForwardRequest {
                permit: relay.admit(None),
                context,
                headers: &headers(&[("content-type", "application/json")]),
                request: RequestBody {
                    bytes: Bytes::from_static(REQUEST),
                    model_range: model_range(REQUEST).unwrap(),
                    streaming: false,
                    reservation: None,
                    parse_growth: None,
                    stream_options: StreamOptions::from_body(REQUEST),
                },
                route: Route::OpenAiResponses,
                guardrails: None,
            },
            &mut RequestCorrelation::default(),
        )
        .await;
    assert!(matches!(
        result,
        Err(ForwardError::PolicyLimit(
            crate::resolution::ResolutionError::FastModeNotAllowed
        ))
    ));
    assert_eq!(calls.load(Ordering::SeqCst), 0);

    // When a later fallback step complies with request_limits, execution advances to it.
    let fallback_context = resolved_policy_limited_context(json!([
        openai_configured_step(
            "conn-1",
            "gpt-5",
            Some(json!({ "override_params": { "service_tier": "priority" } })),
        ),
        openai_configured_step("conn-2", "gpt-4.1", None),
    ]))
    .await;
    let fallback_response = forward_test_request(
        &relay,
        fallback_context,
        Route::OpenAiResponses,
        &headers(&[("content-type", "application/json")]),
        REQUEST,
        false,
    )
    .await;
    assert_eq!(fallback_response.status(), StatusCode::OK);
    assert_eq!(calls.load(Ordering::SeqCst), 1);
}

#[tokio::test]
async fn virtual_model_config_non_streaming_generation_timeout_skips_same_target_retries() {
    use std::sync::atomic::{AtomicUsize, Ordering};

    const REQUEST: &[u8] = br#"{"model":"route:coding","input":"hello"}"#;

    let calls = Arc::new(AtomicUsize::new(0));
    let upstream_calls = calls.clone();
    let upstream = FakeServer::start(move |request| {
        let upstream_calls = upstream_calls.clone();
        async move {
            let body = to_bytes(request.into_body(), 4096).await.unwrap();
            let parsed: Value = serde_json::from_slice(&body).unwrap();
            if upstream_calls.fetch_add(1, Ordering::SeqCst) == 0 {
                assert_eq!(parsed["model"], "gpt-5");
                tokio::time::sleep(Duration::from_secs(5)).await;
            }
            assert_eq!(parsed["model"], "gpt-4.1");
            Response::builder()
                .status(StatusCode::OK)
                .header("content-type", "application/json")
                .body(Body::from(
                    r#"{"id":"resp-fallback","model":"gpt-4.1","status":"completed","output":[]}"#,
                ))
                .unwrap()
        }
    })
    .await;

    let context = resolved_virtual_model_config_context(
        ApiFormat::OpenAiResponses,
        json!([
            openai_configured_step(
                "conn-1",
                "gpt-5",
                Some(json!({ "timeout_ms": 150, "retries": 2 })),
            ),
            openai_configured_step("conn-2", "gpt-4.1", None),
        ]),
    )
    .await;

    let relay = provider(&upstream);
    let response = forward_test_request(
        &relay,
        context,
        Route::OpenAiResponses,
        &headers(&[("content-type", "application/json")]),
        REQUEST,
        false,
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
    // Step 1 times out once and advances directly to Step 2 without retrying gpt-5.
    assert_eq!(calls.load(Ordering::SeqCst), 2);
}

#[tokio::test]
async fn virtual_model_config_keeps_upstream_429_when_last_fallback_is_policy_filtered_and_prefers_compliant_sibling()
 {
    const REQUEST: &[u8] = br#"{"model":"route:coding","input":"hello"}"#;

    let upstream = FakeServer::start(|request| async move {
        let body = to_bytes(request.into_body(), 4096).await.unwrap();
        let parsed: Value = serde_json::from_slice(&body).unwrap();
        if parsed["model"] == "gpt-4.1" {
            return Response::builder()
                .status(StatusCode::TOO_MANY_REQUESTS)
                .body(Body::from(r#"{"error":"rate_limited"}"#))
                .unwrap();
        }
        Response::builder()
            .status(StatusCode::OK)
            .body(Body::from(r#"{"id":"ok"}"#))
            .unwrap()
    })
    .await;

    // Step 1 is compliant (returns 429); Step 2 violates allow_fast_mode.
    // Because Step 2 is filtered out before execution, Step 1 is final and its 429 is returned.
    let context = resolved_policy_limited_context(json!([
        openai_configured_step("conn-1", "gpt-4.1", None),
        openai_configured_step(
            "conn-2",
            "gpt-5",
            Some(json!({ "override_params": { "service_tier": "priority" } })),
        ),
    ]))
    .await;
    let relay = provider(&upstream);
    let response = forward_test_request(
        &relay,
        context,
        Route::OpenAiResponses,
        &headers(&[("content-type", "application/json")]),
        REQUEST,
        false,
    )
    .await;
    assert_eq!(response.status(), StatusCode::TOO_MANY_REQUESTS);

    // Weighted step with one policy-violating target and one compliant sibling picks the sibling.
    let weighted_context = resolved_policy_limited_context(json!([{
        "strategy": "weighted",
        "targets": [
            {
                "connection": {
                    "id": "conn-1",
                    "name": "OpenAI",
                    "provider": "openai",
                    "provider_model": "gpt-5",
                    "api_format": "openai.responses",
                    "base_url": "https://api.openai.com/v1",
                    "extra_headers": {},
                    "auth": { "type": "Bearer", "token": "sk-test" }
                },
                "pricing": null,
                "weight": 50,
                "request_config": { "override_params": { "service_tier": "priority" } }
            },
            {
                "connection": {
                    "id": "conn-2",
                    "name": "OpenAI",
                    "provider": "openai",
                    "provider_model": "gpt-4o",
                    "api_format": "openai.responses",
                    "base_url": "https://api.openai.com/v1",
                    "extra_headers": {},
                    "auth": { "type": "Bearer", "token": "sk-test" }
                },
                "pricing": null,
                "weight": 50
            }
        ]
    }]))
    .await;
    let sibling_response = forward_test_request(
        &relay,
        weighted_context,
        Route::OpenAiResponses,
        &headers(&[("content-type", "application/json")]),
        REQUEST,
        false,
    )
    .await;
    assert_eq!(sibling_response.status(), StatusCode::OK);
}

#[tokio::test]
async fn virtual_model_config_skips_body_overrides_on_non_generation_routes() {
    const REQUEST: &[u8] =
        br#"{"model":"route:coding","messages":[{"role":"user","content":"hi"}]}"#;

    let upstream = FakeServer::start(|request| async move {
        let body = to_bytes(request.into_body(), 4096).await.unwrap();
        let parsed: Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(parsed["model"], "claude-sonnet-4-6");
        assert!(parsed.get("max_tokens").is_none());
        Response::builder()
            .status(StatusCode::OK)
            .header("content-type", "application/json")
            .body(Body::from(r#"{"input_tokens":5}"#))
            .unwrap()
    })
    .await;

    let context = resolved_virtual_model_config_context(
        ApiFormat::AnthropicMessages,
        json!([anthropic_configured_step(
            "conn-1",
            "claude-sonnet-4-6",
            Some(json!({ "override_params": { "max_tokens": 4096 } })),
        )]),
    )
    .await;
    let relay = provider(&upstream);
    let response = forward_test_request(
        &relay,
        context,
        Route::AnthropicCountTokens,
        &headers(&[("content-type", "application/json")]),
        REQUEST,
        false,
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
}
