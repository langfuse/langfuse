//! Native addon for the Langfuse worker, built with napi-rs.
//!
//! Functions annotated with `#[napi]` are exported to Node.js; `napi build`
//! derives `index.d.ts` from their signatures. Native code reports through the
//! `metrics` and `tracing` facades set up in [`telemetry`]; it never hands
//! values back for Node to record.

mod command_paths;

/// Rust-only encoder for prepared v4 `events_full` rows.
pub mod native_codec;
mod native_columns;
mod native_memory;
mod native_owned;
pub mod native_schema;
mod native_task;
pub mod otel;
pub mod otel_enrichment;
mod otel_input;
pub mod otel_media;
mod otel_media_task;
mod otel_pipeline;
mod telemetry;
mod topics;

pub use topics::{cluster_topic_embeddings, TopicClusteringResult, TopicClusteringSettings};

pub use otel_input::{
    extract_otel_media, has_otel_media_candidate, prepare_otel_json, validate_otel_json,
    EarlyOtelBatch, ValidatedOtelJson,
};

use std::sync::Arc;
use std::time::Duration;

use napi::bindgen_prelude::*;
use napi_derive::napi;

/// A complete ClickHouse Native request body and its row count.
///
/// The buffer is created only after the async Rust encoder has finished. The JS transport can
/// retain it for retries without retaining the input rows or any NAPI handles.
#[napi(object)]
pub struct NativeEventBlock {
    pub bytes: Buffer,
    pub row_count: u32,
}

/// Identifiers used by ingestion retry and drop logging.
#[napi(object)]
pub struct PreparedEventIds {
    #[napi(js_name = "project_id")]
    pub project_id: String,
    #[napi(js_name = "trace_id")]
    pub trace_id: String,
    pub id: String,
}

/// A snapshot of one finalized event row, retained until its JS handle and any encoder tasks drop it.
#[napi]
pub struct PreparedEvent {
    row: Arc<native_schema::PreparedEventRow>,
    memory: Arc<native_memory::NativeMemory>,
}

#[napi]
impl PreparedEvent {
    #[napi(getter)]
    pub fn ids(&self) -> PreparedEventIds {
        PreparedEventIds {
            project_id: self.row.project_id.clone(),
            trace_id: self.row.trace_id.clone(),
            id: self.row.span_id.clone(),
        }
    }

    #[napi]
    pub fn columns() -> Vec<PreparedEventColumn> {
        native_schema::PreparedEventRow::columns()
            .into_iter()
            .map(|(name, column_type, uses_default)| PreparedEventColumn {
                name,
                column_type,
                uses_default,
            })
            .collect()
    }
}

/// ClickHouse column metadata generated from the prepared-row schema.
#[napi(object)]
pub struct PreparedEventColumn {
    pub name: String,
    pub column_type: String,
    pub uses_default: bool,
}

pub struct EncodeClickhouseEventsTask {
    rows: Vec<Arc<native_schema::PreparedEventRow>>,
    max_rows_per_block: usize,
    _memory: Vec<Arc<native_memory::NativeMemory>>,
}

impl Task for EncodeClickhouseEventsTask {
    type Output = Vec<native_codec::EncodedBlock>;
    type JsValue = Vec<NativeEventBlock>;

    fn compute(&mut self) -> Result<Self::Output> {
        std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            native_codec::encode_v4_native_blocks(&self.rows, self.max_rows_per_block)
        }))
        .map_err(|_| Error::from_reason("native encoding task panicked"))?
        .map_err(Error::from_reason)
    }

    fn resolve(&mut self, _env: Env, output: Self::Output) -> Result<Self::JsValue> {
        output
            .into_iter()
            .map(|block| {
                let row_count = u32::try_from(block.row_count)
                    .map_err(|_| Error::from_reason("Native block row count exceeds UInt32"))?;
                // napi wraps the owned Vec in a JS Buffer whose GC finalizer frees it.
                // If the runtime forbids external buffers, napi-rs copies it instead.
                Ok(NativeEventBlock {
                    bytes: Buffer::from(block.bytes),
                    row_count,
                })
            })
            .collect()
    }
}

fn checked_max_rows_per_block(value: f64) -> Result<usize> {
    const MAX_SAFE_INTEGER: f64 = 9_007_199_254_740_991.0;
    if !value.is_finite() || value <= 0.0 || value.fract() != 0.0 {
        return Err(Error::from_reason(
            "maxRowsPerBlock must be a positive safe integer",
        ));
    }
    if value > MAX_SAFE_INTEGER {
        return Err(Error::from_reason(
            "maxRowsPerBlock must be no greater than Number.MAX_SAFE_INTEGER",
        ));
    }
    usize::try_from(value as u64)
        .map_err(|_| Error::from_reason("maxRowsPerBlock does not fit in a native usize"))
}

