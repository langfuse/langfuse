mod source;

use std::{
    cmp::Reverse,
    collections::{BTreeMap, HashSet},
    io::Write,
};

use flate2::{Compression, write::GzEncoder};
use serde::Deserialize;
use serde_json::{
    json,
    value::{RawValue, to_raw_value},
};

pub(crate) use source::{CodexClientModels, CodexListRequest, CodexModelSource};
use source::{CodexModel, CodexReasoningLevel};

use super::{Catalog, CatalogEntry, ModelList};
use crate::resolution::{ReasoningLevel, ReasoningLevelCap, RequestPolicyLimits, ResolutionError};

const RESPONSE_START: &[u8] = br#"{"models":["#;
const RESPONSE_END: &[u8] = b"]}";
/// The instructions Codex itself uses for a model it does not know.
const DEFAULT_INSTRUCTIONS: &str = include_str!("prompt.md");

/// How a model can be used through the Responses API, as reported by Web.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct ResponsesSupport {
    /// The provider models behind the entry; a virtual model can have several.
    targets: Vec<ResponsesTarget>,
    request_limits: RequestPolicyLimits,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ResponsesTarget {
    provider: TargetProvider,
    model: String,
    #[serde(default)]
    reasoning_levels: Option<Vec<String>>,
    #[serde(default)]
    default_reasoning_level: Option<String>,
}

#[derive(Clone, Copy, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
enum TargetProvider {
    #[serde(rename = "OPENAI")]
    OpenAi,
    Azure,
    Bedrock,
    #[serde(rename = "OPENROUTER")]
    OpenRouter,
    Vercel,
    Xai,
    #[serde(other)]
    Other,
}

/// Lists the models that work in Codex, in the format of its `models.json`:
/// <https://learn.chatgpt.com/docs/enterprise/roll-out-a-gateway#serve-a-catalog-to-clients>.
/// This list replaces the one built into Codex, so it starts with hidden entries for
/// the names that work without a connection prefix. Of the prefixed models, those Codex
/// knows come first, in its own order and preferably straight from `OpenAI`, then the
/// others from newest to oldest, then the known models that further connections serve
/// too. The models past the size limit stay usable by name.
pub(super) fn response(
    catalog: &Catalog,
    client: &CodexClientModels,
) -> Result<ModelList, ResolutionError> {
    // Codex rejects the whole list when a name repeats.
    let mut slugs = HashSet::new();
    let mut models: Vec<_> = catalog
        .data
        .iter()
        .filter_map(|entry| ListedModel::from_entry(entry, client))
        .filter(|model| slugs.insert(model.entry.id.as_str()))
        .collect();
    models.sort_by_key(|model| {
        (
            model.known.map_or(i32::MAX, |known| known.priority),
            !model.support.is_openai_only(),
            Reverse(&model.entry.created_at),
            &model.entry.id,
        )
    });

    let mut seen = HashSet::new();
    let (mut models, repeated): (Vec<_>, Vec<_>) = models
        .into_iter()
        .partition(|model| model.known.is_none_or(|known| seen.insert(&known.slug)));
    models.extend(repeated);

    let unprefixed: Vec<_> = client
        .iter()
        .filter(|known| works_unprefixed(known, catalog))
        .filter(|known| slugs.insert(known.slug.as_str()))
        .collect();
    let prefixed = models
        .iter()
        .enumerate()
        .map(|(position, model)| model.to_fields(position));

    let mut body = ListBody::new(client.full);
    body.write(RESPONSE_START)?;
    let mut written: usize = 0;
    for fields in unprefixed
        .iter()
        .map(|known| unprefixed_fields(known))
        .chain(prefixed)
    {
        let json = serde_json::to_vec(&fields?).map_err(|_| ResolutionError::InvalidResponse)?;
        if body.len() + 1 + json.len() + RESPONSE_END.len() > client.max_response_bytes() {
            break;
        }
        if written > 0 {
            body.write(b",")?;
        }
        body.write(&json)?;
        written += 1;
    }
    let listed = written.saturating_sub(unprefixed.len());
    body.write(RESPONSE_END)?;
    if listed < models.len() {
        tracing::info!(
            listed,
            left_out = models.len() - listed,
            "Codex model list exceeds its size limit"
        );
    }
    body.finish()
}

