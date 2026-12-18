use std::{
    io::{self, BufWriter, Write},
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use axum::{
    body::Bytes,
    http::{HeaderValue, header},
};
use flate2::{Compression, write::GzEncoder};
use reqwest::{Client, Url};
use reqwest_middleware::ClientWithMiddleware;
use secrecy::{ExposeSecret, SecretString};
use serde::Serialize;
use serde_json::{Value, json};

use super::Grant;
use crate::resolution::{ControlPlaneConfig, HEALTH_PATH, ResolutionError, signing};

const INGESTION_PATH: &str = "/api/public/otel/v1/traces";
pub(super) const MAX_PAYLOAD_BYTES: usize = 20 * 1024 * 1024;
const MAX_RESPONSE_BYTES: usize = 64 * 1024;
const UPLOAD_TIMEOUT: Duration = Duration::from_secs(30);

pub(super) struct Uploader {
    client: ClientWithMiddleware,
    endpoint: Url,
    health_endpoint: Url,
    service_key: SecretString,
}

#[derive(Debug, PartialEq, Eq)]
pub(super) enum ExportError {
    Expired,
    Payload,
    Transport,
    Rejected {
        status: u16,
        retry_after: Option<Duration>,
    },
    Response,
    Partial,
}

impl ExportError {
    pub(super) fn reason(&self) -> &'static str {
        match self {
            Self::Expired => "expired_grant",
            Self::Payload => "payload",
            Self::Transport => "transport",
            Self::Rejected { .. } => "http_status",
            Self::Response => "invalid_response",
            Self::Partial => "rejected_spans",
        }
    }

    pub(super) fn is_transient(&self) -> bool {
        match self {
            Self::Transport => true,
            Self::Rejected { status, .. } => matches!(status, 408 | 429 | 500 | 502 | 503 | 504),
            _ => false,
        }
    }

    pub(super) fn retry_after(&self) -> Option<Duration> {
        match self {
            Self::Rejected { retry_after, .. } => *retry_after,
            _ => None,
        }
    }
}

impl Uploader {
    pub(super) fn new(config: &ControlPlaneConfig) -> Result<Self, ResolutionError> {
        let client = Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .retry(reqwest::retry::never())
            .no_proxy()
            .no_gzip()
            .no_brotli()
            .no_deflate()
            .no_zstd()
            .connect_timeout(Duration::from_secs(2))
            .timeout(UPLOAD_TIMEOUT)
            .pool_max_idle_per_host(16)
            .build()
            .map_err(|_| ResolutionError::Configuration)?;
        Ok(Self {
            client: crate::observability::instrument_client(client, "ingestion"),
            endpoint: config.endpoint(INGESTION_PATH),
            health_endpoint: config.endpoint(HEALTH_PATH),
            service_key: config.service_key().clone(),
        })
    }

    /// Open a pooled connection to Web so the first export skips connection setup.
    pub(super) async fn open_connection(&self) -> bool {
        crate::resolution::open_connection(&self.client, self.health_endpoint.clone()).await
    }

