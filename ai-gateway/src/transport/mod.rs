//! Bounded byte relay. One task owns upstream reads; the body owns its lifetime.
use std::{
    pin::Pin,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, AtomicUsize, Ordering},
    },
    task::{Context, Poll},
    time::Duration,
};

use crate::{
    capture::{ExecutionCapture, RelayOutcome},
    resolution::ApiFormat,
};
use axum::{
    body::{Body, Bytes},
    http::{HeaderMap, header},
};
use futures_util::{Stream, StreamExt};
use tokio::{
    sync::{Notify, mpsc},
    task::JoinHandle,
    time::Instant,
};

/// Sanitized failures; upstream URLs, bodies and credentials are never retained.
#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum ProviderError {
    #[error("invalid provider configuration")]
    Configuration,
    #[error("provider deadline exceeded")]
    Timeout,
    #[error("provider transport failed")]
    Transport,
}

// An allowlist prevents gateway credentials, tenant routing overrides and cookies
// from crossing the boundary. Headers nominated by `Connection` are never end-to-end.
// Prefixes admit a provider's own evolving header family without naming each member.
fn selected_headers(source: &HeaderMap, allowed: &[&str], prefixes: &[&str]) -> HeaderMap {
    let hop_by_hop = |name: &str| {
        source.get_all(header::CONNECTION).iter().any(|value| {
            value.to_str().map_or(true, |value| {
                value
                    .split(',')
                    .any(|token| token.trim().eq_ignore_ascii_case(name))
            })
        })
    };
    let mut selected = HeaderMap::new();
    for (name, value) in source {
        let admitted = allowed.contains(&name.as_str())
            || prefixes
                .iter()
                .any(|prefix| name.as_str().starts_with(prefix));
        if admitted && !hop_by_hop(name.as_str()) {
            selected.append(name.clone(), value.clone());
        }
    }
    selected
}

const COMMON_REQUEST_HEADERS: &[&str] = &["content-type", "content-encoding", "accept"];

const COMMON_RESPONSE_HEADERS: &[&str] = &[
    "content-type",
    "content-encoding",
    "cache-control",
    "retry-after",
];

pub(crate) fn request_headers(source: &HeaderMap, api_format: ApiFormat) -> HeaderMap {
    match api_format {
        ApiFormat::OpenAiResponses
        | ApiFormat::OpenAiChatCompletions
        | ApiFormat::OpenAiDecisions
        | ApiFormat::OpenAiEmbeddings => selected_headers(source, COMMON_REQUEST_HEADERS, &[]),
        ApiFormat::AnthropicMessages => {
            selected_headers(source, COMMON_REQUEST_HEADERS, &["anthropic-"])
        }
    }
}

pub(crate) fn response_headers(source: &HeaderMap, api_format: ApiFormat) -> HeaderMap {
    match api_format {
        ApiFormat::OpenAiResponses
        | ApiFormat::OpenAiChatCompletions
        | ApiFormat::OpenAiDecisions
        | ApiFormat::OpenAiEmbeddings => selected_headers(
            source,
            &[
                COMMON_RESPONSE_HEADERS,
                &[
                    "x-request-id",
                    "openai-processing-ms",
                    "openai-version",
                    "x-ratelimit-limit-requests",
                    "x-ratelimit-limit-tokens",
                    "x-ratelimit-remaining-requests",
                    "x-ratelimit-remaining-tokens",
                    "x-ratelimit-reset-requests",
                    "x-ratelimit-reset-tokens",
                ],
            ]
            .concat(),
            &[],
        ),
        ApiFormat::AnthropicMessages => selected_headers(
            source,
            &[
                COMMON_RESPONSE_HEADERS,
                &["request-id", "x-should-retry", "anthropic-organization-id"],
            ]
            .concat(),
            &["anthropic-ratelimit-"],
        ),
    }
}

/// The provider's own request ID, bounded like other captured provider facts.
pub(crate) fn provider_request_id(headers: &HeaderMap, api_format: ApiFormat) -> Option<&str> {
    let name = match api_format {
        ApiFormat::OpenAiResponses
        | ApiFormat::OpenAiChatCompletions
        | ApiFormat::OpenAiDecisions
        | ApiFormat::OpenAiEmbeddings => "x-request-id",
        ApiFormat::AnthropicMessages => "request-id",
    };
    headers
        .get(name)?
        .to_str()
        .ok()
        .filter(|value| value.len() <= 512)
}

