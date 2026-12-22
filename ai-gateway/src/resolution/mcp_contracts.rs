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

/// Reserved HTTP, MCP, trace, and gateway headers that an upstream auth header
/// must never overwrite (note: `authorization` and `x-api-key` are intentionally
/// allowed because MCP servers commonly authenticate via them).
const RESERVED_MCP_AUTH_HEADERS: &[&str] = &[
    "accept",
    "accept-encoding",
    "baggage",
    "connection",
    "content-length",
    "content-type",
    "host",
    "keep-alive",
    "langfuse-gateway-hop",
    "mcp-method",
    "mcp-name",
    "mcp-protocol-version",
    "mcp-session-id",
    "proxy-authenticate",
    "proxy-authorization",
    "proxy-connection",
    "te", // codespell:ignore
    "traceparent",
    "tracestate",
    "trailer",
    "transfer-encoding",
    "upgrade",
];

fn valid_mcp_auth_header_name(raw_name: &str) -> Option<HeaderName> {
    let name = HeaderName::from_bytes(raw_name.as_bytes()).ok()?;
    let lower = name.as_str();
    if RESERVED_MCP_AUTH_HEADERS.contains(&lower)
        || lower.starts_with("proxy-")
        || lower.starts_with("mcp-param-")
        || lower.starts_with("langfuse-")
    {
        return None;
    }
    Some(name)
}

impl McpAuthHeader {
    pub(crate) fn has_valid_name(&self) -> bool {
        valid_mcp_auth_header_name(&self.name).is_some()
    }

