use axum::http::{HeaderName, HeaderValue};
use secrecy::{ExposeSecret, SecretString};
use serde::Deserialize;

use crate::mcp::policy::McpToolPolicySet;

use super::{
    ResolutionError,
    contracts::{
        GatewayAttribution, IngestionGrant, IngestionMode, ProjectId, string_enum,
        valid_ingestion_for_tenant,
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
#[serde(rename_all = "snake_case")]
pub(crate) enum McpAuthType {
    None,
    ApiKeyShared,
    ApiKeyUser,
    OauthUser,
    OauthClientCredentials,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Deserialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum McpCredentialStatus {
    #[default]
    Ready,
    MissingUserCredential,
    MissingUserIdentity,
    MissingSharedCredential,
}

#[derive(Clone, Deserialize)]
pub(crate) struct McpAuthHeader {
    name: String,
    value: SecretString,
}

impl McpAuthHeader {
    pub(crate) fn to_header_pair(&self) -> Option<(HeaderName, HeaderValue)> {
        let name = HeaderName::from_bytes(self.name.as_bytes()).ok()?;
        let secret = self.value.expose_secret();
        if secret.trim().is_empty() {
            return None;
        }
        let mut value = HeaderValue::from_str(secret).ok()?;
        value.set_sensitive(true);
        Some((name, value))
    }
}

#[derive(Clone, Deserialize)]
pub(crate) struct McpRemoteServerTarget {
    id: String,
    name: String,
    url: String,
    #[serde(deserialize_with = "string_enum")]
    auth_type: McpAuthType,
    #[serde(default)]
    credential_status: McpCredentialStatus,
    #[serde(default)]
    auth_header: Option<McpAuthHeader>,
    #[serde(default)]
    setup_url: Option<String>,
    #[serde(default)]
    disabled_capabilities: Vec<McpCapability>,
}

impl McpRemoteServerTarget {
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

    pub(crate) fn credential_status(&self) -> McpCredentialStatus {
        self.credential_status
    }

    pub(crate) fn auth_header(&self) -> Option<&McpAuthHeader> {
        self.auth_header.as_ref()
    }

    pub(crate) fn setup_url(&self) -> Option<&str> {
        self.setup_url.as_deref()
    }

    pub(crate) fn is_disabled(&self, capability: McpCapability) -> bool {
        self.disabled_capabilities.contains(&capability)
    }

    pub(crate) fn has_disabled_capabilities(&self) -> bool {
        !self.disabled_capabilities.is_empty()
    }
}

#[derive(Clone, Deserialize)]
pub(crate) struct McpVirtualSourceTarget {
    #[serde(flatten)]
    server: McpRemoteServerTarget,
    #[serde(default)]
    tools: Vec<String>,
}

impl McpVirtualSourceTarget {
    pub(crate) fn server(&self) -> &McpRemoteServerTarget {
        &self.server
    }

    pub(crate) fn tools(&self) -> &[String] {
        &self.tools
    }

    pub(crate) fn allows_tool(&self, tool_name: &str) -> bool {
        self.tools.iter().any(|allowed| allowed == tool_name)
    }
}

#[derive(Clone, Deserialize)]
pub(crate) struct McpVirtualServerTarget {
    id: String,
    name: String,
    #[serde(default)]
    instructions: Option<String>,
    #[serde(default)]
    sources: Vec<McpVirtualSourceTarget>,
}

impl McpVirtualServerTarget {
    pub(crate) fn id(&self) -> &str {
        &self.id
    }

    pub(crate) fn name(&self) -> &str {
        &self.name
    }

    pub(crate) fn instructions(&self) -> Option<&str> {
        self.instructions
            .as_deref()
            .map(str::trim)
            .filter(|text| !text.is_empty())
    }

    pub(crate) fn sources(&self) -> &[McpVirtualSourceTarget] {
        &self.sources
    }

    pub(crate) fn find_source_for_tool<'a>(
        &self,
        prefixed_name: &'a str,
    ) -> Option<(&McpVirtualSourceTarget, &'a str)> {
        let mut matched: Option<(&McpVirtualSourceTarget, &'a str)> = None;
        for source in &self.sources {
            let Some(tool_name) = prefixed_name
                .strip_prefix(source.server.name.as_str())
                .and_then(|rest| rest.strip_prefix("__"))
            else {
                continue;
            };
            if !source.server.is_disabled(McpCapability::Tools) && source.allows_tool(tool_name) {
                if matched.is_some() {
                    return None;
                }
                matched = Some((source, tool_name));
            }
        }
        matched
    }

    pub(crate) fn has_ambiguous_tool_names(&self) -> bool {
        let mut seen = std::collections::HashSet::new();
        for source in &self.sources {
            for tool in &source.tools {
                let composed = format!("{}__{tool}", source.server.name);
                if !seen.insert(composed) {
                    return true;
                }
            }
        }
        false
    }
}

#[derive(Clone)]
pub(crate) enum McpServerTarget {
    Remote(McpRemoteServerTarget),
    Virtual(McpVirtualServerTarget),
}

impl<'de> Deserialize<'de> for McpServerTarget {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: serde::Deserializer<'de>,
    {
        let value = serde_json::Value::deserialize(deserializer)?;
        // Default untagged v1 server payloads to Remote so rolling upgrades
        // remain compatible with older web control-plane instances.
        match value.get("type").and_then(serde_json::Value::as_str) {
            None | Some("remote") => serde_json::from_value(value)
                .map(Self::Remote)
                .map_err(serde::de::Error::custom),
            Some("virtual") => serde_json::from_value(value)
                .map(Self::Virtual)
                .map_err(serde::de::Error::custom),
            Some(other) => Err(serde::de::Error::unknown_variant(
                other,
                &["remote", "virtual"],
            )),
        }
    }
}

impl McpServerTarget {
    pub(crate) fn id(&self) -> &str {
        match self {
            Self::Remote(server) => server.id(),
            Self::Virtual(server) => server.id(),
        }
    }

    pub(crate) fn name(&self) -> &str {
        match self {
            Self::Remote(server) => server.name(),
            Self::Virtual(server) => server.name(),
        }
    }
}

#[derive(Deserialize)]
struct WireMcpResolutionResponse {
    version: u8,
    server: McpServerTarget,
    tool_policies: McpToolPolicySet,
    attribution: GatewayAttribution,
    #[serde(deserialize_with = "string_enum")]
    ingestion_mode: IngestionMode,
    ingestion: Option<IngestionGrant>,
}

pub(crate) struct McpResolvedContext {
    server: McpServerTarget,
    tool_policy: McpToolPolicySet,
    attribution: GatewayAttribution,
    ingestion_mode: IngestionMode,
    ingestion: Option<IngestionGrant>,
}

impl McpResolvedContext {
    pub(crate) fn server(&self) -> &McpServerTarget {
        &self.server
    }

    pub(crate) fn tool_policy(&self) -> &McpToolPolicySet {
        &self.tool_policy
    }

    pub(crate) fn attribution(&self) -> &GatewayAttribution {
        &self.attribution
    }

    pub(crate) fn ingestion_mode(&self) -> IngestionMode {
        self.ingestion_mode
    }

    pub(crate) fn delivery_target(&self) -> Option<(&ProjectId, &IngestionGrant)> {
        if self.ingestion_mode == IngestionMode::None {
            return None;
        }
        Some((self.attribution.project_id()?, self.ingestion.as_ref()?))
    }
}

pub(super) fn decode_mcp(bytes: &[u8], now: u64) -> Result<McpResolvedContext, ResolutionError> {
    let wire: WireMcpResolutionResponse =
        serde_json::from_slice(bytes).map_err(|_| ResolutionError::InvalidResponse)?;
    if wire.version != 1
        || !wire.attribution.has_valid_identifiers()
        || !valid_ingestion_for_tenant(
            wire.ingestion.as_ref(),
            wire.ingestion_mode,
            wire.attribution.organization_id(),
            wire.attribution.project_id(),
            now,
        )
        || matches!(&wire.server, McpServerTarget::Virtual(v) if v.has_ambiguous_tool_names())
    {
        return Err(ResolutionError::InvalidResponse);
    }
    Ok(McpResolvedContext {
        server: wire.server,
        tool_policy: wire.tool_policies,
        attribution: wire.attribution,
        ingestion_mode: wire.ingestion_mode,
        ingestion: wire.ingestion,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn virtual_source_lookup_handles_trailing_underscore_in_source_name() {
        let payload = json!({
            "version": 1,
            "server": {
                "type": "virtual",
                "id": "vs-1",
                "name": "bundle",
                "sources": [{
                    "id": "src-1",
                    "name": "github_",
                    "url": "https://example.com/mcp",
                    "auth_type": "none",
                    "tools": ["list_issues"],
                }],
            },
            "tool_policies": [{"includes": ["*"], "excludes": []}],
            "attribution": {
                "organization_id": "org-1",
                "project_id": "proj-1",
                "key_id": "key-1",
                "user_groups": [],
            },
            "ingestion_mode": "none",
            "ingestion": null,
        });
        let resolved = decode_mcp(payload.to_string().as_bytes(), 0).unwrap();
        let McpServerTarget::Virtual(virtual_server) = resolved.server() else {
            panic!("expected virtual server");
        };
        let (source, tool) = virtual_server
            .find_source_for_tool("github___list_issues")
            .expect("should match trailing-underscore source");
        assert_eq!(source.server().name(), "github_");
        assert_eq!(tool, "list_issues");
    }

    #[test]
    fn decode_mcp_accepts_untagged_legacy_v1_remote_server() {
        let payload = json!({
            "version": 1,
            "server": {
                "id": "mcp-1",
                "name": "github",
                "url": "https://example.com/mcp",
                "auth_type": "none",
            },
            "tool_policies": [{"includes": ["*"], "excludes": []}],
            "attribution": {
                "organization_id": "org-1",
                "project_id": "proj-1",
                "key_id": "key-1",
                "user_groups": [],
            },
            "ingestion_mode": "none",
            "ingestion": null,
        });
        let resolved = decode_mcp(payload.to_string().as_bytes(), 0).unwrap();
        let McpServerTarget::Remote(remote) = resolved.server() else {
            panic!("expected untagged v1 server to decode as remote");
        };
        assert_eq!(remote.name(), "github");
    }

    #[test]
    fn decode_mcp_rejects_ambiguous_composed_virtual_tool_names() {
        let payload = json!({
            "version": 1,
            "server": {
                "type": "virtual",
                "id": "vs-1",
                "name": "bundle",
                "sources": [
                    {
                        "id": "src-1",
                        "name": "git",
                        "url": "https://example.com/mcp-1",
                        "auth_type": "none",
                        "tools": ["_status"],
                    },
                    {
                        "id": "src-2",
                        "name": "git_",
                        "url": "https://example.com/mcp-2",
                        "auth_type": "none",
                        "tools": ["status"],
                    },
                ],
            },
            "tool_policies": [{"includes": ["*"], "excludes": []}],
            "attribution": {
                "organization_id": "org-1",
                "project_id": "proj-1",
                "key_id": "key-1",
                "user_groups": [],
            },
            "ingestion_mode": "none",
            "ingestion": null,
        });
        assert!(matches!(
            decode_mcp(payload.to_string().as_bytes(), 0),
            Err(ResolutionError::InvalidResponse)
        ));
    }
}
