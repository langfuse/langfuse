//! Best-effort delivery of finalized inference facts, batched per project.
mod batch;
mod context;
mod mapping;
mod mcp_mapping;
mod otlp;
mod retry;
mod worker;

use std::{
    io::{self, Write},
    sync::{
        Arc, Mutex, PoisonError,
        atomic::{AtomicU64, Ordering},
    },
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use axum::http::HeaderMap;
use opentelemetry::trace::TraceContextExt;
use serde_json::{Map, Value};
use tokio::{
    sync::{Semaphore, mpsc, mpsc::error::TrySendError},
    task::JoinHandle,
    time::Instant,
};
use tracing_opentelemetry::OpenTelemetrySpanExt;

use crate::{
    capture::{InferenceFacts, InputOmissionReason},
    resolution::{
        ControlPlaneConfig, McpResolvedContext, ProjectId, ResolutionError, ResolvedRequestContext,
    },
};
pub(crate) use batch::DEFAULT_BATCH_LINGER_MS;
use batch::{BatchPolicy, Batches, Pending};
use context::GenerationContext;
pub(crate) use context::{CODEX_TURN_METADATA_KEY, agent_client_metadata, session_id_from_request};
pub(crate) use mcp_mapping::{McpCallFacts, McpObservationKind, McpObservationLevel};
use otlp::Uploader;
use retry::RetryPolicy;
use secrecy::{ExposeSecret, SecretString};
use worker::{Message, Uploads};

const MAX_UPLOADS: usize = 32;
const MAX_RECORD_BYTES: usize = 16 * 1024 * 1024;
const _: () = assert!(
    2 * (crate::capture::MAX_INPUT_CAPTURE_BYTES + crate::capture::MAX_OUTPUT_CAPTURE_BYTES)
        < MAX_RECORD_BYTES
);
const _: () = assert!(MAX_RECORD_BYTES < otlp::MAX_PAYLOAD_BYTES);
pub(crate) const DEFAULT_RETAINED_BYTES: usize = 64 * 1024 * 1024;
const MAX_QUEUED_RECORDS: usize = 1024;

#[derive(Clone)]
struct Grant {
    project_id: ProjectId,
    access_token: SecretString,
    expires_at: u64,
}

impl Grant {
    fn remaining(&self) -> Duration {
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default();
        Duration::from_secs(self.expires_at).saturating_sub(now)
    }
}

#[derive(Clone)]
pub(crate) struct DeliveryContext {
    grant: Grant,
    generation: GenerationContext,
}

impl DeliveryContext {
    /// `None` when the request has nothing to deliver to, as in ingestion mode `none`.
    pub(crate) fn from_resolved(
        context: &ResolvedRequestContext,
        headers: &HeaderMap,
        client_metadata: Option<&Map<String, Value>>,
    ) -> Option<Self> {
        let (project_id, ingestion) = context.delivery_target()?;
        Some(Self {
            grant: Grant {
                project_id: project_id.clone(),
                access_token: ingestion.access_token().clone(),
                expires_at: ingestion.expires_at(),
            },
            generation: GenerationContext::from_request(headers, client_metadata),
        })
    }

    /// `None` when the request has nothing to deliver to, as in ingestion mode `none`.
    pub(crate) fn from_mcp(
        context: &McpResolvedContext,
        headers: &HeaderMap,
        client_metadata: Option<&Map<String, Value>>,
    ) -> Option<Self> {
        let (project_id, ingestion) = context.delivery_target()?;
        Some(Self {
            grant: Grant {
                project_id: project_id.clone(),
                access_token: ingestion.access_token().clone(),
                expires_at: ingestion.expires_at(),
            },
            generation: GenerationContext::from_request(headers, client_metadata),
        })
    }

    /// Creates a sibling generation context sharing the same trace ID and parent
    /// span ID, with a fresh observation ID for the next routing attempt.
    pub(crate) fn for_next_attempt(&self) -> Self {
        Self {
            grant: self.grant.clone(),
            generation: self.generation.with_new_observation_id(),
        }
    }

    pub(crate) fn observation_metadata(&self, facts: &InferenceFacts) -> Map<String, Value> {
        mapping::observation_metadata(facts, &self.generation)
    }

    pub(crate) fn generation_ids(&self) -> crate::correlation::GenerationIds {
        crate::correlation::GenerationIds {
            trace_id: self.generation.trace_id.clone(),
            observation_id: self.generation.observation_id.clone(),
        }
    }

    pub(crate) fn session_id(&self) -> Option<&str> {
        self.generation
            .attributes
            .get("session.id")
            .and_then(Value::as_str)
    }
}

#[derive(Default)]
struct Stats {
    accepted: AtomicU64,
    failed: AtomicU64,
    dropped: AtomicU64,
}

impl Stats {
    fn record_accepted(&self, records: u64) {
        self.accepted.fetch_add(records, Ordering::Relaxed);
        crate::observability::delivery("accepted", "success", records);
    }

    fn record_failed(&self, records: u64, reason: &'static str) -> bool {
        let before = self.failed.fetch_add(records, Ordering::Relaxed);
        crate::observability::delivery("failed", reason, records);
        crosses_report_threshold(before, before + records)
    }

    fn record_dropped(&self, records: u64, reason: &'static str) {
        let before = self.dropped.fetch_add(records, Ordering::Relaxed);
        crate::observability::delivery("dropped", reason, records);
        let dropped = before + records;
        if crosses_report_threshold(before, dropped) {
            tracing::warn!(reason, dropped, "gateway telemetry dropped");
        }
    }
}

fn crosses_report_threshold(before: u64, after: u64) -> bool {
    before == 0 || before / 100 != after / 100
}

struct Delivery {
    queue: mpsc::Sender<Message>,
    uploader: Arc<Uploader>,
    retained: Arc<Semaphore>,
    record_limit: usize,
    worker: Mutex<Option<JoinHandle<()>>>,
    stats: Arc<Stats>,
}

#[derive(Clone)]
pub struct Telemetry(Arc<Delivery>);

impl Telemetry {
    pub(crate) fn new(
        config: &ControlPlaneConfig,
        retained_bytes: usize,
        batch_linger: Duration,
    ) -> Result<Self, ResolutionError> {
        Ok(Self::with_uploader(
            Uploader::new(config)?,
            MAX_UPLOADS,
            retained_bytes,
            BatchPolicy {
                linger: batch_linger,
                ..BatchPolicy::default()
            },
            RetryPolicy::default(),
        ))
    }

    #[cfg(test)]
    pub(crate) fn for_test(config: &ControlPlaneConfig) -> Self {
        Self::with_uploader(
            Uploader::new(config).expect("test uploader"),
            MAX_UPLOADS,
            DEFAULT_RETAINED_BYTES,
            BatchPolicy {
                linger: Duration::from_millis(10),
                ..BatchPolicy::default()
            },
            RetryPolicy {
                max_attempts: 1,
                ..RetryPolicy::default()
            },
        )
    }

    fn with_uploader(
        uploader: Uploader,
        uploads: usize,
        bytes: usize,
        policy: BatchPolicy,
        retry: RetryPolicy,
    ) -> Self {
        let (queue, receiver) = mpsc::channel(MAX_QUEUED_RECORDS);
        let stats = Arc::new(Stats::default());
        let uploader = Arc::new(uploader);
        let worker = tokio::spawn(worker::run_worker(
            receiver,
            Batches::new(policy),
            Uploads::new(uploader.clone(), uploads, retry, stats.clone()),
        ));
        Self(Arc::new(Delivery {
            queue,
            uploader,
            retained: Arc::new(Semaphore::new(bytes)),
            record_limit: MAX_RECORD_BYTES.min(bytes),
            worker: Mutex::new(Some(worker)),
            stats,
        }))
    }

    pub(crate) fn record(&self, context: DeliveryContext, facts: InferenceFacts) {
        let span = mapping::span(facts, &context.generation);
        self.enqueue_span(context.grant, span);
    }

    pub(crate) fn record_mcp(&self, context: DeliveryContext, facts: McpCallFacts) {
        let span = mcp_mapping::mcp_span(facts, &context.generation);
        self.enqueue_span(context.grant, span);
    }

    fn enqueue_span(&self, grant: Grant, mut span: Value) {
        let link = tracing::Span::current()
            .context()
            .span()
            .span_context()
            .clone();
        let credentials =
            grant.access_token.expose_secret().len() + grant.project_id.as_str().len();
        let limit = self.0.record_limit.saturating_sub(credentials);
        let acquire = |bytes: usize| {
            let permits = u32::try_from(bytes + credentials).ok()?;
            self.0.retained.clone().try_acquire_many_owned(permits).ok()
        };
        // A record that does not fit loses its input, then its output, so usage and
        // cost are still delivered.
        let omit_content = |span: &mut Value, reason| {
            mapping::omit_input(span, reason) || mapping::omit_output(span, reason)
        };
        let (bytes, retained) = loop {
            let Some(bytes) = serialized_size(&span, limit) else {
                if omit_content(&mut span, InputOmissionReason::RecordLimit) {
                    continue;
                }
                self.0.stats.record_dropped(1, "size");
                return;
            };
            if let Some(retained) = acquire(bytes) {
                break (bytes, retained);
            }
            if !omit_content(&mut span, InputOmissionReason::TelemetryBuffer) {
                self.0.stats.record_dropped(1, "bytes");
                return;
            }
        };
        let item = Pending::new(span, bytes, link, retained);
        match self.0.queue.try_send(Message::Record(grant, item)) {
            Ok(()) => {}
            Err(TrySendError::Full(_)) => self.0.stats.record_dropped(1, "capacity"),
            Err(TrySendError::Closed(_)) => self.0.stats.record_dropped(1, "shutdown"),
        }
    }

    /// Open a pooled connection to Web so the first export skips connection setup.
    /// Returns whether Web answered.
    pub(crate) async fn open_connection(&self) -> bool {
        self.0.uploader.open_connection().await
    }

    /// Stop accepting work, flush open batches, and finish uploads before `deadline`.
    pub async fn shutdown(&self, deadline: Instant) {
        let worker = self
            .0
            .worker
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .take();
        let Some(worker) = worker else {
            return;
        };
        if self.0.queue.send(Message::Shutdown(deadline)).await.is_ok() {
            let _ = worker.await;
        }
        tracing::info!(
            accepted = self.0.stats.accepted.load(Ordering::Relaxed),
            failed = self.0.stats.failed.load(Ordering::Relaxed),
            dropped = self.0.stats.dropped.load(Ordering::Relaxed),
            "gateway telemetry stopped"
        );
    }
}

fn serialized_size(span: &Value, limit: usize) -> Option<usize> {
    let mut size = SizeCounter { bytes: 0, limit };
    serde_json::to_writer(&mut size, span).ok()?;
    Some(size.bytes)
}

/// Count serialized bytes without allocating a copy on the finalization path.
struct SizeCounter {
    bytes: usize,
    limit: usize,
}

impl Write for SizeCounter {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        if bytes.len() > self.limit.saturating_sub(self.bytes) {
            return Err(io::Error::other("telemetry size limit"));
        }
        self.bytes += bytes.len();
        Ok(bytes.len())
    }
    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

pub(crate) fn debug_record(facts: &InferenceFacts) {
    // Parallel tests share one process-wide callsite interest cache. Another
    // thread can register this debug event as `Interest::never` before this
    // thread's subscriber exists, and `tracing` will not consult that subscriber
    // on later emits. Rebuild under the same lock that covers the emit. A thread
    // with no subscriber must not rebuild; that caches every callsite as `never`.
    #[cfg(test)]
    {
        static INTEREST: Mutex<()> = Mutex::new(());
        let _exclusive = INTEREST.lock().unwrap_or_else(PoisonError::into_inner);
        let subscriber_installed = tracing::dispatcher::get_default(|dispatch| {
            dispatch
                .downcast_ref::<tracing::subscriber::NoSubscriber>()
                .is_none()
        });
        if subscriber_installed {
            tracing::callsite::rebuild_interest_cache();
        }
        emit_debug_record(facts);
    }
    #[cfg(not(test))]
    emit_debug_record(facts);
}

fn emit_debug_record(facts: &InferenceFacts) {
    tracing::debug!(
        api_format = facts.api_format.as_str(),
        outcome = facts.outcome.as_str(),
        http_status = facts.http_status,
        duration_ms = u64::try_from(facts.duration_ms).unwrap_or(u64::MAX),
        first_byte_ms = facts
            .first_byte_ms
            .map(|ms| u64::try_from(ms).unwrap_or(u64::MAX)),
        input_complete = facts.inference.input_complete,
        output_complete = facts.inference.output_complete,
        capture_complete = facts.inference.capture_complete,
        "gateway response captured"
    );
}

#[cfg(test)]
mod tests;
