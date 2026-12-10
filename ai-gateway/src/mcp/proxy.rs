use std::{
    pin::Pin,
    task::{Context, Poll},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use axum::{
    Json,
    body::{Body, Bytes},
    extract::Request,
    http::{HeaderMap, HeaderName, HeaderValue, StatusCode, header},
    response::{IntoResponse, Response},
};
use futures_util::{Stream, StreamExt};
use reqwest::Url;
use serde_json::{Value, json};
use tokio::sync::mpsc;

use crate::{
    correlation::RequestCorrelation,
    cpu::{CpuClass, CpuJob},
    http::{InferenceHttpError, read_request_body},
    inference::{InferenceService, MemoryReservation},
    observability::{ErrorOrigin, Wait},
    resolution::{McpAuthType, McpResolvedContext, McpServerTarget, ResolutionError},
    telemetry::{DeliveryContext, McpCallFacts, McpObservationKind, Telemetry},
};

use super::protocol::{
    CapabilityDecision, MCP_METHOD_HEADER, MCP_NAME_HEADER, MCP_PARAM_HEADER_PREFIX,
    MCP_PROTOCOL_VERSION, MCP_PROTOCOL_VERSION_HEADER, ParsedMcpRequest,
    check_request_capabilities, extract_response_outcome, filter_upstream_json_response,
    parse_mcp_request, validate_http_headers,
};

const MAX_MCP_RESPONSE_BYTES: usize = 16 * 1024 * 1024;
const MAX_SSE_EVENT_BYTES: usize = 4 * 1024 * 1024;
const SSE_CHANNEL_CAPACITY: usize = 32;

const FORWARDED_TRACE_HEADERS: &[&str] = &["traceparent", "tracestate", "baggage"];

enum UpstreamReadError {
    Timeout,
    Capacity,
    Transport,
}

impl UpstreamReadError {
    fn details(self) -> (StatusCode, &'static str, &'static str) {
        match self {
            Self::Timeout => (
                StatusCode::GATEWAY_TIMEOUT,
                "upstream_timeout",
                "Upstream MCP response timed out",
            ),
            Self::Capacity => (
                StatusCode::SERVICE_UNAVAILABLE,
                "capacity",
                "Gateway is at capacity",
            ),
            Self::Transport => (
                StatusCode::BAD_GATEWAY,
                "upstream_read_error",
                "Upstream MCP response could not be read",
            ),
        }
    }
}

enum ProcessedUpstreamBody {
    Json {
        bytes: Vec<u8>,
        rpc_is_error: bool,
        rpc_error_message: Option<String>,
        output: Option<Value>,
    },
    Raw(Bytes),
}

pub(crate) fn http_error_response(
    error: &InferenceHttpError,
    correlation: &RequestCorrelation,
) -> Response {
    let (origin, reason) = error.origin();
    correlation.observation().record_error(origin, reason);
    let (status, message, _, code) = error.classify();
    if let InferenceHttpError::Resolution(ResolutionError::RateLimited(limit)) = error {
        let mut response = json_http_error(status, code, limit.message());
        response
            .headers_mut()
            .insert(header::RETRY_AFTER, limit.retry_after_secs().into());
        return response;
    }
    json_http_error(status, code, message)
}

pub(crate) async fn handle_mcp_post(
    inference: &InferenceService,
    gateway_key: &str,
    server_name: &str,
    request: Request,
    correlation: &mut RequestCorrelation,
) -> Response {
    if !crate::transport::identity_encoding(request.headers()) {
        return http_error_response(&InferenceHttpError::UnsupportedEncoding, correlation);
    }

    if let Err(rejection) = validate_http_headers(request.headers()) {
        return json_mcp_response(rejection.status, rejection.body);
    }

    let reservation = match inference.try_reserve_memory("mcp_request") {
        Ok(reservation) => reservation,
        Err(error) => return resolution_error_response(&error, correlation),
    };

    let (parts, body) = request.into_parts();
    let started_body = Instant::now();
    let read = read_request_body(
        body,
        &parts.headers,
        inference.max_request_bytes(),
        reservation,
    )
    .await;
    correlation
        .observation()
        .record_wait(Wait::RequestBody, started_body.elapsed());
    let (bytes, reservation) = match read {
        Ok(result) => result,
        Err(error) => return http_error_response(&error, correlation),
    };

    let request_bytes = bytes.len();
    correlation
        .observation()
        .record_request_bytes(request_bytes);

    let parse_headers = parts.headers.clone();
    let (parsed_result, reservation) = match inference
        .run_cpu(
            CpuJob::ParseRequest,
            CpuClass::Standard,
            request_bytes,
            move || (parse_mcp_request(&parse_headers, &bytes), reservation),
        )
        .await
    {
        Ok(result) => result,
        Err(error) => return resolution_error_response(&error, correlation),
    };
    let parsed = match parsed_result {
        Ok(parsed) => parsed,
        Err(rejection) => return json_mcp_response(rejection.status, rejection.body),
    };

    let resolved = match inference
        .resolve_mcp(gateway_key, server_name, request_bytes, correlation)
        .await
    {
        Ok(resolved) => resolved,
        Err(error) => {
            if let ResolutionError::RateLimited(limit) = &error {
                correlation.record_rate_limit(limit);
            }
            return resolution_error_response(&error, correlation);
        }
    };

    correlation.record_mcp_resolution(&resolved);

    // Public servers only (auth_type == None); enforced explicitly for future auth extensions.
    match resolved.server().auth_type() {
        McpAuthType::None => {}
    }

    let (parsed, decision, reservation) = match evaluate_capabilities_on_cpu(
        inference,
        parsed,
        resolved.server(),
        request_bytes,
        reservation,
    )
    .await
    {
        Ok(result) => result,
        Err(error) => return resolution_error_response(&error, correlation),
    };

    let forward_body = match decision {
        CapabilityDecision::Forward(body) => body,
        CapabilityDecision::Synthetic(body) => {
            return json_mcp_response(StatusCode::OK, body);
        }
        CapabilityDecision::DropNotification => {
            return accepted_response();
        }
    };

    forward_mcp_request(
        inference,
        &parts.headers,
        resolved,
        parsed,
        forward_body,
        reservation,
        correlation,
    )
    .await
}

async fn evaluate_capabilities_on_cpu(
    inference: &InferenceService,
    parsed: ParsedMcpRequest,
    server: &McpServerTarget,
    request_bytes: usize,
    reservation: MemoryReservation,
) -> Result<(ParsedMcpRequest, CapabilityDecision, MemoryReservation), ResolutionError> {
    let server = server.clone();
    inference
        .run_cpu(
            CpuJob::ParseRequest,
            CpuClass::Standard,
            request_bytes,
            move || {
                let mut parsed = parsed;
                let decision = check_request_capabilities(&mut parsed, &server);
                (parsed, decision, reservation)
            },
        )
        .await
}

async fn forward_mcp_request(
    inference: &InferenceService,
    incoming_headers: &HeaderMap,
    resolved: McpResolvedContext,
    parsed: ParsedMcpRequest,
    forward_body: Vec<u8>,
    reservation: MemoryReservation,
    correlation: &mut RequestCorrelation,
) -> Response {
    let Ok(upstream_url) = Url::parse(resolved.server().url()) else {
        return mcp_http_error(
            StatusCode::BAD_GATEWAY,
            "invalid_upstream_url",
            "Configured MCP server URL is invalid",
            correlation,
        );
    };

    if inference
        .mcp_outbound_policy()
        .check_url(&upstream_url)
        .is_err()
    {
        return mcp_http_error(
            StatusCode::BAD_GATEWAY,
            "blocked_upstream_url",
            "Configured MCP server destination is not allowed",
            correlation,
        );
    }

    let delivery = parsed
        .observation_kind()
        .and_then(|_| DeliveryContext::from_mcp(&resolved, &parsed.trace_headers));
    if let Some(delivery) = &delivery {
        correlation.record_generation(delivery.generation_ids());
    }

    let start_time_unix_ms = now_unix_ms();
    let started = Instant::now();
    let execution_limits = inference.mcp_execution_limits();

    let upstream_response = match send_upstream_request(
        inference,
        upstream_url,
        incoming_headers,
        &parsed,
        forward_body,
        execution_limits.stall_timeout,
    )
    .await
    {
        Ok(response) => response,
        Err((status, code, message)) => {
            record_mcp_telemetry(
                inference.telemetry_ref(),
                delivery,
                &resolved,
                &parsed,
                correlation.id(),
                start_time_unix_ms,
                duration_ms(started),
                Some(status.as_u16()),
                true,
                Some(message.to_owned()),
                None,
            );
            return mcp_http_error(status, code, message, correlation);
        }
    };

    if parsed.is_notification() && upstream_response.status() == StatusCode::ACCEPTED {
        return accepted_response();
    }

    if is_sse_content_type(upstream_response.headers()) {
        return relay_sse_response(
            upstream_response,
            resolved,
            parsed,
            reservation,
            inference.telemetry(),
            delivery,
            correlation.id().to_owned(),
            start_time_unix_ms,
            started,
            execution_limits.max_execution_time,
            execution_limits.stall_timeout,
        );
    }

    handle_buffered_upstream_response(
        inference,
        upstream_response,
        &resolved,
        &parsed,
        reservation,
        delivery,
        correlation,
        start_time_unix_ms,
        started,
        execution_limits.max_execution_time,
    )
    .await
}

async fn send_upstream_request(
    inference: &InferenceService,
    upstream_url: Url,
    incoming_headers: &HeaderMap,
    parsed: &ParsedMcpRequest,
    forward_body: Vec<u8>,
    stall_timeout: Duration,
) -> Result<reqwest::Response, (StatusCode, &'static str, &'static str)> {
    let upstream_headers = build_upstream_headers(incoming_headers, parsed);
    let upstream_request = inference
        .mcp_client()
        .post(upstream_url)
        .headers(upstream_headers)
        .body(forward_body);
    match tokio::time::timeout(stall_timeout, upstream_request.send()).await {
        Ok(Ok(response)) => Ok(response),
        Ok(Err(error)) if error.is_timeout() => Err((
            StatusCode::GATEWAY_TIMEOUT,
            "upstream_timeout",
            "Upstream MCP server timed out",
        )),
        Ok(Err(_)) => Err((
            StatusCode::BAD_GATEWAY,
            "upstream_transport_error",
            "Upstream MCP server request failed",
        )),
        Err(_) => Err((
            StatusCode::GATEWAY_TIMEOUT,
            "upstream_timeout",
            "Upstream MCP server timed out",
        )),
    }
}

#[expect(
    clippy::too_many_arguments,
    reason = "finalizes non-SSE upstream MCP response and records telemetry"
)]
async fn handle_buffered_upstream_response(
    inference: &InferenceService,
    upstream_response: reqwest::Response,
    resolved: &McpResolvedContext,
    parsed: &ParsedMcpRequest,
    mut reservation: MemoryReservation,
    delivery: Option<DeliveryContext>,
    correlation: &RequestCorrelation,
    start_time_unix_ms: u64,
    started: Instant,
    max_execution_time: Duration,
) -> Response {
    let upstream_status = upstream_response.status();
    let content_type = upstream_response
        .headers()
        .get(header::CONTENT_TYPE)
        .cloned();
    let remaining_budget = max_execution_time.saturating_sub(started.elapsed());
    let body_bytes =
        match read_bounded_upstream_body(upstream_response, remaining_budget, &mut reservation)
            .await
        {
            Ok(bytes) => bytes,
            Err(error) => {
                let (status, code, message) = error.details();
                record_mcp_telemetry(
                    inference.telemetry_ref(),
                    delivery,
                    resolved,
                    parsed,
                    correlation.id(),
                    start_time_unix_ms,
                    duration_ms(started),
                    Some(status.as_u16()),
                    true,
                    Some(message.to_owned()),
                    None,
                );
                return mcp_http_error(status, code, message, correlation);
            }
        };

    let http_is_error = upstream_status.is_client_error() || upstream_status.is_server_error();
    let body_len = body_bytes.len();
    let method = parsed.method.clone();
    let server = resolved.server().clone();
    let (processed, _reservation) = match inference
        .run_cpu(
            CpuJob::ParseRequest,
            CpuClass::Standard,
            body_len,
            move || {
                let processed = process_buffered_response(body_bytes, &method, &server);
                (processed, reservation)
            },
        )
        .await
    {
        Ok(result) => result,
        Err(error) => return resolution_error_response(&error, correlation),
    };

    match processed {
        ProcessedUpstreamBody::Json {
            bytes,
            rpc_is_error,
            rpc_error_message,
            output,
        } => {
            let error_message = rpc_error_message.or_else(|| {
                http_is_error.then(|| format!("Upstream MCP HTTP {}", upstream_status.as_u16()))
            });
            record_mcp_telemetry(
                inference.telemetry_ref(),
                delivery,
                resolved,
                parsed,
                correlation.id(),
                start_time_unix_ms,
                duration_ms(started),
                Some(upstream_status.as_u16()),
                http_is_error || rpc_is_error,
                error_message,
                output,
            );
            json_bytes_mcp_response(upstream_status, bytes)
        }
        ProcessedUpstreamBody::Raw(raw_bytes) => {
            record_mcp_telemetry(
                inference.telemetry_ref(),
                delivery,
                resolved,
                parsed,
                correlation.id(),
                start_time_unix_ms,
                duration_ms(started),
                Some(upstream_status.as_u16()),
                http_is_error,
                http_is_error.then(|| format!("Upstream MCP HTTP {}", upstream_status.as_u16())),
                None,
            );
            raw_mcp_response(upstream_status, raw_bytes, content_type)
        }
    }
}

