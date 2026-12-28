use super::*;
use crate::observability::request::Summary;
use crate::{
    config::RequestLimits,
    inference::InferenceService,
    providers::{ProviderLimits, ProviderTransport},
    resolution::ControlPlaneConfig,
    server::GatewayLifecycleState,
    telemetry::Telemetry,
    test_support::{FakeServer, resolution_response},
};
use axum::body::Bytes;
use axum::{
    Router,
    http::{HeaderMap, Request as HttpRequest},
};
use http_body::Frame;
use http_body_util::{BodyExt, StreamBody};
use opentelemetry::trace::{SpanKind, TracerProvider};
use opentelemetry_sdk::trace::{InMemorySpanExporter, SdkTracerProvider};
use serde_json::Value;
use std::{
    convert::Infallible,
    io,
    sync::{Arc, Mutex},
};
use tower::ServiceExt;
use tracing::Instrument;
use tracing_subscriber::prelude::*;

#[derive(Clone, Default)]
struct Buffer(Arc<Mutex<Vec<u8>>>);
impl io::Write for Buffer {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        self.0.lock().unwrap().extend_from_slice(bytes);
        Ok(bytes.len())
    }
    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

struct Recording {
    _guard: tracing::subscriber::DefaultGuard,
    _provider: SdkTracerProvider,
    exporter: InMemorySpanExporter,
    output: Buffer,
}
impl Recording {
    fn start() -> Self {
        let exporter = InMemorySpanExporter::default();
        let provider = SdkTracerProvider::builder()
            .with_simple_exporter(exporter.clone())
            .build();
        let output = Buffer::default();
        let buffer = output.clone();
        let subscriber = tracing_subscriber::registry()
            .with(
                tracing_subscriber::fmt::layer()
                    .json()
                    .flatten_event(true)
                    .map_event_format(crate::observability::logs::WithCorrelationFields)
                    .with_writer(move || buffer.clone()),
            )
            .with(tracing_opentelemetry::layer().with_tracer(provider.tracer("test")))
            .with(crate::observability::logs::CorrelationSpans);
        Self {
            _guard: tracing::subscriber::set_default(subscriber),
            _provider: provider,
            exporter,
            output,
        }
    }
    fn events(&self) -> Vec<Value> {
        String::from_utf8(self.output.0.lock().unwrap().clone())
            .unwrap()
            .lines()
            .map(|line| serde_json::from_str::<Value>(line).unwrap())
            .collect()
    }
    fn summaries(&self) -> Vec<Value> {
        self.events()
            .into_iter()
            .filter(|event| event["message"] == "gateway response started")
            .collect()
    }
}

fn incoming() -> HttpRequest<Body> {
    HttpRequest::builder()
        .method("POST")
        .uri("/openai/v1/responses")
        .header(
            "traceparent",
            "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01",
        )
        .header("tracestate", "caller=state-canary")
        .header("baggage", "private=content-canary")
        .body(Body::empty())
        .unwrap()
}

#[tokio::test]
async fn starts_independent_trace_and_preserves_stream_lifetime_bytes_and_trailers() {
    let recording = Recording::start();
    let app = instrument(Router::new().fallback(|| async {
        let mut trailers = HeaderMap::new();
        trailers.insert("x-checksum", "verified".parse().unwrap());
        let frames = [
            Ok::<_, Infallible>(Frame::data(Bytes::from_static(b"native bytes"))),
            Ok(Frame::trailers(trailers)),
        ];
        Body::new(StreamBody::new(futures_util::stream::iter(frames)))
    }));
    let ambient = tracing::info_span!("ambient");
    let response = app
        .oneshot(incoming())
        .instrument(ambient.clone())
        .await
        .unwrap();
    assert!(recording.exporter.get_finished_spans().unwrap().is_empty());
    let summaries = recording.summaries();
    assert_eq!(summaries.len(), 1);
    assert_eq!(summaries[0]["status"], 200);
    let mut body = response.into_body();
    assert_eq!(
        body.frame().await.unwrap().unwrap().into_data().unwrap(),
        "native bytes"
    );
    let trailers = body
        .frame()
        .await
        .unwrap()
        .unwrap()
        .into_trailers()
        .unwrap();
    assert_eq!(trailers["x-checksum"], "verified");
    assert!(body.frame().await.is_none());
    drop(body);
    let spans = recording.exporter.get_finished_spans().unwrap();
    assert_eq!(spans.len(), 1);
    let server = &spans[0];
    assert_eq!(server.span_kind, SpanKind::Server);
    assert_ne!(
        server.span_context.trace_id().to_string(),
        "4bf92f3577b34da6a3ce929d0e0e4736"
    );
    assert_ne!(
        server.span_context.trace_id(),
        ambient.context().span().span_context().trace_id()
    );
    assert_eq!(server.parent_span_id, opentelemetry::trace::SpanId::INVALID);
    assert!(server.span_context.trace_state().header().is_empty());
    assert_eq!(
        summaries[0]["trace_id"],
        server.span_context.trace_id().to_string()
    );
    assert_eq!(
        summaries[0]["span_id"],
        server.span_context.span_id().to_string()
    );
}