pub(crate) fn identity_encoding(headers: &HeaderMap) -> bool {
    headers
        .get_all(header::CONTENT_ENCODING)
        .iter()
        .all(|value| {
            value
                .to_str()
                .is_ok_and(|value| value.eq_ignore_ascii_case("identity"))
        })
}

/// Observer for a relayed response body. Receives chunks as they pass through
/// and finalizes telemetry once delivery finishes or terminates early.
pub(crate) trait StreamObserver: Send + 'static {
    fn push_bytes(&mut self, bytes: &[u8]);
    fn end_body(&mut self) {}
    fn finish(self, outcome: RelayOutcome);
}

impl StreamObserver for ExecutionCapture {
    fn push_bytes(&mut self, bytes: &[u8]) {
        Self::push_bytes(self, bytes);
    }

    fn end_body(&mut self) {
        Self::end_body(self);
    }

    fn finish(mut self, outcome: RelayOutcome) {
        Self::finish(&mut self, outcome);
    }
}

pub(crate) fn relay<T: Send + 'static>(
    upstream: reqwest::Response,
    provider: &'static str,
    deadline: Instant,
    stall_timeout: Duration,
    owner: T,
    capture: ExecutionCapture,
) -> Body {
    relay_stream(
        upstream.bytes_stream().map(|chunk| {
            chunk.map_err(|error| {
                if error.is_timeout() {
                    ProviderError::Timeout
                } else {
                    ProviderError::Transport
                }
            })
        }),
        Some(provider),
        deadline,
        stall_timeout,
        owner,
        Some(capture),
        true,
    )
}

/// Relay any chunk stream under `deadline` with independent upstream and
/// downstream stall timeouts, feeding each delivered chunk into `observer` and
/// finalizing it on completion.
pub(crate) fn relay_observed_stream<S, T, C>(
    upstream: S,
    provider: &'static str,
    deadline: Instant,
    upstream_stall_timeout: Duration,
    downstream_stall_timeout: Duration,
    owner: T,
    observer: C,
) -> Body
where
    S: Stream<Item = Result<Bytes, ProviderError>> + Send + 'static,
    T: Send + 'static,
    C: StreamObserver,
{
    relay_stream_with_timeouts(
        upstream,
        Some(provider),
        deadline,
        upstream_stall_timeout,
        downstream_stall_timeout,
        owner,
        Some(observer),
        true,
    )
}

/// Relay an already-buffered prefix followed by the remainder of `upstream`.
pub(crate) fn relay_with_prefix<T: Send + 'static>(
    prefix: Vec<Bytes>,
    upstream: reqwest::Response,
    provider: &'static str,
    deadline: Instant,
    stall_timeout: Duration,
    owner: T,
    capture: ExecutionCapture,
) -> Body {
    let head = futures_util::stream::iter(prefix.into_iter().map(Ok));
    let tail = upstream.bytes_stream().map(|chunk| {
        chunk.map_err(|error| {
            if error.is_timeout() {
                ProviderError::Timeout
            } else {
                ProviderError::Transport
            }
        })
    });
    relay_stream(
        head.chain(tail),
        Some(provider),
        deadline,
        stall_timeout,
        owner,
        Some(capture),
        true,
    )
}

/// Relay an already-buffered provider response whose bytes were already pushed
/// into `capture` (for example after response guardrails evaluated or redacted
/// it). Records stream telemetry and finalizes `capture` once delivery finishes.
pub(crate) fn relay_buffered_observed<T: Send + 'static>(
    body: Vec<Bytes>,
    provider: &'static str,
    deadline: Instant,
    stall_timeout: Duration,
    owner: T,
    capture: ExecutionCapture,
) -> Body {
    relay_stream(
        futures_util::stream::iter(body.into_iter().map(Ok)),
        Some(provider),
        deadline,
        stall_timeout,
        owner,
        Some(capture),
        false,
    )
}