fn raw_mcp_response(
    status: StatusCode,
    raw_bytes: Bytes,
    content_type: Option<HeaderValue>,
) -> Response {
    let mut response = (status, raw_bytes).into_response();
    if let Some(content_type) = content_type {
        response
            .headers_mut()
            .insert(header::CONTENT_TYPE, content_type);
    }
    response.headers_mut().insert(
        HeaderName::from_static(MCP_PROTOCOL_VERSION_HEADER),
        HeaderValue::from_static(MCP_PROTOCOL_VERSION),
    );
    response
}

fn process_buffered_response(
    body_bytes: Bytes,
    method: &str,
    server: &McpServerTarget,
) -> ProcessedUpstreamBody {
    if body_bytes.is_empty() {
        return ProcessedUpstreamBody::Raw(body_bytes);
    }
    let Ok(json_value) = serde_json::from_slice::<Value>(&body_bytes) else {
        return ProcessedUpstreamBody::Raw(body_bytes);
    };
    let filtered = filter_upstream_json_response(json_value, method, server);
    let (rpc_is_error, rpc_error_message, output) = extract_response_outcome(&filtered);
    let Ok(bytes) = serde_json::to_vec(&filtered) else {
        return ProcessedUpstreamBody::Raw(body_bytes);
    };
    ProcessedUpstreamBody::Json {
        bytes,
        rpc_is_error,
        rpc_error_message,
        output,
    }
}