#[tokio::test]
async fn cancellation_releases_spans_before_and_after_headers() {
    for before_headers in [true, false] {
        let recording = Recording::start();
        let app = instrument(Router::new().fallback(move || async move {
            if before_headers {
                std::future::pending::<()>().await;
            }
            Body::from_stream(futures_util::stream::pending::<Result<Bytes, Infallible>>())
        }));
        if before_headers {
            let mut call = Box::pin(app.oneshot(incoming()));
            assert!(futures_util::poll!(call.as_mut()).is_pending());
            drop(call);
        } else {
            let response = app.oneshot(incoming()).await.unwrap();
            assert!(recording.exporter.get_finished_spans().unwrap().is_empty());
            drop(response);
        }
        assert_eq!(recording.exporter.get_finished_spans().unwrap().len(), 1);
    }
}

#[tokio::test]
async fn provider_http_errors_are_traced_without_changing_the_response() {
    use crate::{
        providers::{ProviderLimits, ProviderTransport},
        test_support::{FakeServer, resolved_request_context},
    };
    for status in [429, 500] {
        let context = resolved_request_context("provider-secret").await;
        let upstream = FakeServer::start(move |_| async move {
            Response::builder()
                .status(status)
                .body(Body::from("native error"))
                .unwrap()
        })
        .await;
        let provider =
            ProviderTransport::for_test(format!("{}/v1", upstream.url), ProviderLimits::default());
        let recording = Recording::start();
        let response = provider
            .forward(
                provider.admit(None),
                context,
                &HeaderMap::new(),
                Bytes::from_static(br#"{"model":"requested"}"#),
            )
            .await
            .unwrap();
        assert_eq!(response.status().as_u16(), status);
        assert_eq!(
            axum::body::to_bytes(response.into_body(), 100)
                .await
                .unwrap(),
            "native error"
        );
        let spans = recording.exporter.get_finished_spans().unwrap();
        let upstream_span = spans
            .iter()
            .find(|span| span.name == "provider.headers")
            .unwrap();
        assert!(matches!(
            upstream_span.status,
            opentelemetry::trace::Status::Error { .. }
        ));
        assert!(
            upstream_span
                .attributes
                .iter()
                .any(
                    |attribute| attribute.key.as_str() == "http.response.status_code"
                        && attribute.value == opentelemetry::Value::I64(i64::from(status))
                )
        );
        assert_eq!(upstream.calls(), 1);
    }
}

/// Datadog splits gateway faults from relayed provider errors by the server span's
/// `error.origin`; only 5xx responses mark the span as an error.
#[tokio::test]
async fn failed_responses_name_their_origin_on_the_server_span() {
    let budget = RequestLimits::default().memory_budget_bytes;
    for (provider_status, memory_budget_bytes, origin, reason) in [
        (429, budget, "provider", "provider_rate_limited"),
        (401, budget, "provider", "provider_auth"),
        (500, budget, "provider", "provider_5xx"),
        (200, 0, "gateway", "capacity"),
    ] {
        let web = FakeServer::start(|_| async { resolution_response("provider-secret") }).await;
        let provider = FakeServer::start(move |_| async move {
            Response::builder()
                .status(provider_status)
                .body(Body::from("native error"))
                .unwrap()
        })
        .await;
        let service = InferenceService::for_test(
            web.control_plane(),
            ProviderTransport::for_test(provider.url.clone(), ProviderLimits::default()),
        )
        .with_request_limits(RequestLimits {
            memory_budget_bytes,
            ..RequestLimits::default()
        });
        let recording = Recording::start();
        let lifecycle = GatewayLifecycleState::default();
        let app = instrument(crate::http::router(Some(service), lifecycle.clone()));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let mut serving = Box::pin(crate::server::serve(
            listener,
            app.clone(),
            lifecycle,
            std::future::pending(),
            Duration::from_secs(1),
        ));
        assert!(futures_util::poll!(serving.as_mut()).is_pending());
        let response = app.oneshot(generation_request()).await.unwrap();
        let status = response.status();
        axum::body::to_bytes(response.into_body(), 4096)
            .await
            .unwrap();
        let spans = recording.exporter.get_finished_spans().unwrap();
        let server = spans
            .iter()
            .find(|span| span.span_kind == SpanKind::Server)
            .unwrap();
        assert_attribute(server, "error.origin", origin);
        assert_attribute(server, "error.type", reason);
        assert_eq!(
            matches!(server.status, opentelemetry::trace::Status::Error { .. }),
            status.is_server_error(),
            "{reason}"
        );
        if memory_budget_bytes == 0 {
            assert_eq!(status, 503);
            assert_eq!(web.calls() + provider.calls(), 0);
        } else {
            assert_eq!(status.as_u16(), provider_status);
        }
    }
}

/// Langfuse's own rate limit is a caller error, kept apart from the provider's 429.
#[tokio::test]
async fn organization_rate_limits_are_tagged_on_the_server_and_resolution_spans() {
    let web = FakeServer::start(|_| async {
        Response::builder()
            .status(429)
            .header("retry-after", "5")
            .header("langfuse-gateway-error-code", "rate_limit_exceeded")
            .body(Body::from(
                r#"{"error":"Langfuse AI Gateway rate limit exceeded","limit":"bytes","organizationId":"org-1"}"#,
            ))
            .unwrap()
    })
    .await;
    let provider = FakeServer::start(|_| async { Response::new(Body::empty()) }).await;
    let service = InferenceService::for_test(
        web.control_plane(),
        ProviderTransport::for_test(provider.url.clone(), ProviderLimits::default()),
    );
    let recording = Recording::start();
    let lifecycle = GatewayLifecycleState::default();
    let app = instrument(crate::http::router(Some(service), lifecycle.clone()));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let mut serving = Box::pin(crate::server::serve(
        listener,
        app.clone(),
        lifecycle,
        std::future::pending(),
        Duration::from_secs(1),
    ));
    assert!(futures_util::poll!(serving.as_mut()).is_pending());
    let response = app.oneshot(generation_request()).await.unwrap();
    assert_eq!(response.status(), 429);
    axum::body::to_bytes(response.into_body(), 4096)
        .await
        .unwrap();

    let spans = recording.exporter.get_finished_spans().unwrap();
    let server = spans
        .iter()
        .find(|span| span.span_kind == SpanKind::Server)
        .unwrap();
    assert_attribute(server, "error.origin", "client");
    assert_attribute(server, "error.type", "rate_limited_bytes");
    assert_attribute(server, "langfuse.organization.id", "org-1");
    assert!(!matches!(
        server.status,
        opentelemetry::trace::Status::Error { .. }
    ));
    let resolution = spans.iter().find(|span| span.name == "resolution").unwrap();
    assert_attribute(resolution, "gateway.outcome", "rate_limited");
    assert_eq!(provider.calls(), 0);
}

/// Token counting captures no generation, yet a body that breaks after the
/// headers must still fail the server span.
#[tokio::test]
async fn late_body_failures_fail_the_server_span_without_a_generation() {
    let web = FakeServer::start(|_| async {
        crate::test_support::resolution_response_for(
            crate::resolution::ApiFormat::AnthropicMessages,
            "provider-secret",
        )
    })
    .await;
    let provider = FakeServer::start(|_| async {
        let chunks = futures_util::StreamExt::chain(
            futures_util::stream::iter([Ok::<_, io::Error>(Bytes::from_static(
                b"{\"input_tokens\"",
            ))]),
            futures_util::stream::once(async {
                tokio::time::sleep(Duration::from_millis(50)).await;
                Err(io::Error::other("provider reset"))
            }),
        );
        Response::new(Body::from_stream(chunks))
    })
    .await;
    let service = InferenceService::for_test(
        web.control_plane(),
        ProviderTransport::for_test(provider.url.clone(), ProviderLimits::default()),
    );
    let recording = Recording::start();
    let lifecycle = GatewayLifecycleState::default();
    let app = instrument(crate::http::router(Some(service), lifecycle.clone()));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let mut serving = Box::pin(crate::server::serve(
        listener,
        app.clone(),
        lifecycle,
        std::future::pending(),
        Duration::from_secs(1),
    ));
    assert!(futures_util::poll!(serving.as_mut()).is_pending());
    let request = HttpRequest::post("/anthropic/v1/messages/count_tokens")
        .header("x-api-key", "gateway-secret")
        .header("content-type", "application/json")
        .body(Body::from(
            r#"{"model":"Production key:test-model","messages":[]}"#,
        ))
        .unwrap();
    let response = app.oneshot(request).await.unwrap();
    assert_eq!(response.status(), 200);
    assert!(
        axum::body::to_bytes(response.into_body(), 4096)
            .await
            .is_err()
    );
    let spans = recording.exporter.get_finished_spans().unwrap();
    let server = spans
        .iter()
        .find(|span| span.span_kind == SpanKind::Server)
        .unwrap();
    assert_attribute(server, "error.origin", "provider_transport");
    assert_attribute(server, "error.type", "transport_error");
    assert!(matches!(
        server.status,
        opentelemetry::trace::Status::Error { .. }
    ));
}

#[tokio::test]
async fn generation_context_is_isolated_from_operational_spans_and_outbound_headers() {
    opentelemetry::global::set_text_map_propagator(
        opentelemetry_sdk::propagation::TraceContextPropagator::new(),
    );
    let observed = Arc::new(Mutex::new(Vec::new()));
    let web_calls = observed.clone();
    let web = FakeServer::start(move |request| {
        let web_calls = web_calls.clone();
        async move {
            let (parts, body) = request.into_parts();
            let bytes = axum::body::to_bytes(body, 64 * 1024).await.unwrap();
            let ingestion = parts.uri.path() == "/api/public/otel/v1/traces";
            web_calls.lock().unwrap().push((
                if ingestion { "ingestion" } else { "resolver" },
                parts.headers,
                if ingestion {
                    crate::test_support::upload_json(&bytes)
                } else {
                    serde_json::from_slice::<Value>(&bytes).unwrap()
                },
            ));
            if ingestion {
                Response::new(Body::from("{}"))
            } else {
                resolution_response("provider-secret")
            }
        }
    })
    .await;
    let provider_calls = observed.clone();
    let provider = FakeServer::start(move |request| {
        provider_calls.lock().unwrap().push((
            "provider.headers",
            request.headers().clone(),
            Value::Null,
        ));
        async {
            Response::builder()
                .header("content-type", "application/json")
                .header("x-request-id", "req_upstream")
                .body(Body::from(PROVIDER_RESPONSE))
                .unwrap()
        }
    })
    .await;
    let telemetry = Telemetry::new(
        &ControlPlaneConfig::new(&web.url, "test-service-key").unwrap(),
        crate::telemetry::DEFAULT_RETAINED_BYTES,
        Duration::from_millis(crate::telemetry::DEFAULT_BATCH_LINGER_MS),
    )
    .unwrap();
    let service = InferenceService::for_test(
        web.control_plane(),
        ProviderTransport::for_test(provider.url.clone(), ProviderLimits::default())
            .with_telemetry(telemetry.clone()),
    );
    let recording = Recording::start();
    let lifecycle = GatewayLifecycleState::default();
    let app = instrument(crate::http::router(Some(service), lifecycle.clone()));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let mut serving = Box::pin(crate::server::serve(
        listener,
        app.clone(),
        lifecycle,
        std::future::pending(),
        Duration::from_secs(1),
    ));
    assert!(futures_util::poll!(serving.as_mut()).is_pending());
    let response = app.oneshot(generation_request()).await.unwrap();
    assert_eq!(response.status(), 200);
    let response_headers = response.headers().clone();
    axum::body::to_bytes(response.into_body(), 4096)
        .await
        .unwrap();
    telemetry
        .shutdown(tokio::time::Instant::now() + Duration::from_secs(2))
        .await;
    let spans = recording.exporter.get_finished_spans().unwrap();
    let server = spans
        .iter()
        .find(|span| span.span_kind == SpanKind::Server)
        .unwrap();
    assert_eq!(server.parent_span_id, opentelemetry::trace::SpanId::INVALID);
    assert_ne!(
        server.span_context.trace_id().to_string(),
        "4bf92f3577b34da6a3ce929d0e0e4736"
    );
    assert_phase_spans(&spans, server);
    let observed = observed.lock().unwrap();
    assert_eq!(observed.len(), 3);
    for (name, headers, payload) in &*observed {
        let child = outbound_span(&spans, name);
        assert_outbound_context(headers, (*name != "provider.headers").then_some(child));
        if *name == "ingestion" {
            assert_generation_context(payload);
        }
    }
    assert_request_correlation(&response_headers, &recording, server, &observed);
}

type SpanData = opentelemetry_sdk::trace::SpanData;

fn outbound_span<'a>(spans: &'a [SpanData], name: &str) -> &'a SpanData {
    let resolution = spans.iter().find(|span| span.name == "resolution").unwrap();
    spans
        .iter()
        .find(|span| {
            span.name == name
                && (name != "resolver" || span.parent_span_id == resolution.span_context.span_id())
        })
        .unwrap()
}