/// Encode prepared event handles as Native blocks.
///
/// The array is the batch merge point. Each handle already owns an immutable typed row, so the
/// async task only clones its Arc and never reads or copies row fields.
#[napi(
    ts_args_type = "rows: PreparedEvent[], maxRowsPerBlock: number",
    ts_return_type = "Promise<NativeEventBlock[]>"
)]
pub fn encode_clickhouse_events(
    rows: Array<'_>,
    max_rows_per_block: f64,
) -> Result<AsyncTask<EncodeClickhouseEventsTask>> {
    let max_rows_per_block = checked_max_rows_per_block(max_rows_per_block)?;
    let mut prepared_rows = Vec::with_capacity(rows.len() as usize);
    let mut memory = Vec::with_capacity(rows.len() as usize);
    // napi's Array is a JS handle with indexed access, not a Rust slice with an iterator.
    // Retain each immutable Rust row for the background task before leaving the JS thread:
    // Arc::clone increments a reference count without copying fields, and keeps the row alive
    // even if Node collects its PreparedEvent wrapper. No JS handles enter the task.
    for index in 0..rows.len() {
        let event = rows
            .get::<ClassInstance<'_, PreparedEvent>>(index)?
            .ok_or_else(|| Error::from_reason(format!("missing row at index {index}")))?;
        prepared_rows.push(Arc::clone(&event.row));
        memory.push(Arc::clone(&event.memory));
    }

    Ok(AsyncTask::new(EncodeClickhouseEventsTask {
        rows: prepared_rows,
        max_rows_per_block,
        _memory: memory,
    }))
}

/// Overrides for [`init_telemetry`]. Everything left unset comes from the
/// environment: `DD_DOGSTATSD_HOST` / `DD_AGENT_HOST` and `DD_DOGSTATSD_PORT`
/// for the agent, `DD_ENV`, `DD_SERVICE`, `DD_VERSION`, `DD_TAGS` for global
/// tags, `LANGFUSE_LOG_LEVEL`, `LANGFUSE_LOG_FORMAT` and `RUST_LOG` for logs.
#[napi(object)]
#[derive(Default)]
pub struct TelemetryOptions {
    /// DogStatsD endpoint as `host:port`.
    pub dogstatsd_address: Option<String>,
    /// How often aggregated metrics are flushed to the agent, in milliseconds.
    pub flush_interval_ms: Option<u32>,
}

/// Installs the metrics exporter and the log subscriber for native code. Call
/// it once at process start; later calls return the first call's outcome.
#[napi]
pub fn init_telemetry(options: Option<TelemetryOptions>) -> Result<()> {
    let options = options.unwrap_or_default();
    telemetry::init(telemetry::Config {
        dogstatsd_address: options.dogstatsd_address,
        flush_interval: options
            .flush_interval_ms
            .map(|ms| Duration::from_millis(u64::from(ms))),
    })
    .map_err(|message| Error::new(Status::GenericFailure, message))
}

/// Hello-world entry point. It proves that the worker can load and call the
/// addon and that native code reports through the same telemetry as the rest
/// of the worker: one increment of the `langfuse.native.hello_calls` counter
/// tagged with `source`, plus a debug-level log line. The worker calls this on
/// every health probe, so the log line stays below the default level.
#[napi]
pub fn hello(source: String) {
    tracing::debug!(source, "hello from the native addon");
    metrics::counter!("langfuse.native.hello_calls", "source" => source).increment(1);
}

/// Return whether known media replacements explain the entire TypeScript/Rust
/// stored-input mismatch.
#[napi(ts_return_type = "Promise<boolean>")]
pub fn shadow_input_mismatch_rule(
    file_key: String,
    ts: String,
    rust: String,
) -> AsyncTask<native_task::OwnedTask<bool>> {
    AsyncTask::new(native_task::OwnedTask::new(move || {
        let rule = otel_media::input_mismatch_rule(&ts, &rust);
        if let Some(rule) = rule {
            tracing::info!(
                fileKey = %file_key,
                rule = %rule,
                "OTEL shadow input difference explained"
            );
        }
        Ok(rule.is_some())
    }))
}