#[expect(
    clippy::too_many_arguments,
    reason = "streams SSE response while carrying telemetry context and memory reservation"
)]
fn relay_sse_response(
    upstream: reqwest::Response,
    resolved: McpResolvedContext,
    parsed: ParsedMcpRequest,
    mut reservation: MemoryReservation,
    telemetry: Option<Telemetry>,
    delivery: Option<DeliveryContext>,
    request_id: String,
    start_time_unix_ms: u64,
    started: Instant,
    max_execution_time: Duration,
    stall_timeout: Duration,
) -> Response {
    let status = upstream.status();
    let (tx, rx) = mpsc::channel::<Result<Bytes, std::io::Error>>(SSE_CHANNEL_CAPACITY);

    tokio::spawn(async move {
        let (final_outcome, stream_error) = pump_sse_stream(
            upstream,
            resolved.server(),
            &parsed.method,
            &tx,
            &mut reservation,
            started + max_execution_time,
            stall_timeout,
        )
        .await;
        drop(reservation);

        let http_is_error = status.is_client_error() || status.is_server_error();
        let (rpc_is_error, rpc_error_message, output) =
            final_outcome.unwrap_or((false, None, None));
        let is_error = http_is_error || rpc_is_error || stream_error.is_some();
        let error_message = stream_error
            .or(rpc_error_message)
            .or_else(|| http_is_error.then(|| format!("Upstream MCP HTTP {}", status.as_u16())));
        record_mcp_telemetry(
            telemetry.as_ref(),
            delivery,
            &resolved,
            &parsed,
            &request_id,
            start_time_unix_ms,
            duration_ms(started),
            Some(status.as_u16()),
            is_error,
            error_message,
            output,
        );
    });

    let mut response = Response::new(Body::from_stream(SseStream(rx)));
    *response.status_mut() = status;
    let headers = response.headers_mut();
    headers.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("text/event-stream"),
    );
    headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-cache"));
    headers.insert(
        HeaderName::from_static("x-accel-buffering"),
        HeaderValue::from_static("no"),
    );
    headers.insert(
        HeaderName::from_static(MCP_PROTOCOL_VERSION_HEADER),
        HeaderValue::from_static(MCP_PROTOCOL_VERSION),
    );
    response
}