/// Relay an already buffered body under the same deadlines, without provider telemetry.
pub(crate) fn relay_buffered<T: Send + 'static>(
    body: Vec<u8>,
    deadline: Instant,
    stall_timeout: Duration,
    owner: T,
) -> Body {
    relay_stream::<_, _, ExecutionCapture>(
        futures_util::stream::once(async move { Ok(Bytes::from(body)) }),
        None,
        deadline,
        stall_timeout,
        owner,
        None,
        false,
    )
}

/// Relay until EOF, the overall `deadline`, or `stall_timeout` without progress
/// in either direction: no upstream chunk, or a downstream that stopped reading.
/// Without a `provider`, the relay records no stream span or body size metric.
fn relay_stream<S, T, C>(
    upstream: S,
    provider: Option<&'static str>,
    deadline: Instant,
    stall_timeout: Duration,
    owner: T,
    capture: Option<C>,
    feed_capture: bool,
) -> Body
where
    S: Stream<Item = Result<Bytes, ProviderError>> + Send + 'static,
    T: Send + 'static,
    C: StreamObserver,
{
    relay_stream_with_timeouts(
        upstream,
        provider,
        deadline,
        stall_timeout,
        stall_timeout,
        owner,
        capture,
        feed_capture,
    )
}

#[expect(
    clippy::too_many_arguments,
    reason = "internal relay helper with distinct upstream and downstream stall budgets"
)]
fn relay_stream_with_timeouts<S, T, C>(
    upstream: S,
    provider: Option<&'static str>,
    deadline: Instant,
    upstream_stall_timeout: Duration,
    downstream_stall_timeout: Duration,
    owner: T,
    capture: Option<C>,
    feed_capture: bool,
) -> Body
where
    S: Stream<Item = Result<Bytes, ProviderError>> + Send + 'static,
    T: Send + 'static,
    C: StreamObserver,
{
    let (sender, receiver) = mpsc::channel(1);
    // Covers the response body after provider headers until the relay is
    // finalized, which the header-scoped client span cannot see.
    let span = provider.map_or_else(tracing::Span::none, |_| {
        tracing::info_span!(
            "provider.stream",
            otel.kind = "internal",
            otel.status_code = tracing::field::Empty,
            error.type = tracing::field::Empty,
            http.response.body.size = tracing::field::Empty,
            gateway.chunks = tracing::field::Empty,
            gateway.outcome = tracing::field::Empty,
        )
    });
    let resources = Arc::new(StreamResources {
        relay: Mutex::new(Some(Relay {
            provider,
            owner,
            capture,
            span,
        })),
        failed: AtomicBool::new(false),
        released: Notify::new(),
        bytes: AtomicUsize::new(0),
        chunks: AtomicUsize::new(0),
    });
    let pump_resources = resources.clone();
    let task = tokio::spawn(async move {
        let pump = async {
            tokio::pin!(upstream);
            while let Some(chunk) = tokio::time::timeout(upstream_stall_timeout, upstream.next())
                .await
                .map_err(|_| ProviderError::Timeout)?
            {
                let chunk = chunk?;
                pump_resources
                    .bytes
                    .fetch_add(chunk.len(), Ordering::Relaxed);
                pump_resources.chunks.fetch_add(1, Ordering::Relaxed);
                if feed_capture {
                    pump_resources.observe(|capture| capture.push_bytes(&chunk));
                }
                // One queued chunk plus one pending send; no per-chunk tasks.
                for bytes in chunk.chunks(64 * 1024) {
                    let sent = tokio::time::timeout(
                        downstream_stall_timeout,
                        sender.send(Bytes::copy_from_slice(bytes)),
                    )
                    .await
                    .map_err(|_| ProviderError::Timeout)?;
                    if sent.is_err() {
                        return Ok(());
                    }
                }
            }
            if feed_capture {
                pump_resources.observe(C::end_body);
            }
            Ok::<_, ProviderError>(())
        };
        match tokio::time::timeout_at(deadline, pump).await {
            Ok(Ok(())) => {}
            result => {
                let outcome = if matches!(result, Err(_) | Ok(Err(ProviderError::Timeout))) {
                    RelayOutcome::Timeout
                } else {
                    RelayOutcome::TransportError
                };
                pump_resources.release(outcome);
            }
        }
        drop(sender);
        // Upstream EOF alone does not release admission: the downstream may still
        // have queued bytes. The stall timeout also covers an unpolled downstream body.
        if tokio::time::timeout_at(
            deadline.min(Instant::now() + downstream_stall_timeout),
            pump_resources.released.notified(),
        )
        .await
        .is_err()
        {
            pump_resources.release(RelayOutcome::Timeout);
        }
    });
    Body::from_stream(ResponseStream {
        receiver,
        task,
        resources,
        done: false,
    })
}

