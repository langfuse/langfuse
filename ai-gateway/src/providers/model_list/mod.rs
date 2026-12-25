mod anthropic;
pub(crate) mod codex;
mod openai;

use serde::Deserialize;

use crate::resolution::{ApiFormat, ResolutionError};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Catalog {
    data: Vec<CatalogEntry>,
    /// An `OpenAI` connection may serve more models than `data` lists.
    #[serde(default)]
    open_ai_listing_incomplete: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CatalogEntry {
    id: String,
    provider: CatalogProvider,
    #[serde(rename = "canonicalSlug")]
    _canonical_slug: String,
    display_name: String,
    created_at: String,
    /// Present when the model is reachable through the Responses API.
    #[serde(default)]
    responses: Option<codex::ResponsesSupport>,
}

#[derive(Clone, Copy, Deserialize, PartialEq, Eq)]
enum CatalogProvider {
    #[serde(rename = "OPENAI")]
    OpenAi,
    #[serde(rename = "ANTHROPIC")]
    Anthropic,
}

pub(crate) struct ModelList {
    pub body: Vec<u8>,
    pub is_gzipped: bool,
}

impl From<Vec<u8>> for ModelList {
    fn from(body: Vec<u8>) -> Self {
        Self {
            body,
            is_gzipped: false,
        }
    }
}

/// `codex` is set when the client asked for Codex's own model format.
pub(crate) fn provider_response(
    body: &[u8],
    api_format: ApiFormat,
    codex: Option<&codex::CodexClientModels>,
) -> Result<ModelList, ResolutionError> {
    let catalog: Catalog =
        serde_json::from_slice(body).map_err(|_| ResolutionError::InvalidResponse)?;
    let provider = match api_format {
        ApiFormat::OpenAiResponses
        | ApiFormat::OpenAiChatCompletions
        | ApiFormat::OpenAiDecisions
        | ApiFormat::OpenAiEmbeddings => CatalogProvider::OpenAi,
        ApiFormat::AnthropicMessages => CatalogProvider::Anthropic,
    };
    if catalog.data.iter().any(|entry| entry.provider != provider) {
        return Err(ResolutionError::InvalidResponse);
    }
    // A Web version that does not report Responses support yet gets the OpenAI format,
    // which Codex ignores in favor of its built-in models.
    let codex = codex.filter(|_| catalog.data.iter().any(|entry| entry.responses.is_some()));
    match (provider, codex) {
        (CatalogProvider::OpenAi, Some(codex)) => codex::response(&catalog, codex),
        (CatalogProvider::OpenAi, None) => openai::response(&catalog.data).map(ModelList::from),
        (CatalogProvider::Anthropic, _) => anthropic::response(&catalog.data).map(ModelList::from),
    }
}