type SseOutcome = (bool, Option<String>, Option<Value>);

async fn pump_sse_stream(
    upstream: reqwest::Response,
    server: &McpServerTarget,
    method: &str,
    tx: &mpsc::Sender<Result<Bytes, std::io::Error>>,
    reservation: &mut MemoryReservation,
    deadline: Instant,
    stall_timeout: Duration,
) -> (Option<SseOutcome>, Option<String>) {
    let mut stream = upstream.bytes_stream();
    let mut buffer = Vec::<u8>::new();
    let mut reserved_sse_capacity = 0usize;
    let mut scanned = 0usize;
    let mut final_outcome: Option<SseOutcome> = None;
    let mut stream_error: Option<String> = None;

    'relay: loop {
        let now = Instant::now();
        if now >= deadline {
            stream_error = Some("Upstream MCP SSE stream exceeded max execution time".to_owned());
            break;
        }
        let step_timeout = stall_timeout.min(deadline.saturating_duration_since(now));
        match tokio::time::timeout(step_timeout, stream.next()).await {
            Ok(Some(Ok(chunk))) => {
                let Some(total) = buffer.len().checked_add(chunk.len()) else {
                    stream_error = Some("Upstream MCP SSE event exceeded size limit".to_owned());
                    break;
                };
                if total > MAX_SSE_EVENT_BYTES {
                    stream_error = Some("Upstream MCP SSE event exceeded size limit".to_owned());
                    break;
                }
                if reserve_buffer_capacity(
                    &mut buffer,
                    total,
                    MAX_SSE_EVENT_BYTES,
                    reservation,
                    &mut reserved_sse_capacity,
                )
                .is_err()
                {
                    stream_error =
                        Some("Gateway memory budget exhausted during SSE stream".to_owned());
                    break;
                }
                buffer.extend_from_slice(&chunk);
                while let Some(frame) = take_next_sse_frame(&mut buffer, &mut scanned) {
                    let transformed =
                        transform_sse_frame(&frame, method, server, &mut final_outcome);
                    if tx.send(Ok(Bytes::from(transformed))).await.is_err() {
                        break 'relay;
                    }
                }
            }
            Ok(Some(Err(_))) => {
                stream_error = Some("Upstream MCP SSE stream transport error".to_owned());
                break;
            }
            Ok(None) => {
                if !buffer.is_empty() {
                    let transformed =
                        transform_sse_frame(&buffer, method, server, &mut final_outcome);
                    let _ = tx.send(Ok(Bytes::from(transformed))).await;
                }
                break;
            }
            Err(_) => {
                stream_error = Some("Upstream MCP SSE stream stalled".to_owned());
                break;
            }
        }
    }

    (final_outcome, stream_error)
}

