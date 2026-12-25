use std::{
    collections::BTreeMap,
    fmt,
    sync::{Arc, Mutex, PoisonError},
    time::Duration,
};

use quick_cache::sync::Cache;
use reqwest::Client;
use serde::Deserialize;
use serde_json::value::RawValue;
use tokio::time::Instant;

use crate::resolution::{ResolutionError, read_body};

/// The `models.json` of Codex 0.180.0, used until the client's own version is
/// fetched and whenever it cannot be, such as in air-gapped installs. To update it,
/// copy `models.json` and `prompt.md` from the same `rust-v<version>` tag of
/// <https://github.com/openai/codex/tree/rust-v0.180.0/codex-rs/models-manager>.
const SHIPPED_MODELS: &str = include_str!("models.json");
const SOURCE_ORIGIN: &str = "https://raw.githubusercontent.com";
/// Codex drops the whole list above this size, unless `model_catalog_url` is set.
const MAX_RESPONSE_BYTES: usize = 1024 * 1024;
/// Bounds the gateway's memory for one compressed full list.
const MAX_FULL_RESPONSE_BYTES: usize = 4 * 1024 * 1024;
const FETCH_TIMEOUT: Duration = Duration::from_secs(5);
const MAX_FILE_BYTES: usize = 4 * 1024 * 1024;
const MAX_CACHED_VERSIONS: usize = 8;
const RETRY_AFTER_FAILURE: Duration = Duration::from_hours(1);
/// Clients choose the version, so this bounds the requests they can cause.
const MIN_FETCH_INTERVAL: Duration = Duration::from_secs(10);

pub(crate) struct CodexListRequest {
    pub client_version: String,
    /// List every model, compressed, instead of those that fit Codex's size limit.
    pub full: bool,
}

/// Codex's model metadata per Codex version. Lookups never wait for the network: a
/// version's file is fetched in the background, and Codex asks again within minutes.
#[derive(Clone)]
pub(crate) struct CodexModelSource {
    client: Client,
    origin: Arc<str>,
    shipped: Arc<CodexModels>,
    versions: Arc<Cache<CodexVersion, VersionState>>,
    next_fetch_at: Arc<Mutex<Instant>>,
}

impl CodexModelSource {
    pub(crate) fn new() -> Result<Self, ResolutionError> {
        Self::with_origin(SOURCE_ORIGIN)
    }

    pub(crate) fn with_origin(origin: &str) -> Result<Self, ResolutionError> {
        let client = Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .retry(reqwest::retry::never())
            .no_proxy()
            .timeout(FETCH_TIMEOUT)
            .build()
            .map_err(|_| ResolutionError::Configuration)?;
        let shipped = CodexModels::parse(SHIPPED_MODELS.as_bytes())
            .map_err(|_| ResolutionError::Configuration)?;
        Ok(Self {
            client,
            origin: origin.into(),
            shipped: Arc::new(shipped),
            versions: Arc::new(Cache::new(MAX_CACHED_VERSIONS)),
            next_fetch_at: Arc::new(Mutex::new(Instant::now())),
        })
    }

    pub(crate) fn models_for(&self, request: &CodexListRequest) -> CodexClientModels {
        let version = CodexVersion::parse(&request.client_version);
        let models = version
            .and_then(|version| self.fetched_models(version))
            .unwrap_or_else(|| Arc::clone(&self.shipped));
        CodexClientModels {
            version,
            full: request.full,
            models,
        }
    }

    fn fetched_models(&self, version: CodexVersion) -> Option<Arc<CodexModels>> {
        match self.versions.get(&version) {
            Some(VersionState::Ready(models)) => return Some(models),
            Some(VersionState::Unavailable { retry_at }) if Instant::now() < retry_at => {}
            _ => self.start_fetch(version),
        }
        None
    }

    fn start_fetch(&self, version: CodexVersion) {
        let now = Instant::now();
        {
            let mut next_fetch_at = self
                .next_fetch_at
                .lock()
                .unwrap_or_else(PoisonError::into_inner);
            if now < *next_fetch_at {
                return;
            }
            *next_fetch_at = now + MIN_FETCH_INTERVAL;
        }
        self.versions.insert(
            version,
            VersionState::Unavailable {
                retry_at: now + RETRY_AFTER_FAILURE,
            },
        );
        let source = self.clone();
        tokio::spawn(async move {
            match source.fetch(version).await {
                Ok(models) => source
                    .versions
                    .insert(version, VersionState::Ready(Arc::new(models))),
                Err(error) => tracing::info!(
                    codex.version = %version,
                    error = %error,
                    "could not fetch Codex model metadata, using the shipped copy"
                ),
            }
        });
    }