/// Compresses the full list while writing it, so its several MB are never held in memory.
enum ListBody {
    Plain(Vec<u8>),
    Gzip(GzEncoder<Vec<u8>>),
}

impl ListBody {
    fn new(is_full: bool) -> Self {
        if is_full {
            // The entries mostly repeat one long prompt. Level 3 is the lowest that finds
            // those repeats; `fast()` is slower here and five times larger.
            Self::Gzip(GzEncoder::new(Vec::new(), Compression::new(3)))
        } else {
            Self::Plain(Vec::new())
        }
    }

    /// The bytes to send so far.
    fn len(&self) -> usize {
        match self {
            Self::Plain(body) => body.len(),
            Self::Gzip(encoder) => encoder.get_ref().len(),
        }
    }

    fn write(&mut self, bytes: &[u8]) -> Result<(), ResolutionError> {
        match self {
            Self::Plain(body) => body.write_all(bytes),
            Self::Gzip(encoder) => encoder.write_all(bytes),
        }
        .map_err(|_| ResolutionError::InvalidResponse)
    }

    fn finish(self) -> Result<ModelList, ResolutionError> {
        match self {
            Self::Plain(body) => Ok(body.into()),
            Self::Gzip(encoder) => encoder
                .finish()
                .map(|body| ModelList {
                    body,
                    is_gzipped: true,
                })
                .map_err(|_| ResolutionError::InvalidResponse),
        }
    }
}

/// Whether the model's plain name works, which Web only routes to `OpenAI` connections.
fn works_unprefixed(known: &CodexModel, catalog: &Catalog) -> bool {
    // Listing it would make Codex review approvals with it instead of the user's model.
    if known.slug == "codex-auto-review" {
        return false;
    }
    catalog.open_ai_listing_incomplete
        || catalog.data.iter().any(|entry| {
            entry.responses.as_ref().is_some_and(|support| {
                support.targets.iter().any(|target| {
                    target.provider == TargetProvider::OpenAi && target.model == known.slug
                })
            })
        })
}

struct ListedModel<'a> {
    entry: &'a CatalogEntry,
    support: &'a ResponsesSupport,
    /// Codex's own entry for the model, when every target serves that model.
    known: Option<&'a CodexModel>,
    reasoning_levels: Vec<CodexReasoningLevel>,
    default_reasoning_level: Option<String>,
}

impl<'a> ListedModel<'a> {
    fn from_entry(entry: &'a CatalogEntry, client: &'a CodexClientModels) -> Option<Self> {
        let support = entry.responses.as_ref()?;
        let known_targets: Vec<_> = support
            .targets
            .iter()
            .map(|target| client.find(target.openai_model_name()))
            .collect();
        // OpenAI's own list does not say which models work in Codex, and it includes
        // image and audio models.
        if support.is_openai_only() && known_targets.iter().all(Option::is_none) {
            return None;
        }
        let known = known_targets.first().copied().flatten().filter(|first| {
            known_targets
                .iter()
                .all(|known| known.is_some_and(|known| known.slug == first.slug))
        });
        let (reasoning_levels, default_reasoning_level) = reasoning(support, &known_targets);
        Some(Self {
            entry,
            support,
            known,
            reasoning_levels,
            default_reasoning_level,
        })
    }