struct SseStream(mpsc::Receiver<Result<Bytes, std::io::Error>>);

impl Stream for SseStream {
    type Item = Result<Bytes, std::io::Error>;

    fn poll_next(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Option<Self::Item>> {
        self.0.poll_recv(cx)
    }
}

pub(super) fn take_next_sse_frame(buffer: &mut Vec<u8>, scanned: &mut usize) -> Option<Vec<u8>> {
    let start = scanned.saturating_sub(3).min(buffer.len());
    let slice = buffer.get(start..)?;
    let lf_pos = slice
        .windows(2)
        .position(|window| window == b"\n\n")
        .map(|pos| start + pos + 2);
    let crlf_pos = slice
        .windows(4)
        .position(|window| window == b"\r\n\r\n")
        .map(|pos| start + pos + 4);
    let end = match (lf_pos, crlf_pos) {
        (Some(lf), Some(crlf)) => lf.min(crlf),
        (Some(end), None) | (None, Some(end)) => end,
        (None, None) => {
            *scanned = buffer.len();
            return None;
        }
    };
    *scanned = 0;
    Some(buffer.drain(..end).collect())
}

fn transform_sse_frame(
    frame: &[u8],
    method: &str,
    server: &McpServerTarget,
    final_outcome: &mut Option<(bool, Option<String>, Option<Value>)>,
) -> Vec<u8> {
    let Ok(text) = std::str::from_utf8(frame) else {
        return frame.to_vec();
    };
    let mut non_data_lines = Vec::new();
    let mut data_lines = Vec::new();
    for line in text.split('\n') {
        let stripped = line.strip_suffix('\r').unwrap_or(line);
        if stripped.is_empty() {
            continue;
        }
        if let Some(rest) = stripped.strip_prefix("data:") {
            data_lines.push(rest.strip_prefix(' ').unwrap_or(rest));
        } else {
            non_data_lines.push(stripped);
        }
    }
    if data_lines.is_empty() {
        return frame.to_vec();
    }
    let payload = data_lines.join("\n");
    let Ok(json_value) = serde_json::from_str::<Value>(&payload) else {
        return frame.to_vec();
    };

    let filtered = filter_upstream_json_response(json_value, method, server);
    if filtered.get("result").is_some() || filtered.get("error").is_some() {
        *final_outcome = Some(extract_response_outcome(&filtered));
    }

    let mut rendered = String::new();
    for line in non_data_lines {
        rendered.push_str(line);
        rendered.push('\n');
    }
    rendered.push_str("data: ");
    rendered.push_str(&filtered.to_string());
    rendered.push_str("\n\n");
    rendered.into_bytes()
}

fn build_upstream_headers(incoming: &HeaderMap, parsed: &ParsedMcpRequest) -> HeaderMap {
    let mut headers = HeaderMap::new();
    headers.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("application/json"),
    );
    let accept = incoming
        .get(header::ACCEPT)
        .cloned()
        .unwrap_or_else(|| HeaderValue::from_static("application/json, text/event-stream"));
    headers.insert(header::ACCEPT, accept);
    headers.insert(
        HeaderName::from_static(MCP_PROTOCOL_VERSION_HEADER),
        HeaderValue::from_static(MCP_PROTOCOL_VERSION),
    );
    if let Ok(method_value) = HeaderValue::from_str(&parsed.method) {
        headers.insert(HeaderName::from_static(MCP_METHOD_HEADER), method_value);
    }
    if let Some(target_name) = &parsed.target_name
        && let Ok(name_value) = HeaderValue::from_str(target_name)
    {
        headers.insert(HeaderName::from_static(MCP_NAME_HEADER), name_value);
    }