/// Every phase between the caller's headers and the last body byte has a span in
/// the server trace, so a waterfall shows no unattributed wall time. Batched
/// ingestion runs in its own trace, linked back to each request it carries.
fn assert_phase_spans(spans: &[SpanData], server: &SpanData) {
    let named = |name: &str| spans.iter().find(|span| span.name == name).unwrap();
    assert_eq!(spans.len(), 10);
    for (name, parent) in [
        ("resolution", server),
        ("request.body", server),
        ("request.parse", server),
        ("request.capture", server),
        ("provider.headers", server),
        ("provider.stream", server),
    ] {
        let child = named(name);
        assert_eq!(
            child.span_context.trace_id(),
            server.span_context.trace_id(),
            "{name}"
        );
        assert!(child.span_context.trace_state().header().is_empty());
        assert_eq!(
            child.parent_span_id,
            parent.span_context.span_id(),
            "{name}"
        );
    }
    let resolver_parents = spans
        .iter()
        .filter(|span| span.name == "resolver")
        .map(|span| span.parent_span_id)
        .collect::<Vec<_>>();
    assert_eq!(
        resolver_parents,
        [named("resolution").span_context.span_id()]
    );
    let batch = named("telemetry.batch");
    assert_eq!(batch.parent_span_id, opentelemetry::trace::SpanId::INVALID);
    assert_ne!(
        batch.span_context.trace_id(),
        server.span_context.trace_id()
    );
    assert_eq!(
        batch
            .links
            .iter()
            .map(|link| link.span_context.clone())
            .collect::<Vec<_>>(),
        std::slice::from_ref(&server.span_context)
    );
    assert_attribute(batch, "gateway.telemetry.records", 1i64);
    assert_attribute(batch, "gateway.telemetry.attempts", 1i64);
    let ingestion = named("ingestion");
    assert_eq!(ingestion.parent_span_id, batch.span_context.span_id());
    assert_eq!(
        ingestion.span_context.trace_id(),
        batch.span_context.trace_id()
    );
    let request_bytes = i64::try_from(GENERATION_REQUEST.len()).unwrap();
    assert_attribute(server, "http.request.body.size", request_bytes);
    assert_attribute(server, "gateway.outcome", "eof");
    assert_attribute(server, "gateway.has_guardrails", false);
    assert!(
        server
            .attributes
            .iter()
            .any(|attribute| attribute.key.as_str() == "gateway.first_byte_ms")
    );
    assert_attribute(
        named("request.body"),
        "http.request.body.size",
        request_bytes,
    );
    assert_attribute(
        named("request.capture"),
        "http.request.body.size",
        request_bytes,
    );
    assert_attribute(named("resolution"), "gateway.outcome", "admitted");
    let stream = named("provider.stream");
    assert_attribute(stream, "gateway.outcome", "eof");
    assert_attribute(
        stream,
        "http.response.body.size",
        i64::try_from(PROVIDER_RESPONSE.len()).unwrap(),
    );
    assert_attribute(stream, "gateway.chunks", 1i64);
    assert_eq!(stream.status, opentelemetry::trace::Status::Unset);
}