    async fn fetch(&self, version: CodexVersion) -> Result<CodexModels, ResolutionError> {
        let response = self
            .client
            .get(format!(
                "{}/openai/codex/rust-v{version}/codex-rs/models-manager/models.json",
                self.origin
            ))
            .send()
            .await
            .map_err(|_| ResolutionError::Transport)?;
        if response.status() != reqwest::StatusCode::OK {
            return Err(ResolutionError::Unavailable);
        }
        let body = read_body(response, MAX_FILE_BYTES, &mut |_| Ok(())).await?;
        CodexModels::parse(&body)
    }
}

/// The metadata to answer one client with.
pub(crate) struct CodexClientModels {
    version: Option<CodexVersion>,
    pub(super) full: bool,
    models: Arc<CodexModels>,
}

impl CodexClientModels {
    pub(crate) fn max_response_bytes(&self) -> usize {
        if self.full {
            MAX_FULL_RESPONSE_BYTES
        } else {
            MAX_RESPONSE_BYTES
        }
    }

    /// The entries that this client supports.
    pub(super) fn iter(&self) -> impl Iterator<Item = &CodexModel> {
        self.models.0.iter().filter(|model| {
            self.version
                .zip(model.minimal_client_version)
                .is_none_or(|(client, minimal)| client >= minimal)
        })
    }

    /// The entry Codex would offer this client for exactly this `OpenAI` model name.
    pub(super) fn find(&self, slug: &str) -> Option<&CodexModel> {
        self.iter()
            .find(|model| model.slug == slug && model.visibility == "list")
    }
}

struct CodexModels(Vec<CodexModel>);

impl CodexModels {
    fn parse(body: &[u8]) -> Result<Self, ResolutionError> {
        #[derive(Deserialize)]
        struct File {
            models: Vec<BTreeMap<String, Box<RawValue>>>,
        }
        let file: File =
            serde_json::from_slice(body).map_err(|_| ResolutionError::InvalidResponse)?;
        file.models
            .into_iter()
            .map(CodexModel::from_fields)
            .collect::<Option<Vec<_>>>()
            .map(Self)
            .ok_or(ResolutionError::InvalidResponse)
    }
}

/// One `models.json` entry. `fields` keeps everything as `OpenAI` published it, so
/// fields the gateway does not know still reach the client.
pub(super) struct CodexModel {
    pub fields: BTreeMap<String, Box<RawValue>>,
    pub slug: String,
    pub priority: i32,
    pub reasoning_levels: Vec<CodexReasoningLevel>,
    pub default_reasoning_level: Option<String>,
    visibility: String,
    minimal_client_version: Option<CodexVersion>,
}

#[derive(Clone, Debug, Deserialize, serde::Serialize)]
pub(super) struct CodexReasoningLevel {
    pub effort: String,
    pub description: String,
}

impl CodexModel {
    fn from_fields(fields: BTreeMap<String, Box<RawValue>>) -> Option<Self> {
        fn field<'a, T: Deserialize<'a>>(
            fields: &'a BTreeMap<String, Box<RawValue>>,
            name: &str,
        ) -> Option<T> {
            serde_json::from_str(fields.get(name)?.get()).ok()
        }
        Some(Self {
            slug: field(&fields, "slug")?,
            priority: field(&fields, "priority")?,
            reasoning_levels: field(&fields, "supported_reasoning_levels")?,
            default_reasoning_level: field(&fields, "default_reasoning_level"),
            visibility: field(&fields, "visibility")?,
            minimal_client_version: field::<String>(&fields, "minimal_client_version")
                .as_deref()
                .and_then(CodexVersion::parse),
            fields,
        })
    }
}

#[derive(Clone)]
enum VersionState {
    Ready(Arc<CodexModels>),
    /// Being fetched, or the fetch failed.
    Unavailable {
        retry_at: Instant,
    },
}

/// Codex sends `major.minor.patch`. Only the parsed numbers reach the fetched URL.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
struct CodexVersion(u16, u16, u16);

impl CodexVersion {
    fn parse(value: &str) -> Option<Self> {
        let mut parts = value.split('.').map(|part| {
            part.bytes()
                .all(|byte| byte.is_ascii_digit())
                .then(|| part.parse().ok())
                .flatten()
        });
        let version = Self(parts.next()??, parts.next()??, parts.next()??);
        parts.next().is_none().then_some(version)
    }
}

impl fmt::Display for CodexVersion {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        let Self(major, minor, patch) = self;
        write!(formatter, "{major}.{minor}.{patch}")
    }
}