    for (name, value) in incoming {
        let lower = name.as_str();
        if lower.starts_with(MCP_PARAM_HEADER_PREFIX) || FORWARDED_TRACE_HEADERS.contains(&lower) {
            headers.append(name.clone(), value.clone());
        }
    }

    headers
}

#[expect(
    clippy::too_many_arguments,
    reason = "maps resolved MCP request and outcome into OTLP telemetry facts"
)]
fn record_mcp_telemetry(
    telemetry: Option<&Telemetry>,
    delivery: Option<DeliveryContext>,
    resolved: &McpResolvedContext,
    parsed: &ParsedMcpRequest,
    request_id: &str,
    start_time_unix_ms: u64,
    duration_ms: u64,
    http_status: Option<u16>,
    is_error: bool,
    error_message: Option<String>,
    output: Option<Value>,
) {
    let (Some(telemetry), Some(delivery), Some(observation_kind)) =
        (telemetry, delivery, parsed.observation_kind())
    else {
        return;
    };
    record_mcp_span(
        telemetry,
        delivery,
        observation_kind,
        resolved,
        parsed,
        request_id,
        start_time_unix_ms,
        duration_ms,
        http_status,
        is_error,
        error_message,
        output,
    );
}

#[expect(
    clippy::too_many_arguments,
    reason = "assembles McpCallFacts fields without introducing an intermediate wrapper"
)]
fn record_mcp_span(
    telemetry: &Telemetry,
    delivery: DeliveryContext,
    observation_kind: McpObservationKind,
    resolved: &McpResolvedContext,
    parsed: &ParsedMcpRequest,
    request_id: &str,
    start_time_unix_ms: u64,
    duration_ms: u64,
    http_status: Option<u16>,
    is_error: bool,
    error_message: Option<String>,
    output: Option<Value>,
) {
    let facts = McpCallFacts {
        server_id: resolved.server().id().to_owned(),
        server_name: resolved.server().name().to_owned(),
        method: parsed.method.clone(),
        target_name: parsed.target_name.clone(),
        observation_kind,
        organization_id: resolved.attribution().organization_id().as_str().to_owned(),
        api_key_id: resolved.attribution().api_key_id().to_owned(),
        request_id: request_id.to_owned(),
        ingestion_mode: resolved.ingestion_mode(),
        start_time_unix_ms,
        duration_ms,
        http_status,
        is_error,
        error_message,
        input: parsed.params_snapshot.clone(),
        output,
    };
    telemetry.record_mcp(delivery, facts);
}