fn assert_attribute(span: &SpanData, key: &str, expected: impl Into<opentelemetry::Value>) {
    let actual = span
        .attributes
        .iter()
        .find(|attribute| attribute.key.as_str() == key)
        .unwrap_or_else(|| panic!("{} lacks {key}", span.name));
    assert_eq!(actual.value, expected.into(), "{} {key}", span.name);
}

const GENERATION_REQUEST: &str = r#"{"model":"Production key:test-model"}"#;
const PROVIDER_RESPONSE: &str = r#"{"id":"resp_1","output":[]}"#;

fn generation_request() -> HttpRequest<Body> {
    HttpRequest::post("/openai/v1/responses")
        .header("authorization", "Bearer gateway-secret")
        .header(
            "traceparent",
            "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-00",
        )
        .header("tracestate", "caller=state-canary")
        .header(
            "baggage",
            "langfuse_user_id=baggage-user,langfuse_metadata_source=python",
        )
        .header("langfuse-trace-name", "caller trace")
        .header("langfuse-user-id", "caller-user")
        .header("langfuse-session-id", "caller-session")
        .header("langfuse-environment", "production")
        .header("langfuse-tags", "one,two")
        .header("langfuse-metadata", "team:search")
        .header("x-request-id", "client-request-canary")
        .body(Body::from(GENERATION_REQUEST))
        .unwrap()
}