/// Everything the winning finalizer releases at once: admission and trusted
/// context, the capture, and the stream span, which ends when it is dropped here.
struct Relay<T, C> {
    provider: Option<&'static str>,
    owner: T,
    capture: Option<C>,
    span: tracing::Span,
}

struct StreamResources<T, C> {
    relay: Mutex<Option<Relay<T, C>>>,
    failed: AtomicBool,
    released: Notify,
    bytes: AtomicUsize,
    chunks: AtomicUsize,
}

impl<T, C: StreamObserver> StreamResources<T, C> {
    fn release(&self, outcome: RelayOutcome) {
        let (relay, outcome) = {
            // A poisoned lock means capture code panicked mid-update: the body
            // is truncated and the capture is partial, so the relay failed.
            let (mut relay, outcome) = match self.relay.lock() {
                Ok(relay) => (relay, outcome),
                Err(poisoned) => (poisoned.into_inner(), RelayOutcome::TransportError),
            };
            let taken = relay.take();
            // Only the winning finalizer publishes the body failure. In
            // particular, a deadline racing downstream EOF cannot change it later.
            if taken.is_some() && outcome.is_failure() {
                self.failed.store(true, Ordering::Release);
            }
            (taken, outcome)
        };
        if let Some(Relay {
            provider,
            owner,
            capture,
            span,
        }) = relay
        {
            self.record_outcome(&span, outcome);
            if let Some(provider) = provider {
                crate::observability::response_body_size(
                    provider,
                    u64::try_from(self.bytes.load(Ordering::Relaxed)).unwrap_or(u64::MAX),
                );
            }
            drop(span);
            drop(owner);
            if let Some(capture) = capture {
                capture.finish(outcome);
            }
        }
        self.released.notify_one();
    }

    fn record_outcome(&self, span: &tracing::Span, outcome: RelayOutcome) {
        let count = |value: usize| i64::try_from(value).unwrap_or(i64::MAX);
        span.record(
            "http.response.body.size",
            count(self.bytes.load(Ordering::Relaxed)),
        );
        span.record("gateway.chunks", count(self.chunks.load(Ordering::Relaxed)));
        span.record("gateway.outcome", outcome.as_str());
        if outcome.is_failure() {
            span.record("otel.status_code", "ERROR");
            span.record("error.type", outcome.as_str());
        }
    }

    fn observe(&self, update: impl FnOnce(&mut C)) {
        // `release` fails a poisoned relay; never update its partial capture.
        let Ok(mut relay) = self.relay.lock() else {
            return;
        };
        if let Some(capture) = relay.as_mut().and_then(|relay| relay.capture.as_mut()) {
            update(capture);
        }
    }
}

struct ResponseStream<T, C: StreamObserver> {
    receiver: mpsc::Receiver<Bytes>,
    task: JoinHandle<()>,
    resources: Arc<StreamResources<T, C>>,
    done: bool,
}

impl<T, C: StreamObserver> Stream for ResponseStream<T, C> {
    type Item = Result<Bytes, ProviderError>;