fn reserve_buffer_capacity(
    buffer: &mut Vec<u8>,
    total: usize,
    capacity_limit: usize,
    reservation: &mut MemoryReservation,
    reserved_capacity: &mut usize,
) -> Result<(), ResolutionError> {
    if total <= buffer.capacity() {
        return Ok(());
    }
    let capacity = buffer
        .capacity()
        .saturating_mul(2)
        .clamp(total, capacity_limit.max(total));
    if let Some(additional) = capacity.checked_sub(*reserved_capacity)
        && additional > 0
    {
        reservation.try_reserve_additional(additional, "mcp_response")?;
        *reserved_capacity = capacity;
    }
    buffer.reserve_exact(capacity - buffer.len());
    Ok(())
}

async fn read_bounded_upstream_body(
    mut response: reqwest::Response,
    timeout: Duration,
    reservation: &mut MemoryReservation,
) -> Result<Bytes, UpstreamReadError> {
    tokio::time::timeout(timeout, async {
        let declared = response
            .content_length()
            .and_then(|len| usize::try_from(len).ok());
        if declared.is_some_and(|len| len > MAX_MCP_RESPONSE_BYTES) {
            return Err(UpstreamReadError::Transport);
        }
        let capacity_limit = declared.unwrap_or(MAX_MCP_RESPONSE_BYTES);
        let mut bytes = Vec::new();
        let mut reserved_capacity = 0usize;
        while let Some(chunk) = response
            .chunk()
            .await
            .map_err(|_| UpstreamReadError::Transport)?
        {
            if chunk.len() > MAX_MCP_RESPONSE_BYTES.saturating_sub(bytes.len()) {
                return Err(UpstreamReadError::Transport);
            }
            let total = bytes.len() + chunk.len();
            reserve_buffer_capacity(
                &mut bytes,
                total,
                capacity_limit,
                reservation,
                &mut reserved_capacity,
            )
            .map_err(|_| UpstreamReadError::Capacity)?;
            bytes.extend_from_slice(&chunk);
        }
        Ok(Bytes::from(bytes))
    })
    .await
    .map_err(|_| UpstreamReadError::Timeout)?
}