    pub(super) async fn export(&self, grant: &Grant, payload: &Payload) -> Result<(), ExportError> {
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|_| ExportError::Expired)?;
        let remaining = Duration::from_secs(grant.expires_at)
            .checked_sub(now)
            .filter(|duration| !duration.is_zero())
            .ok_or(ExportError::Expired)?;
        let mut authorization =
            HeaderValue::from_str(&format!("Bearer {}", grant.access_token.expose_secret()))
                .map_err(|_| ExportError::Payload)?;
        authorization.set_sensitive(true);
        // OTLP uploads can be up to 20 MiB and are already authenticated by a
        // short-lived project-scoped ES256 JWT, so the v2 signature binds method,
        // route path, and JWT hash without hashing the compressed payload bytes.
        let signature = signing::authorization_header(
            self.service_key.expose_secret(),
            &signing::RequestSignatureInput {
                method: &reqwest::Method::POST,
                path: INGESTION_PATH,
                query: None,
                credential: grant.access_token.expose_secret(),
                body: &[],
                timestamp: now.as_secs(),
            },
        )
        .map_err(|_| ExportError::Payload)?;
        let mut response = self
            .client
            .post(self.endpoint.clone())
            .header(header::AUTHORIZATION, authorization)
            .header("langfuse-gateway-authorization", signature)
            .header(header::CONTENT_TYPE, "application/json")
            .header(header::CONTENT_ENCODING, "gzip")
            .header(header::ACCEPT_ENCODING, "identity")
            .header("x-langfuse-sdk-name", "langfuse-ai-gateway")
            .header("x-langfuse-sdk-version", env!("CARGO_PKG_VERSION"))
            .header("x-langfuse-ingestion-version", "4")
            .timeout(UPLOAD_TIMEOUT.min(remaining))
            .body(payload.0.clone())
            .send()
            .await
            .map_err(|_| ExportError::Transport)?;
        let status = response.status().as_u16();
        if status != 200 {
            let retry_after = response
                .headers()
                .get(header::RETRY_AFTER)
                .and_then(|value| value.to_str().ok())
                .and_then(|value| value.trim().parse().ok())
                .map(Duration::from_secs);
            return Err(ExportError::Rejected {
                status,
                retry_after,
            });
        }
        if response
            .content_length()
            .is_some_and(|size| size > MAX_RESPONSE_BYTES as u64)
        {
            return Err(ExportError::Response);
        }
        let mut bytes = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(|_| ExportError::Response)? {
            if chunk.len() > MAX_RESPONSE_BYTES - bytes.len() {
                return Err(ExportError::Response);
            }
            bytes.extend_from_slice(&chunk);
        }
        let result: Value = serde_json::from_slice(&bytes).map_err(|_| ExportError::Response)?;
        if !result.is_object() {
            return Err(ExportError::Response);
        }
        if let Some(partial) = result.get("partialSuccess") {
            if !partial.is_object() {
                return Err(ExportError::Response);
            }
            let rejected = match partial.get("rejectedSpans") {
                None => 0,
                Some(Value::String(value)) => {
                    value.parse::<u64>().map_err(|_| ExportError::Response)?
                }
                Some(value) => value.as_u64().ok_or(ExportError::Response)?,
            };
            if rejected > 0 {
                return Err(ExportError::Partial);
            }
        }
        Ok(())
    }
}

pub(super) struct Payload(Bytes);

impl Payload {
    pub(super) fn encode(spans: &[impl Serialize]) -> Result<Self, ExportError> {
        let payload = json!({"resourceSpans": [{
            "resource": {"attributes": [{"key": "service.name", "value": {"stringValue": "langfuse-ai-gateway"}}]},
            "scopeSpans": [{"scope": {"name": "langfuse-ai-gateway", "version": env!("CARGO_PKG_VERSION")}, "spans": spans}]
        }]});
        let mut writer = BufWriter::with_capacity(
            64 * 1024,
            LimitedBody {
                written: 0,
                encoder: GzEncoder::new(Vec::new(), Compression::fast()),
            },
        );
        serde_json::to_writer(&mut writer, &payload).map_err(|_| ExportError::Payload)?;
        let body = writer.into_inner().map_err(|_| ExportError::Payload)?;
        let compressed = body.encoder.finish().map_err(|_| ExportError::Payload)?;
        Ok(Self(compressed.into()))
    }
}

struct LimitedBody {
    written: usize,
    encoder: GzEncoder<Vec<u8>>,
}

impl Write for LimitedBody {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        if bytes.len() > MAX_PAYLOAD_BYTES - self.written {
            return Err(io::Error::other("telemetry payload limit"));
        }
        self.encoder.write_all(bytes)?;
        self.written += bytes.len();
        Ok(bytes.len())
    }
    fn flush(&mut self) -> io::Result<()> {
        self.encoder.flush()
    }
}
