use std::collections::BTreeMap;

use serde::Deserialize;

use super::{
    ResolutionError,
    contracts::{
        IngestionGrant, IngestionMode, MetadataValue, OrganizationId, ProjectId, non_blank,
        string_enum, valid_ingestion_for_tenant,
    },
};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum McpCapability {
    Tools,
    Prompts,
    Resources,
}

impl McpCapability {
    pub(crate) const ALL: [Self; 3] = [Self::Tools, Self::Prompts, Self::Resources];

    pub(crate) const fn as_str(self) -> &'static str {
        match self {
            Self::Tools => "tools",
            Self::Prompts => "prompts",
            Self::Resources => "resources",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum McpAuthType {
    None,
}

#[derive(Clone, Deserialize)]
pub(crate) struct McpServerTarget {
    id: String,
    name: String,
    url: String,
    #[serde(deserialize_with = "string_enum")]
    auth_type: McpAuthType,
    #[serde(default)]
    disabled_capabilities: Vec<McpCapability>,
}

impl McpServerTarget {
    pub(crate) fn id(&self) -> &str {
        &self.id
    }

    pub(crate) fn name(&self) -> &str {
        &self.name
    }

    pub(crate) fn url(&self) -> &str {
        &self.url
    }

    pub(crate) fn auth_type(&self) -> McpAuthType {
        self.auth_type
    }

    pub(crate) fn is_disabled(&self, capability: McpCapability) -> bool {
        self.disabled_capabilities.contains(&capability)
    }

    pub(crate) fn has_disabled_capabilities(&self) -> bool {
        !self.disabled_capabilities.is_empty()
    }
}

#[derive(Deserialize)]
pub(crate) struct McpAttribution {
    organization_id: OrganizationId,
    project_id: Option<ProjectId>,
    api_key_id: String,
    #[serde(default)]
    key_name: Option<String>,
    #[serde(default)]
    user_id: Option<String>,
    #[serde(default)]
    user_name: Option<String>,
    #[serde(default)]
    user_email: Option<String>,
    #[serde(default)]
    key_metadata: BTreeMap<String, MetadataValue>,
}

impl McpAttribution {
    pub(crate) fn organization_id(&self) -> &OrganizationId {
        &self.organization_id
    }

    pub(crate) fn project_id(&self) -> Option<&ProjectId> {
        self.project_id.as_ref()
    }

    pub(crate) fn api_key_id(&self) -> &str {
        &self.api_key_id
    }

    pub(crate) fn key_name(&self) -> Option<&str> {
        non_blank(self.key_name.as_deref())
    }

    pub(crate) fn user_id(&self) -> Option<&str> {
        non_blank(self.user_id.as_deref())
    }

    pub(crate) fn user_name(&self) -> Option<&str> {
        non_blank(self.user_name.as_deref())
    }

    pub(crate) fn user_email(&self) -> Option<&str> {
        non_blank(self.user_email.as_deref())
    }

    pub(crate) fn key_metadata(&self) -> &BTreeMap<String, MetadataValue> {
        &self.key_metadata
    }
}

#[derive(Deserialize)]
struct WireMcpResolutionResponse {
    version: u8,
    server: McpServerTarget,
    attribution: McpAttribution,
    #[serde(deserialize_with = "string_enum")]
    ingestion_mode: IngestionMode,
    ingestion: Option<IngestionGrant>,
}

pub(crate) struct McpResolvedContext {
    server: McpServerTarget,
    attribution: McpAttribution,
    ingestion_mode: IngestionMode,
    ingestion: Option<IngestionGrant>,
}

impl McpResolvedContext {
    pub(crate) fn server(&self) -> &McpServerTarget {
        &self.server
    }

    pub(crate) fn attribution(&self) -> &McpAttribution {
        &self.attribution
    }

    pub(crate) fn ingestion_mode(&self) -> IngestionMode {
        self.ingestion_mode
    }

    pub(crate) fn delivery_target(&self) -> Option<(&ProjectId, &IngestionGrant)> {
        if self.ingestion_mode == IngestionMode::None {
            return None;
        }
        Some((
            self.attribution.project_id.as_ref()?,
            self.ingestion.as_ref()?,
        ))
    }
}

fn valid_mcp_server_url(raw_url: &str) -> bool {
    url::Url::parse(raw_url).is_ok_and(|url| {
        matches!(url.scheme(), "http" | "https")
            && url.host().is_some()
            && url.username().is_empty()
            && url.password().is_none()
            && url.fragment().is_none()
    })
}

pub(super) fn decode_mcp(bytes: &[u8], now: u64) -> Result<McpResolvedContext, ResolutionError> {
    let wire: WireMcpResolutionResponse =
        serde_json::from_slice(bytes).map_err(|_| ResolutionError::InvalidResponse)?;
    if wire.version != 1
        || wire.server.id.trim().is_empty()
        || wire.server.name.trim().is_empty()
        || !valid_mcp_server_url(&wire.server.url)
        || [
            wire.attribution.organization_id.as_str(),
            wire.attribution.api_key_id.as_str(),
        ]
        .into_iter()
        .chain(wire.attribution.project_id.as_ref().map(ProjectId::as_str))
        .chain(wire.attribution.user_id.as_deref())
        .any(|value| value.trim().is_empty())
        || !valid_ingestion_for_tenant(
            wire.ingestion.as_ref(),
            wire.ingestion_mode,
            &wire.attribution.organization_id,
            wire.attribution.project_id.as_ref(),
            now,
        )
    {
        return Err(ResolutionError::InvalidResponse);
    }
    Ok(McpResolvedContext {
        server: wire.server,
        attribution: wire.attribution,
        ingestion_mode: wire.ingestion_mode,
        ingestion: wire.ingestion,
    })
}