    fn to_fields(
        &self,
        position: usize,
    ) -> Result<BTreeMap<String, Box<RawValue>>, ResolutionError> {
        let mut fields = self
            .known
            .map_or_else(unknown_model_fields, known_model_fields)?;
        set_fields(
            &mut fields,
            json!({
                "slug": self.entry.id,
                "display_name": self.entry.id,
                "priority": position,
                "supported_reasoning_levels": self.reasoning_levels,
                "default_reasoning_level": self.default_reasoning_level,
                // Both would point the user to a model name without its connection.
                "upgrade": null,
                "availability_nux": null,
                // An internal request format whose header the gateway does not forward.
                "use_responses_lite": false,
                // Codex turns fast mode on for some models, which API keys pay extra for.
                "default_service_tier": null,
            }),
        )?;
        let has_provider = |provider| {
            self.support
                .targets
                .iter()
                .any(|target| target.provider == provider)
        };
        let is_openai_only = self.support.is_openai_only();
        if !is_openai_only || !self.support.request_limits.allow_fast_mode {
            set_fields(
                &mut fields,
                json!({
                    "service_tiers": [],
                    "additional_speed_tiers": [],
                }),
            )?;
        }
        if !is_openai_only {
            set_fields(&mut fields, json!({ "web_search_tool_type": "text" }))?;
        }
        if has_provider(TargetProvider::Bedrock) {
            set_fields(
                &mut fields,
                json!({ "input_modalities": ["text", "image"] }),
            )?;
        }
        Ok(fields)
    }
}

impl ResponsesSupport {
    fn is_openai_only(&self) -> bool {
        self.targets
            .iter()
            .all(|target| target.provider == TargetProvider::OpenAi)
    }
}

impl ResponsesTarget {
    /// The name `OpenAI` gives the model, when the provider's name only adds a prefix.
    fn openai_model_name(&self) -> &str {
        match self.provider {
            // An inference profile puts its region first, as in `us.openai.gpt-5.5`.
            TargetProvider::Bedrock => self
                .model
                .split_once("openai.")
                .map_or(self.model.as_str(), |(_, name)| name),
            TargetProvider::OpenRouter | TargetProvider::Vercel => self
                .model
                .strip_prefix("openai/")
                .unwrap_or(self.model.as_str()),
            _ => &self.model,
        }
    }

    fn reasoning(&self, known: Option<&CodexModel>) -> (Vec<CodexReasoningLevel>, Option<String>) {
        // These providers report levels themselves and may accept fewer than OpenAI.
        if matches!(
            self.provider,
            TargetProvider::OpenRouter | TargetProvider::Vercel | TargetProvider::Xai
        ) {
            let levels = self
                .reasoning_levels
                .iter()
                .flatten()
                .map(|effort| CodexReasoningLevel {
                    effort: effort.clone(),
                    description: level_description(effort).to_owned(),
                })
                .collect();
            return (levels, self.default_reasoning_level.clone());
        }
        known.map_or_else(Default::default, |known| {
            (
                known.reasoning_levels.clone(),
                known.default_reasoning_level.clone(),
            )
        })
    }
}

/// The levels every target accepts and the access policy allows, from low to high.
fn reasoning(
    support: &ResponsesSupport,
    known_targets: &[Option<&CodexModel>],
) -> (Vec<CodexReasoningLevel>, Option<String>) {
    let mut targets = support
        .targets
        .iter()
        .zip(known_targets)
        .map(|(target, known)| target.reasoning(*known));
    let Some((mut levels, default)) = targets.next() else {
        return Default::default();
    };
    for (other, _) in targets {
        levels.retain(|level| other.iter().any(|other| other.effort == level.effort));
    }
    levels.retain(|level| {
        // Codex has no "off" choice, and `persistent` needs OpenAI's own backend.
        !matches!(level.effort.as_str(), "none" | "persistent")
            && is_allowed(&level.effort, support.request_limits.max_reasoning_level)
    });
    levels.sort_by_key(|level| level_rank(&level.effort).unwrap_or(ReasoningLevel::Max));
    let default = default.and_then(|default| {
        let default_rank = level_rank(&default);
        levels
            .iter()
            .find(|level| level.effort == default)
            .or_else(|| {
                levels.iter().rfind(|level| {
                    level_rank(&level.effort).is_some_and(|rank| Some(rank) <= default_rank)
                })
            })
            .map(|level| level.effort.clone())
    });
    (levels, default)
}