    pub(crate) fn to_header_pair(&self) -> Option<(HeaderName, HeaderValue)> {
        let name = valid_mcp_auth_header_name(&self.name)?;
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
    #[serde(default)]
    updated_at: Option<u64>,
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

    pub(crate) fn updated_at(&self) -> Option<u64> {
        self.updated_at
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

    /// Whether this source has a tool whose `<source>__<tool>` name equals
    /// `prefixed_name` under the case folding used by tool policies.
    fn collides_with(&self, prefixed_name: &str) -> bool {
        // Server names are ASCII, so only the tool part needs Unicode folding.
        let name = self.server.name.as_str();
        prefixed_name
            .split_at_checked(name.len())
            .filter(|(prefix, _)| prefix.eq_ignore_ascii_case(name))
            .and_then(|(_, rest)| rest.strip_prefix("__"))
            .is_some_and(|tool_name| {
                self.tools
                    .iter()
                    .any(|tool| eq_ignore_policy_case(tool, tool_name))
            })
    }
}

/// Equivalent to comparing `str::to_lowercase()` results, without allocating for ASCII names.
fn eq_ignore_policy_case(left: &str, right: &str) -> bool {
    left.eq_ignore_ascii_case(right)
        || (!(left.is_ascii() && right.is_ascii()) && left.to_lowercase() == right.to_lowercase())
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

    /// Returns the source owning `prefixed_name` for both `tools/list` and `tools/call`.
    ///
    /// Tool policies ignore case, so a name that another source also claims in
    /// any casing is ambiguous and resolves to nothing. Sources with disabled
    /// tools keep their claim; otherwise disabling one would reroute its calls.
    pub(crate) fn find_source_for_tool<'a>(
        &self,
        prefixed_name: &'a str,
    ) -> Option<(&McpVirtualSourceTarget, &'a str)> {
        let (owner_index, owner, tool_name) =
            self.sources
                .iter()
                .enumerate()
                .find_map(|(index, source)| {
                    let tool_name = prefixed_name
                        .strip_prefix(source.server.name.as_str())?
                        .strip_prefix("__")?;
                    source
                        .allows_tool(tool_name)
                        .then_some((index, source, tool_name))
                })?;
        if owner.server.is_disabled(McpCapability::Tools) {
            return None;
        }
        let is_ambiguous = self
            .sources
            .iter()
            .enumerate()
            .any(|(index, source)| index != owner_index && source.collides_with(prefixed_name));
        (!is_ambiguous).then_some((owner, tool_name))
    }
}

#[derive(Clone, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub(crate) enum McpServerTarget {
    Remote(McpRemoteServerTarget),
    Virtual(McpVirtualServerTarget),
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

fn valid_mcp_server_url(raw_url: &str) -> bool {
    url::Url::parse(raw_url).is_ok_and(|url| {
        matches!(url.scheme(), "http" | "https")
            && url.host().is_some()
            && url.username().is_empty()
            && url.password().is_none()
            && url.fragment().is_none()
    })
}

fn valid_remote_target(server: &McpRemoteServerTarget) -> bool {
    !server.id.trim().is_empty()
        && !server.name.trim().is_empty()
        && valid_mcp_server_url(&server.url)
        && server
            .auth_header
            .as_ref()
            .is_none_or(McpAuthHeader::has_valid_name)
}

fn valid_server_target(server: &McpServerTarget) -> bool {
    match server {
        McpServerTarget::Remote(remote) => valid_remote_target(remote),
        McpServerTarget::Virtual(virtual_server) => {
            !virtual_server.id.trim().is_empty()
                && !virtual_server.name.trim().is_empty()
                && virtual_server
                    .sources
                    .iter()
                    .all(|source| valid_remote_target(&source.server))
        }
    }
}

pub(super) fn decode_mcp(bytes: &[u8], now: u64) -> Result<McpResolvedContext, ResolutionError> {
    let wire: WireMcpResolutionResponse =
        serde_json::from_slice(bytes).map_err(|_| ResolutionError::InvalidResponse)?;
    if wire.version != 1
        || !valid_server_target(&wire.server)
        || !wire.attribution.has_valid_identifiers()
        || !valid_ingestion_for_tenant(
            wire.ingestion.as_ref(),
            wire.ingestion_mode,
            wire.attribution.organization_id(),
            wire.attribution.project_id(),
            now,
        )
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
                "sources": [
                    {
                        "id": "src-1",
                        "name": "github_",
                        "url": "https://example.com/mcp",
                        "auth_type": "none",
                        "tools": ["list_issues", "read"],
                    },
                    {
                        "id": "src-2",
                        "name": "github",
                        "url": "https://example.com/mcp2",
                        "auth_type": "none",
                        "tools": ["_read"],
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
        let resolved = decode_mcp(payload.to_string().as_bytes(), 0).unwrap();
        let McpServerTarget::Virtual(virtual_server) = resolved.server() else {
            panic!("expected virtual server");
        };
        let (source, tool) = virtual_server
            .find_source_for_tool("github___list_issues")
            .expect("should match trailing-underscore source");
        assert_eq!(source.server().name(), "github_");
        assert_eq!(tool, "list_issues");
        assert!(
            virtual_server
                .find_source_for_tool("github___read")
                .is_none(),
            "ambiguous colliding qualified tool name must be excluded"
        );
    }

    #[test]
    fn decode_mcp_rejects_reserved_auth_header_names_and_accepts_standard_auth_headers() {
        let make_payload = |header_name: &str| {
            json!({
                "version": 1,
                "server": {
                    "type": "remote",
                    "id": "mcp-1",
                    "name": "github",
                    "url": "https://example.com/mcp",
                    "auth_type": "api_key_shared",
                    "auth_header": { "name": header_name, "value": "Bearer tok" },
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
            })
        };

        assert!(decode_mcp(make_payload("Authorization").to_string().as_bytes(), 0).is_ok());
        assert!(decode_mcp(make_payload("X-Api-Key").to_string().as_bytes(), 0).is_ok());
        for forbidden in [
            "Host",
            "Content-Length",
            "Langfuse-Gateway-Hop",
            "Mcp-Method",
            "Mcp-Name",
            "Mcp-Session-Id",
            "Mcp-Param-Foo",
            "Proxy-Authenticate",
            "Proxy-Authorization",
            "Traceparent",
            "Tracestate",
            "Baggage",
        ] {
            assert!(
                decode_mcp(make_payload(forbidden).to_string().as_bytes(), 0).is_err(),
                "expected {forbidden} to be rejected",
            );
        }

        // Blank values with valid header names still decode cleanly so a single
        // misconfigured virtual source does not fail the entire virtual server;
        // `to_header_pair()` skips them at header-injection time.
        let mut blank_value_payload = make_payload("Authorization");
        blank_value_payload["server"]["auth_header"]["value"] = json!("   ");
        let decoded = decode_mcp(blank_value_payload.to_string().as_bytes(), 0).unwrap();
        let McpServerTarget::Remote(remote) = decoded.server() else {
            panic!("expected remote server");
        };
        assert!(remote.auth_header().unwrap().to_header_pair().is_none());
    }
}