    fn poll_next(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Option<Self::Item>> {
        let this = self.get_mut();
        if this.done {
            return Poll::Ready(None);
        }
        match this.receiver.poll_recv(cx) {
            Poll::Ready(None) => {
                this.done = true;
                this.resources.release(RelayOutcome::Eof);
                // Finalization publishes failure under the same lock as its outcome.
                Poll::Ready(
                    this.resources
                        .failed
                        .load(Ordering::Acquire)
                        .then_some(Err(ProviderError::Transport)),
                )
            }
            other => other.map(|value| value.map(Ok)),
        }
    }
}

impl<T, C: StreamObserver> Drop for ResponseStream<T, C> {
    fn drop(&mut self) {
        self.task.abort();
        self.resources.release(RelayOutcome::Cancelled);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::body::to_bytes;
    use futures_util::stream;
    use std::{sync::atomic::AtomicUsize, time::Duration};

    struct Owner(Arc<Notify>);
    impl Drop for Owner {
        fn drop(&mut self) {
            self.0.notify_one();
        }
    }

    #[test]
    fn eof_and_deadline_finalizers_cannot_overwrite_each_other() {
        for first in [RelayOutcome::Eof, RelayOutcome::Timeout] {
            let resources = StreamResources {
                relay: Mutex::new(Some(Relay {
                    provider: Some("test"),
                    owner: (),
                    capture: None::<ExecutionCapture>,
                    span: tracing::Span::none(),
                })),
                failed: AtomicBool::new(false),
                released: Notify::new(),
                bytes: AtomicUsize::new(0),
                chunks: AtomicUsize::new(0),
            };
            resources.release(first);
            resources.release(RelayOutcome::Timeout);
            resources.release(RelayOutcome::Eof);
            resources.release(RelayOutcome::Cancelled);
            assert_eq!(
                resources.failed.load(Ordering::Acquire),
                first == RelayOutcome::Timeout
            );
            assert!(resources.relay.lock().unwrap().is_none());
        }
    }

    #[test]
    fn a_panic_while_updating_the_capture_fails_the_relay() {
        let resources = StreamResources {
            relay: Mutex::new(Some(Relay {
                provider: Some("test"),
                owner: (),
                capture: None::<ExecutionCapture>,
                span: tracing::Span::none(),
            })),
            failed: AtomicBool::new(false),
            released: Notify::new(),
            bytes: AtomicUsize::new(0),
            chunks: AtomicUsize::new(0),
        };
        let _ = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            let _relay = resources.relay.lock();
            panic!("capture update panicked");
        }));
        assert!(resources.relay.is_poisoned());

        resources.release(RelayOutcome::Eof);