fn is_sse_content_type(headers: &HeaderMap) -> bool {
    headers
        .get(header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .and_then(|raw| raw.split(';').next())
        .is_some_and(|media| media.trim().eq_ignore_ascii_case("text/event-stream"))
}

fn accepted_response() -> Response {
    let mut response = StatusCode::ACCEPTED.into_response();
    response.headers_mut().insert(
        HeaderName::from_static(MCP_PROTOCOL_VERSION_HEADER),
        HeaderValue::from_static(MCP_PROTOCOL_VERSION),
    );
    response
}

fn json_mcp_response(status: StatusCode, body: Value) -> Response {
    let mut response = (status, Json(body)).into_response();
    response.headers_mut().insert(
        HeaderName::from_static(MCP_PROTOCOL_VERSION_HEADER),
        HeaderValue::from_static(MCP_PROTOCOL_VERSION),
    );
    response
}

fn json_bytes_mcp_response(status: StatusCode, body: Vec<u8>) -> Response {
    let mut response = (status, Bytes::from(body)).into_response();
    let headers = response.headers_mut();
    headers.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("application/json"),
    );
    headers.insert(
        HeaderName::from_static(MCP_PROTOCOL_VERSION_HEADER),
        HeaderValue::from_static(MCP_PROTOCOL_VERSION),
    );
    response
}

fn json_http_error(status: StatusCode, code: &'static str, message: &str) -> Response {
    json_mcp_response(
        status,
        json!({
            "error": {
                "code": code,
                "message": message,
            }
        }),
    )
}

fn mcp_http_error(
    status: StatusCode,
    code: &'static str,
    message: &str,
    correlation: &RequestCorrelation,
) -> Response {
    correlation
        .observation()
        .record_error(ErrorOrigin::Gateway, code);
    json_http_error(status, code, message)
}

fn resolution_error_response(
    error: &ResolutionError,
    correlation: &RequestCorrelation,
) -> Response {
    let (origin, reason) = crate::inference::resolution_origin(error);
    correlation.observation().record_error(origin, reason);

    let (status, code, message) = match error {
        ResolutionError::InvalidCredential | ResolutionError::Authentication => (
            StatusCode::UNAUTHORIZED,
            "invalid_api_key",
            "Invalid gateway credential",
        ),
        ResolutionError::McpNotEnabled => (
            StatusCode::FORBIDDEN,
            "mcp_not_enabled",
            "MCP gateway is not enabled in this environment",
        ),
        ResolutionError::Forbidden => (
            StatusCode::FORBIDDEN,
            "permission_denied",
            "Gateway access forbidden",
        ),
        ResolutionError::McpServerNotFound | ResolutionError::NoRoute => (
            StatusCode::NOT_FOUND,
            "mcp_server_not_found",
            "MCP server not found",
        ),
        ResolutionError::RateLimited(limit) => {
            let mut response = json_http_error(
                StatusCode::TOO_MANY_REQUESTS,
                "rate_limit_exceeded",
                limit.message(),
            );
            response
                .headers_mut()
                .insert(header::RETRY_AFTER, limit.retry_after_secs().into());
            return response;
        }
        ResolutionError::InvalidRequest => (
            StatusCode::BAD_REQUEST,
            "invalid_request",
            "Invalid MCP gateway request",
        ),
        ResolutionError::Timeout => (
            StatusCode::GATEWAY_TIMEOUT,
            "resolution_timeout",
            "Gateway resolution timed out",
        ),
        ResolutionError::Busy
        | ResolutionError::Unavailable
        | ResolutionError::Transport
        | ResolutionError::Configuration
        | ResolutionError::InvalidResponse
        | ResolutionError::ResponseTooLarge
        | ResolutionError::ModelNotAllowed
        | ResolutionError::ReasoningLevelNotAllowed
        | ResolutionError::FastModeNotAllowed
        | ResolutionError::SpendLimitExceeded(_)
        | ResolutionError::SpendLimitUnavailable
        | ResolutionError::SpendLimitUnpricedModel
        | ResolutionError::GuardrailBlocked(_) => (
            StatusCode::SERVICE_UNAVAILABLE,
            "service_unavailable",
            "MCP gateway is temporarily unavailable",
        ),
    };

    json_http_error(status, code, message)
}

fn now_unix_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .ok()
        .and_then(|duration| u64::try_from(duration.as_millis()).ok())
        .unwrap_or(0)
}

fn duration_ms(started: Instant) -> u64 {
    u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX)
}