fn is_allowed(effort: &str, cap: Option<ReasoningLevelCap>) -> bool {
    match cap {
        None => true,
        Some(ReasoningLevelCap::Known(cap)) => level_rank(effort).is_some_and(|rank| rank <= cap),
        Some(ReasoningLevelCap::Unknown) => false,
    }
}

fn level_rank(effort: &str) -> Option<ReasoningLevel> {
    // Codex sends at most `max` upstream for `ultra`, which adds task delegation.
    if effort == "ultra" {
        return Some(ReasoningLevel::Max);
    }
    ReasoningLevel::parse(effort)
}

/// The wording of Codex's `models.json`.
fn level_description(effort: &str) -> &'static str {
    match ReasoningLevel::parse(effort) {
        Some(ReasoningLevel::Minimal) => "Fastest responses with minimal reasoning",
        Some(ReasoningLevel::Low) => "Fast responses with lighter reasoning",
        Some(ReasoningLevel::Medium) => "Balances speed and reasoning depth for everyday tasks",
        Some(ReasoningLevel::High) => "Greater reasoning depth for complex problems",
        Some(ReasoningLevel::Xhigh) => "Extra high reasoning depth for complex problems",
        Some(ReasoningLevel::Max) => "Maximum reasoning depth for the hardest problems",
        Some(ReasoningLevel::None) | None => "",
    }
}

/// Codex's own entry, so requests stay the same as with its built-in list. It is hidden
/// because the picker already offers the model with its connection.
fn unprefixed_fields(
    known: &CodexModel,
) -> Result<BTreeMap<String, Box<RawValue>>, ResolutionError> {
    let mut fields = known.fields.clone();
    set_fields(&mut fields, json!({ "visibility": "hide" }))?;
    Ok(fields)
}

/// Codex's own entry without long texts that prefixed models do not need.
fn known_model_fields(
    known: &CodexModel,
) -> Result<BTreeMap<String, Box<RawValue>>, ResolutionError> {
    let mut fields = known.fields.clone();
    let messages = fields
        .get("model_messages")
        .and_then(|messages| serde_json::from_str(messages.get()).ok());
    if let Some(serde_json::Value::Object(mut messages)) = messages {
        // Only the `persistent` level reads these, and it is not offered.
        messages.remove("persistent_instructions");
        messages.remove("persistent_turn_budget");
        // Stored twice, up to 34 KB per model. The desktop app's browser tool has its own
        // default, which it also uses for models Codex does not know.
        messages.remove("confirmation_policies");
        set_fields(&mut fields, json!({ "model_messages": messages }))?;
    }
    Ok(fields)
}

/// What Codex assumes for a model it has no metadata for (`model_info_from_slug`),
/// so listing a model does not change how Codex talks to it.
fn unknown_model_fields() -> Result<BTreeMap<String, Box<RawValue>>, ResolutionError> {
    let mut fields = BTreeMap::new();
    set_fields(
        &mut fields,
        json!({
            "description": null,
            "shell_type": "unified_exec",
            "visibility": "list",
            "supported_in_api": true,
            "base_instructions": DEFAULT_INSTRUCTIONS,
            "supports_reasoning_summary_parameter": true,
            "default_reasoning_summary": "auto",
            "support_verbosity": false,
            "default_verbosity": null,
            "apply_patch_tool_type": null,
            "truncation_policy": { "mode": "bytes", "limit": 10_000 },
            "context_window": 272_000,
            "max_context_window": 272_000,
            "effective_context_window_percent": 95,
            "experimental_supported_tools": [],
        }),
    )?;
    Ok(fields)
}

fn set_fields(
    fields: &mut BTreeMap<String, Box<RawValue>>,
    values: serde_json::Value,
) -> Result<(), ResolutionError> {
    let serde_json::Value::Object(values) = values else {
        return Err(ResolutionError::InvalidResponse);
    };
    for (name, value) in values {
        let value = to_raw_value(&value).map_err(|_| ResolutionError::InvalidResponse)?;
        fields.insert(name, value);
    }
    Ok(())
}