        assert!(resources.failed.load(Ordering::Acquire));
        assert!(
            resources
                .relay
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner)
                .is_none()
        );
    }

    #[tokio::test]
    async fn stream_span_ends_with_the_relay_and_records_the_failed_outcome() {
        use opentelemetry::trace::TracerProvider;
        use opentelemetry_sdk::trace::{InMemorySpanExporter, SdkTracerProvider};
        use tracing_subscriber::prelude::*;

        let exporter = InMemorySpanExporter::default();
        let provider = SdkTracerProvider::builder()
            .with_simple_exporter(exporter.clone())
            .build();
        let _guard = tracing::subscriber::set_default(
            tracing_subscriber::registry()
                .with(tracing_opentelemetry::layer().with_tracer(provider.tracer("test"))),
        );
        let released = Arc::new(Notify::new());
        let body = relay_stream(
            stream::iter([
                Ok(Bytes::from_static(b"partial")),
                Err(ProviderError::Transport),
            ]),
            Some("test"),
            Instant::now() + Duration::from_secs(1),
            Duration::from_secs(10),
            Owner(released.clone()),
            None::<ExecutionCapture>,
            false,
        );
        tokio::time::timeout(Duration::from_secs(1), released.notified())
            .await
            .unwrap();
        // The finalizer drops the span, so it is exported before the body is even polled.
        let spans = exporter.get_finished_spans().unwrap();
        assert_eq!(spans.len(), 1);
        let stream = &spans[0];
        assert_eq!(stream.name, "provider.stream");
        assert!(matches!(
            stream.status,
            opentelemetry::trace::Status::Error { .. }
        ));
        let attribute = |key: &str| {
            stream
                .attributes
                .iter()
                .find(|attribute| attribute.key.as_str() == key)
                .map(|attribute| attribute.value.clone())
        };
        assert_eq!(attribute("gateway.outcome"), Some("transport_error".into()));
        assert_eq!(attribute("http.response.body.size"), Some(7i64.into()));
        assert_eq!(attribute("gateway.chunks"), Some(1i64.into()));
        assert!(to_bytes(body, 1024).await.is_err());
    }

    #[tokio::test]
    async fn slow_downstream_bounds_read_ahead_and_drop_releases_owner() {
        let polled = Arc::new(AtomicUsize::new(0));
        let count = polled.clone();
        let upstream = stream::iter(0..100).map(move |_| {
            count.fetch_add(1, Ordering::SeqCst);
            Ok(Bytes::from(vec![b'x'; 128 * 1024]))
        });
        let released = Arc::new(Notify::new());
        let body = relay_stream(
            upstream,
            Some("test"),
            Instant::now() + Duration::from_secs(10),
            Duration::from_secs(10),
            Owner(released.clone()),
            None::<ExecutionCapture>,
            false,
        );
        tokio::task::yield_now().await;
        assert_eq!(polled.load(Ordering::SeqCst), 1);
        drop(body);
        tokio::time::timeout(Duration::from_secs(1), released.notified())
            .await
            .unwrap();
    }

    #[tokio::test]
    async fn queued_bytes_are_delivered_before_an_upstream_error() {
        let released = Arc::new(Notify::new());
        let bytes = Bytes::from_static(b"event: response.output_text.delta\ndata: hello\n\n");
        let body = relay_stream(
            stream::iter([Ok(bytes.clone()), Err(ProviderError::Transport)]),
            Some("test"),
            Instant::now() + Duration::from_secs(1),
            Duration::from_secs(10),
            Owner(released.clone()),
            None::<ExecutionCapture>,
            false,
        );
        // Wait until the pump has published its failure with the successful chunk queued.
        tokio::time::timeout(Duration::from_secs(1), released.notified())
            .await
            .unwrap();
        let mut downstream = body.into_data_stream();
        assert_eq!(downstream.next().await.unwrap().unwrap(), bytes);
        assert!(downstream.next().await.unwrap().is_err());
        assert!(downstream.next().await.is_none());
    }

    #[tokio::test]
    async fn deadline_releases_owner_even_after_upstream_eof_with_unpolled_body() {
        let released = Arc::new(Notify::new());
        let body = relay_stream(
            stream::once(async { Ok(Bytes::from_static(b"final bytes")) }),
            Some("test"),
            Instant::now() + Duration::from_millis(30),
            Duration::from_secs(10),
            Owner(released.clone()),
            None::<ExecutionCapture>,
            false,
        );
        tokio::time::timeout(Duration::from_secs(1), released.notified())
            .await
            .unwrap();
        assert!(to_bytes(body, 1024).await.is_err());
    }

    #[tokio::test(start_paused = true)]
    async fn a_silent_upstream_stalls_out_long_before_the_deadline() {
        let released = Arc::new(Notify::new());
        let started = Instant::now();
        let body = relay_stream(
            stream::once(async { Ok(Bytes::from_static(b"first")) }).chain(stream::pending()),
            Some("test"),
            started + Duration::from_secs(3600),
            Duration::from_secs(120),
            Owner(released.clone()),
            None::<ExecutionCapture>,
            false,
        );
        let mut downstream = body.into_data_stream();
        assert_eq!(downstream.next().await.unwrap().unwrap(), "first");
        released.notified().await;
        assert_eq!(started.elapsed(), Duration::from_secs(120));
        assert!(downstream.next().await.unwrap().is_err());
    }

    #[tokio::test(start_paused = true)]
    async fn a_downstream_that_stops_reading_stalls_out() {
        let released = Arc::new(Notify::new());
        let started = Instant::now();
        // Steady upstream progress must not keep a non-reading client's slot alive.
        let upstream =
            stream::repeat_with(|| Ok(Bytes::from_static(b"chunk"))).then(|chunk| async {
                tokio::time::sleep(Duration::from_secs(1)).await;
                chunk
            });
        let _body = relay_stream(
            upstream,
            Some("test"),
            started + Duration::from_secs(3600),
            Duration::from_secs(120),
            Owner(released.clone()),
            None::<ExecutionCapture>,
            false,
        );
        released.notified().await;
        assert!(started.elapsed() < Duration::from_secs(125));
    }
}
