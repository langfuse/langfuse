//! Only confirmed upstream versions are shared across gateway replicas. A Redis
//! miss or outage falls back to read-only negotiation, never a trial tool call.

use std::sync::Arc;

use crate::{
    inference::InferenceService,
    redis_store::{Breaker, GatewayRedis},
    resolution::{McpAuthType, McpRemoteServerTarget, McpResolvedContext},
};

use super::protocol::{MCP_LEGACY_PROTOCOL_VERSION, MCP_PROTOCOL_VERSION, McpProtocolEra};

const TTL_SECONDS: u64 = 24 * 60 * 60;

pub(crate) struct McpProtocolCache {
    redis: Arc<GatewayRedis>,
    breaker: Breaker,
}

impl McpProtocolCache {
    pub(crate) fn new(redis: Arc<GatewayRedis>) -> Self {
        Self {
            redis,
            breaker: Breaker::new(),
        }
    }
}

pub(super) struct SourceProtocolCache {
    store: Arc<McpProtocolCache>,
    key: String,
}

impl SourceProtocolCache {
    pub(super) fn for_source(
        inference: &InferenceService,
        client_era: McpProtocolEra,
        resolved: &McpResolvedContext,
        server: &McpRemoteServerTarget,
    ) -> Option<Self> {
        // A legacy client always needs a fresh initialize, even on a dual-era
        // server. Its handshake says nothing about the best route for modern clients.
        if client_era == McpProtocolEra::Legacy {
            return None;
        }
        let store = inference.mcp_protocol_cache()?;
        let attribution = resolved.attribution();
        let org = attribution.organization_id().as_str();
        let id = server.id();
        let revision = server.updated_at()?;
        let mut key = format!("gateway-mcp-protocol:{org}:{id}:{revision}");
        if matches!(
            server.auth_type(),
            McpAuthType::ApiKeyUser | McpAuthType::OauthUser
        ) {
            key.push_str(":u:");
            key.push_str(attribution.user_id()?);
        }
        Some(Self {
            store: Arc::clone(store),
            key,
        })
    }

    pub(super) async fn cached_version(&self) -> Option<McpProtocolEra> {
        let version: Option<String> = self
            .store
            .redis
            .query_cmd(
                &self.store.breaker,
                "mcp_protocol_cache_get",
                redis::cmd("GET").arg(&self.key),
            )
            .await
            .ok()?;
        match version.as_deref()? {
            MCP_PROTOCOL_VERSION => Some(McpProtocolEra::Modern),
            MCP_LEGACY_PROTOCOL_VERSION => Some(McpProtocolEra::Legacy),
            _ => None,
        }
    }

    pub(super) async fn record_confirmed(&self, era: McpProtocolEra) {
        let _: Result<(), _> = self
            .store
            .redis
            .query_cmd(
                &self.store.breaker,
                "mcp_protocol_cache_set",
                redis::cmd("SET")
                    .arg(&self.key)
                    .arg(era.version())
                    .arg("EX")
                    .arg(TTL_SECONDS),
            )
            .await;
    }

    // A late rejection can evict a newer decision. The next request just rediscovers it.
    pub(super) async fn invalidate(&self) {
        let _: Result<u64, _> = self
            .store
            .redis
            .query_cmd(
                &self.store.breaker,
                "mcp_protocol_cache_del",
                redis::cmd("DEL").arg(&self.key),
            )
            .await;
    }
}
