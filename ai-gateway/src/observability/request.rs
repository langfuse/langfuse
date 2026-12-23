//! Per-request facts shared between the HTTP middleware and the request handler, so
//! the response metric can name who caused an error and how much of the wait was
//! the gateway's own work.
use std::{
    sync::{Arc, Mutex, PoisonError},
    time::Duration,
};

/// Who caused a failed response. `none` marks a success. Dashboards fold
/// `provider` responses with `error.reason=provider_4xx` into caller errors.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum ErrorOrigin {
    None,
    /// The caller's request or credential was rejected.
    Client,
    /// The gateway itself: capacity, draining, configuration, or a bug.
    Gateway,
    /// Web resolution or the model catalog failed.
    ControlPlane,
    /// The provider was unreachable or missed a deadline.
    ProviderTransport,
    /// The provider answered with an error status, relayed unchanged.
    Provider,
}

impl ErrorOrigin {
    pub(crate) fn as_str(self) -> &'static str {
        match self {
            Self::None => "none",
            Self::Client => "client",
            Self::Gateway => "gateway",
            Self::ControlPlane => "control_plane",
            Self::ProviderTransport => "provider_transport",
            Self::Provider => "provider",
        }
    }

    /// Errors attributed to Langfuse rather than the caller or the provider.
    pub(crate) fn is_ours(self) -> bool {
        matches!(self, Self::Gateway | Self::ControlPlane)
    }
}

/// Bounded `error.reason` for a provider error status relayed to the caller.
/// Provider 401/403 usually means the stored provider credential is broken, so
/// it is kept apart from other 4xx rather than counted as a caller error.
pub(crate) fn provider_status_reason(status: u16) -> &'static str {
    match status {
        429 => "provider_rate_limited",
        401 | 403 => "provider_auth",
        400..=499 => "provider_4xx",
        _ => "provider_5xx",
    }
}

/// Time spent waiting on the caller, the provider, or a login provider, which is never
/// gateway overhead.
#[derive(Clone, Copy)]
pub(crate) enum Wait {
    /// Buffering the caller's upload.
    RequestBody,
    /// Waiting on the upstream provider (headers, and buffered body/teardown when applicable).
    ProviderHeaders,
    /// Web waiting on the customer's login provider while resolving an MCP server.
    LoginProvider,
}

#[derive(Debug, Default)]
struct State {
    error: Option<(ErrorOrigin, &'static str)>,
    provider: Option<&'static str>,
    request_body: Option<Duration>,
    provider_headers: Option<Duration>,
    login_provider: Option<Duration>,
    request_bytes: Option<u64>,
    has_guardrails: bool,
}

/// Cheap to clone; the middleware and the handler hold the same state.
#[derive(Clone, Debug, Default)]
pub(crate) struct RequestObservation(Arc<Mutex<State>>);

pub(super) struct Summary {
    pub error: Option<(ErrorOrigin, &'static str)>,
    pub provider: &'static str,
    pub request_body: Option<Duration>,
    pub provider_headers: Option<Duration>,
    pub login_provider: Option<Duration>,
    pub request_bytes: Option<u64>,
    pub has_guardrails: bool,
}

impl Summary {
    /// Only defined for requests that waited on a provider.
    pub(super) fn overhead(&self, elapsed: Duration) -> Option<Duration> {
        let provider_headers = self.provider_headers?;
        Some(
            elapsed
                .saturating_sub(self.request_body.unwrap_or_default())
                .saturating_sub(self.login_provider.unwrap_or_default())
                .saturating_sub(provider_headers),
        )
    }
}

impl RequestObservation {
    fn with_state<R>(&self, update: impl FnOnce(&mut State) -> R) -> R {
        update(&mut self.0.lock().unwrap_or_else(PoisonError::into_inner))
    }

    /// The first recorded error wins: it is the one closest to the cause.
    pub(crate) fn record_error(&self, origin: ErrorOrigin, reason: &'static str) {
        self.with_state(|state| {
            state.error.get_or_insert((origin, reason));
        });
    }

    pub(crate) fn record_provider(&self, provider: &'static str) {
        self.with_state(|state| state.provider = Some(provider));
    }

    pub(crate) fn record_wait(&self, wait: Wait, duration: Duration) {
        self.with_state(|state| match wait {
            Wait::RequestBody => state.request_body = Some(duration),
            Wait::LoginProvider => state.login_provider = Some(duration),
            Wait::ProviderHeaders => {
                state.provider_headers = Some(
                    state
                        .provider_headers
                        .unwrap_or_default()
                        .saturating_add(duration),
                );
            }
        });
    }

    pub(crate) fn record_request_bytes(&self, bytes: usize) {
        self.with_state(|state| {
            state.request_bytes = Some(u64::try_from(bytes).unwrap_or(u64::MAX));
        });
    }

    pub(crate) fn record_guardrails_evaluated(&self) {
        self.with_state(|state| state.has_guardrails = true);
    }

    pub(super) fn summary(&self) -> Summary {
        self.with_state(|state| Summary {
            error: state.error,
            provider: state.provider.unwrap_or("none"),
            request_body: state.request_body,
            provider_headers: state.provider_headers,
            login_provider: state.login_provider,
            request_bytes: state.request_bytes,
            has_guardrails: state.has_guardrails,
        })
    }
}