fn assert_outbound_context(headers: &HeaderMap, span: Option<&opentelemetry_sdk::trace::SpanData>) {
    if let Some(span) = span {
        assert!(
            headers
                .get("tracestate")
                .is_none_or(axum::http::HeaderValue::is_empty)
        );
        assert_eq!(
            headers["traceparent"],
            format!(
                "00-{}-{}-01",
                span.span_context.trace_id(),
                span.span_context.span_id()
            )
        );
    } else {
        assert!(!headers.contains_key("traceparent"));
        assert!(!headers.contains_key("tracestate"));
    }
    for name in [
        "baggage",
        "langfuse-trace-name",
        "langfuse-user-id",
        "langfuse-session-id",
        "langfuse-environment",
        "langfuse-tags",
        "langfuse-metadata",
        "x-request-id",
    ] {
        assert!(
            !headers.contains_key(name),
            "unexpected outbound header {name}"
        );
    }
}

/// One gateway request ID links the caller's response, every request log line, the
/// server span, the Web resolution call and the uploaded generation, whose trace
/// and observation IDs the response also advertises.
fn assert_request_correlation(
    response: &HeaderMap,
    recording: &Recording,
    server: &SpanData,
    observed: &[(&str, HeaderMap, Value)],
) {
    let header = |name: &str| response[name].to_str().unwrap();
    let request_id = header("langfuse-request-id");
    assert_eq!(
        header("langfuse-trace-id"),
        "4bf92f3577b34da6a3ce929d0e0e4736"
    );
    assert_attribute(server, "gateway.request.id", request_id.to_owned());
    assert_attribute(server, "gateway.client.request.id", "client-request-canary");
    assert_attribute(server, "provider_request_id", "req_upstream");
    let resolution = [
        ("langfuse.organization.id", "organization_id", "org-1"),
        ("langfuse.project.id", "project_id", "project-1"),
        ("gateway.provider", "provider", "openai"),
        (
            "gateway.provider.connection.id",
            "provider_connection_id",
            "connection-1",
        ),
        (
            "gateway.provider.connection.name",
            "provider_connection_name",
            "Production key",
        ),
        ("gateway.upstream.model", "upstream_model", "provider-model"),
    ];
    for (attribute, _, expected) in resolution {
        assert_attribute(server, attribute, expected);
    }
    for (name, expected) in [
        ("langfuse-organization-id", "org-1"),
        ("langfuse-project-id", "project-1"),
        ("langfuse-provider", "openai"),
        ("langfuse-provider-connection-id", "connection-1"),
    ] {
        assert_eq!(header(name), expected, "{name}");
    }
    assert!(response.values().all(|value| {
        value
            .to_str()
            .is_ok_and(|value| !value.contains("Production key"))
    }));
    assert!(!response.contains_key("langfuse-model"));
    let events: Vec<_> = recording
        .events()
        .into_iter()
        .filter(|event| {
            event["spans"]
                .as_array()
                .is_some_and(|spans| spans.iter().any(|span| span["name"] == "http.server"))
        })
        .collect();
    let messages: Vec<_> = events.iter().map(|event| &event["message"]).collect();
    for message in ["gateway response started", "gateway execution finished"] {
        assert!(messages.contains(&&Value::from(message)), "{messages:?}");
    }
    for event in &events {
        assert_eq!(event["request_id"], request_id, "{event}");
        if event["message"] == "gateway response started" {
            for (_, key, expected) in resolution {
                assert_eq!(event[key], expected, "{event}");
            }
        }
        if event["message"] == "gateway execution finished" {
            assert_eq!(event["outcome"], "complete", "{event}");
            assert_eq!(event["output_complete"], true, "{event}");
        }
    }
    for (name, headers, payload) in observed {
        assert_eq!(
            headers
                .get("langfuse-gateway-request-id")
                .map(|value| value.to_str().unwrap()),
            (*name == "resolver").then_some(request_id),
            "{name}"
        );
        if *name == "ingestion" {
            let generation = &payload["resourceSpans"][0]["scopeSpans"][0]["spans"][0];
            assert_eq!(generation["traceId"], header("langfuse-trace-id"));
            assert_eq!(generation["spanId"], header("langfuse-observation-id"));
            let metadata = assert_generation_context(payload);
            assert_eq!(metadata["langfuse.gateway.request.id"], request_id);
            assert_eq!(
                metadata["langfuse.gateway.client.request.id"],
                "client-request-canary"
            );
            assert_eq!(
                metadata["langfuse.gateway.upstream.request.id"],
                "req_upstream"
            );
        }
    }
}

fn assert_generation_context(payload: &Value) -> Value {
    let span = &payload["resourceSpans"][0]["scopeSpans"][0]["spans"][0];
    assert_eq!(span["traceId"], "4bf92f3577b34da6a3ce929d0e0e4736");
    assert_eq!(span["parentSpanId"], "00f067aa0ba902b7");
    assert_eq!(span["traceState"], "caller=state-canary");
    assert_eq!(span["flags"], 1);
    let attributes: std::collections::HashMap<_, _> = span["attributes"]
        .as_array()
        .unwrap()
        .iter()
        .map(|attribute| {
            (
                attribute["key"].as_str().unwrap(),
                attribute["value"]["stringValue"].as_str().unwrap(),
            )
        })
        .collect();
    for (key, expected) in [
        ("langfuse.trace.name", "caller trace"),
        ("user.id", "caller-user"),
        ("session.id", "caller-session"),
        ("langfuse.environment", "production"),
        ("langfuse.trace.tags", r#"["one","two"]"#),
    ] {
        assert_eq!(attributes[key], expected);
    }
    let metadata: Value =
        serde_json::from_str(attributes["langfuse.observation.metadata"]).unwrap();
    assert_eq!(metadata["team"], "search");
    assert_eq!(metadata["source"], "python");
    metadata
}

#[tokio::test]
async fn server_span_records_whether_guardrails_were_evaluated() {
    let guardrail = serde_json::json!([{
        "id": "g-log",
        "name": "Log emails",
        "action": "log",
        "patterns": [r"\b[a-z]+@example\.com\b"],
    }]);
    for (field, expected) in [
        (None, false),
        (Some("guardrails"), true),
        (Some("response_guardrails"), true),
    ] {
        let guardrail = guardrail.clone();
        let web = FakeServer::start(move |_| {
            let guardrail = guardrail.clone();
            async move {
                let body = resolution_response("provider-secret").into_body();
                let bytes = axum::body::to_bytes(body, 4096).await.unwrap();
                let mut body: Value = serde_json::from_slice(&bytes).unwrap();
                if let Some(field) = field {
                    body[field] = guardrail;
                }
                Response::new(Body::from(body.to_string()))
            }
        })
        .await;
        let provider = FakeServer::start(|_| async {
            Response::builder()
                .header("content-type", "application/json")
                .body(Body::from(PROVIDER_RESPONSE))
                .unwrap()
        })
        .await;
        let service = InferenceService::for_test(
            web.control_plane(),
            ProviderTransport::for_test(provider.url.clone(), ProviderLimits::default()),
        );
        let recording = Recording::start();
        let lifecycle = GatewayLifecycleState::default();
        let app = instrument(crate::http::router(Some(service), lifecycle.clone()));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let mut serving = Box::pin(crate::server::serve(
            listener,
            app.clone(),
            lifecycle,
            std::future::pending(),
            Duration::from_secs(1),
        ));
        assert!(futures_util::poll!(serving.as_mut()).is_pending());
        let response = app.oneshot(generation_request()).await.unwrap();
        assert_eq!(response.status(), 200);
        axum::body::to_bytes(response.into_body(), 4096)
            .await
            .unwrap();
        let spans = recording.exporter.get_finished_spans().unwrap();
        let server = spans
            .iter()
            .find(|span| span.span_kind == SpanKind::Server)
            .unwrap();
        assert_attribute(server, "gateway.has_guardrails", expected);
    }
}

fn mcp_request() -> HttpRequest<Body> {
    HttpRequest::post("/mcp/docs")
        .header("authorization", "Bearer gateway-secret")
        .header("content-type", "application/json")
        .header("accept", "application/json, text/event-stream")
        .header("mcp-protocol-version", "2026-07-28")
        .body(Body::from(
            r#"{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}"#,
        ))
        .unwrap()
}

fn mcp_resolve_payload(upstream_url: &str) -> Value {
    serde_json::json!({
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
        "ingestion_mode": "none",
        "ingestion": null,
    })
}

fn json_response(payload: &Value) -> Response {
    Response::builder()
        .header("content-type", "application/json")
        .body(Body::from(payload.to_string()))
        .unwrap()
}

async fn start_mcp_test_upstream() -> FakeServer {
    FakeServer::start(|request| async move {
        match request.uri().path() {
            "/ok" => Response::builder()
                .status(200)
                .header("content-type", "application/json")
                .body(Body::from(
                    r#"{"jsonrpc":"2.0","id":1,"result":{"tools":[]}}"#,
                ))
                .unwrap(),
            "/err-json" => Response::builder()
                .status(500)
                .header("content-type", "application/json")
                .body(Body::from("upstream boom"))
                .unwrap(),
            "/err-sse" => Response::builder()
                .status(500)
                .header("content-type", "text/event-stream")
                .body(Body::from("data: upstream boom\n\n"))
                .unwrap(),
            "/redirect" => Response::builder()
                .status(302)
                .header("location", "https://example.com/mcp")
                .body(Body::empty())
                .unwrap(),
            _ => Response::builder().status(404).body(Body::empty()).unwrap(),
        }
    })
    .await
}

/// The gateway accepts requests only while the returned server future is alive.
async fn start_mcp_gateway(service: InferenceService) -> (Router, impl Future) {
    let lifecycle = GatewayLifecycleState::default();
    let router = crate::http::router(Some(service), lifecycle.clone());
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let mut serving = Box::pin(crate::server::serve(
        listener,
        router.clone(),
        lifecycle,
        std::future::pending(),
        Duration::from_secs(1),
    ));
    assert!(futures_util::poll!(serving.as_mut()).is_pending());
    (router, serving)
}

async fn observe_mcp_request(router: Router) -> (StatusCode, Summary) {
    let observation = RequestObservation::default();
    let mut request = mcp_request();
    request.extensions_mut().insert(observation.clone());
    let response = router.oneshot(request).await.unwrap();
    let status = response.status();
    axum::body::to_bytes(response.into_body(), 4096)
        .await
        .unwrap();
    (status, observation.summary())
}

async fn assert_mcp_case(
    upstream_url: &str,
    target_url: &str,
    memory_budget_bytes: usize,
    expected_status: u16,
    expected_error: Option<(&'static str, &'static str)>,
    expect_provider_wait: bool,
) {
    let web_url = target_url.to_owned();
    let web = FakeServer::start(move |_| {
        let web_url = web_url.clone();
        async move { json_response(&mcp_resolve_payload(&web_url)) }
    })
    .await;
    let service = InferenceService::for_test(
        web.control_plane(),
        ProviderTransport::for_test(upstream_url.to_owned(), ProviderLimits::default()),
    )
    .with_request_limits(RequestLimits {
        memory_budget_bytes,
        ..RequestLimits::default()
    });
    let recording = Recording::start();
    let (raw_router, _serving) = start_mcp_gateway(service).await;
    let app = instrument(raw_router.clone());

    let response = app.oneshot(mcp_request()).await.unwrap();
    assert_eq!(response.status().as_u16(), expected_status, "{target_url}");
    axum::body::to_bytes(response.into_body(), 4096)
        .await
        .unwrap();
    let spans = recording.exporter.get_finished_spans().unwrap();
    let server = spans
        .iter()
        .find(|span| span.span_kind == SpanKind::Server)
        .unwrap();
    match expected_error {
        Some((origin, reason)) => {
            assert_attribute(server, "error.origin", origin);
            assert_attribute(server, "error.type", reason);
        }
        None => assert!(
            !server
                .attributes
                .iter()
                .any(|attribute| attribute.key.as_str() == "error.origin"),
            "unexpected error.origin on 200 MCP span"
        ),
    }

    let (status, summary) = observe_mcp_request(raw_router).await;
    assert_eq!(status.as_u16(), expected_status, "{target_url}");
    assert_eq!(
        summary.provider_headers.is_some(),
        expect_provider_wait,
        "provider_headers for {target_url}"
    );
}

#[tokio::test]
async fn mcp_responses_record_error_origin_and_provider_wait() {
    let budget = RequestLimits::default().memory_budget_bytes;
    let upstream = start_mcp_test_upstream().await;
    for (target_url, memory_budget_bytes, expected_status, expected_error, expect_provider_wait) in [
        (format!("{}/ok", upstream.url), budget, 200, None, true),
        (
            format!("{}/err-json", upstream.url),
            budget,
            500,
            Some(("provider", "provider_5xx")),
            true,
        ),
        (
            format!("{}/err-sse", upstream.url),
            budget,
            500,
            Some(("provider", "provider_5xx")),
            true,
        ),
        (
            format!("{}/redirect", upstream.url),
            budget,
            502,
            Some(("provider", "upstream_redirect")),
            true,
        ),
        (
            "http://169.254.169.254/mcp".to_owned(),
            budget,
            502,
            Some(("provider_transport", "blocked_upstream_url")),
            false,
        ),
        (
            format!("{}/ok", upstream.url),
            0,
            503,
            Some(("gateway", "capacity")),
            false,
        ),
    ] {
        assert_mcp_case(
            &upstream.url,
            &target_url,
            memory_budget_bytes,
            expected_status,
            expected_error,
            expect_provider_wait,
        )
        .await;
    }
}

#[tokio::test]
async fn mcp_overhead_excludes_the_login_provider_wait_reported_by_web() {
    let upstream = start_mcp_test_upstream().await;
    let target_url = format!("{}/ok", upstream.url);
    // Web omits the field when it called no login provider, and before it reports waits.
    for (reported_ms, expected_wait) in [
        (None, Duration::ZERO),
        (Some(600), Duration::from_millis(600)),
    ] {
        let target_url = target_url.clone();
        let web = FakeServer::start(move |_| {
            let mut response = mcp_resolve_payload(&target_url);
            if let Some(wait) = reported_ms {
                response["login_provider_wait_ms"] = Value::from(wait);
            }
            async move { json_response(&response) }
        })
        .await;
        let service = InferenceService::for_test(
            web.control_plane(),
            ProviderTransport::for_test(upstream.url.clone(), ProviderLimits::default()),
        );
        let (router, _serving) = start_mcp_gateway(service).await;
        let (status, summary) = observe_mcp_request(router).await;
        assert_eq!(status, StatusCode::OK);

        let own_work = Duration::from_millis(5);
        let elapsed = own_work
            + summary.request_body.unwrap()
            + summary.provider_headers.unwrap()
            + expected_wait;
        assert_eq!(summary.overhead(elapsed), Some(own_work));
        assert_eq!(summary.overhead(expected_wait), Some(Duration::ZERO));
    }
}
