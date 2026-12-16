use std::{
    collections::HashMap,
    sync::Arc,
    time::{Duration, Instant},
};

use quick_cache::sync::Cache;
use serde::Deserialize;

const TOOL_ANNOTATION_CACHE_TTL: Duration = Duration::from_mins(5);
const TOOL_ANNOTATION_CACHE_MAX_ENTRIES: usize = 4096;

#[derive(Debug, Clone, Deserialize)]
pub(crate) struct WireMcpToolPolicy {
    pub(crate) patterns: Vec<String>,
    #[serde(default)]
    pub(crate) read_only_only: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum ToolCallVerdict {
    Allowed,
    Denied,
    RequiresReadOnly,
}

#[derive(Debug, Clone)]
struct CompiledMcpToolPolicy {
    includes: Vec<String>,
    excludes: Vec<String>,
    read_only_only: bool,
}

impl CompiledMcpToolPolicy {
    fn from_wire(wire: WireMcpToolPolicy) -> Option<Self> {
        let mut includes = Vec::new();
        let mut excludes = Vec::new();
        for raw in wire.patterns {
            let trimmed = raw.trim();
            if trimmed.is_empty() {
                continue;
            }
            let lower = trimmed.to_lowercase();
            if let Some(excluded) = lower.strip_prefix('-') {
                if !excluded.is_empty() {
                    excludes.push(excluded.to_owned());
                }
            } else {
                includes.push(lower);
            }
        }
        (!includes.is_empty()).then_some(Self {
            includes,
            excludes,
            read_only_only: wire.read_only_only,
        })
    }

    fn is_unrestricted_for(&self, lower_server_name: &str) -> bool {
        if self.read_only_only || !self.excludes.is_empty() {
            return false;
        }
        self.includes.iter().any(|pattern| {
            is_all_wildcards(pattern)
                || pattern
                    .split_once(':')
                    .is_some_and(|(server_part, tool_part)| {
                        is_all_wildcards(tool_part) && matches_glob(server_part, lower_server_name)
                    })
        })
    }

    fn matches_slug(&self, lower_slug: &str) -> bool {
        self.includes
            .iter()
            .any(|pattern| matches_glob(pattern, lower_slug))
            && !self
                .excludes
                .iter()
                .any(|pattern| matches_glob(pattern, lower_slug))
    }
}

#[derive(Debug, Clone)]
pub(crate) struct McpToolPolicySet {
    unrestricted: bool,
    policies: Vec<CompiledMcpToolPolicy>,
}

impl McpToolPolicySet {
    pub(crate) fn unrestricted() -> Self {
        Self {
            unrestricted: true,
            policies: Vec::new(),
        }
    }

    pub(crate) fn from_wire(policies: Option<Vec<WireMcpToolPolicy>>) -> Self {
        let Some(wire_policies) = policies else {
            return Self::unrestricted();
        };
        Self {
            unrestricted: false,
            policies: wire_policies
                .into_iter()
                .filter_map(CompiledMcpToolPolicy::from_wire)
                .collect(),
        }
    }

    pub(crate) fn is_unrestricted(&self, server_name: &str) -> bool {
        if self.unrestricted {
            return true;
        }
        let lower_server = server_name.to_lowercase();
        self.policies
            .iter()
            .any(|policy| policy.is_unrestricted_for(&lower_server))
    }

    pub(crate) fn allows_tool(
        &self,
        lower_server_name: &str,
        tool_name: &str,
        is_read_only: bool,
    ) -> bool {
        match self.evaluate_slug(&format!("{lower_server_name}:{}", tool_name.to_lowercase())) {
            ToolCallVerdict::Allowed => true,
            ToolCallVerdict::RequiresReadOnly => is_read_only,
            ToolCallVerdict::Denied => false,
        }
    }

    pub(crate) fn evaluate_call(&self, server_name: &str, tool_name: &str) -> ToolCallVerdict {
        if self.unrestricted {
            return ToolCallVerdict::Allowed;
        }
        let lower_slug = format!(
            "{}:{}",
            server_name.to_lowercase(),
            tool_name.to_lowercase()
        );
        self.evaluate_slug(&lower_slug)
    }

    fn evaluate_slug(&self, lower_slug: &str) -> ToolCallVerdict {
        if self.unrestricted {
            return ToolCallVerdict::Allowed;
        }
        let mut requires_read_only = false;
        for policy in &self.policies {
            if !policy.matches_slug(lower_slug) {
                continue;
            }
            if !policy.read_only_only {
                return ToolCallVerdict::Allowed;
            }
            requires_read_only = true;
        }
        if requires_read_only {
            ToolCallVerdict::RequiresReadOnly
        } else {
            ToolCallVerdict::Denied
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub(crate) struct McpToolCacheKey {
    server_id: String,
    user_scope: Option<String>,
}

impl McpToolCacheKey {
    pub(crate) fn new(server_id: &str, user_scope: Option<&str>) -> Self {
        Self {
            server_id: server_id.to_owned(),
            user_scope: user_scope.map(str::to_owned),
        }
    }
}

struct CachedServerTools {
    tools: HashMap<String, bool>,
    complete: bool,
    expires_at: Instant,
}

pub(crate) struct McpToolAnnotationCache {
    entries: Cache<McpToolCacheKey, Arc<CachedServerTools>>,
}

impl Default for McpToolAnnotationCache {
    fn default() -> Self {
        Self {
            entries: Cache::new(TOOL_ANNOTATION_CACHE_MAX_ENTRIES),
        }
    }
}

impl McpToolAnnotationCache {
    pub(crate) fn lookup(&self, key: &McpToolCacheKey, tool_name: &str) -> Option<bool> {
        let entry = self.entries.get(key)?;
        if entry.expires_at <= Instant::now() {
            self.entries.remove(key);
            return None;
        }
        if let Some(&is_read_only) = entry.tools.get(tool_name) {
            return Some(is_read_only);
        }
        entry.complete.then_some(false)
    }

    pub(crate) fn record_tools(
        &self,
        key: McpToolCacheKey,
        tools: impl IntoIterator<Item = (String, bool)>,
        complete: bool,
    ) {
        let now = Instant::now();
        let expires_at = now + TOOL_ANNOTATION_CACHE_TTL;
        let next_tools = if complete {
            tools.into_iter().collect()
        } else {
            let mut merged = self
                .entries
                .get(&key)
                .filter(|existing| existing.expires_at > now)
                .map(|existing| existing.tools.clone())
                .unwrap_or_default();
            merged.extend(tools);
            merged
        };
        self.entries.insert(
            key,
            Arc::new(CachedServerTools {
                tools: next_tools,
                complete,
                expires_at,
            }),
        );
    }
}

fn is_all_wildcards(value: &str) -> bool {
    !value.is_empty() && value.bytes().all(|byte| byte == b'*')
}

/// Case-sensitive glob matcher supporting `*` wildcards (callers lowercase both inputs).
pub(crate) fn matches_glob(pattern: &str, value: &str) -> bool {
    let mut parts = pattern.split('*');
    let Some(first) = parts.next() else {
        return false;
    };
    let Some(last) = parts.next_back() else {
        return pattern == value;
    };
    if value.len() < first.len().saturating_add(last.len())
        || !value.starts_with(first)
        || !value.ends_with(last)
    {
        return false;
    }
    let mut position = first.len();
    let end = value.len() - last.len();
    for part in parts {
        let Some(slice) = value.get(position..end) else {
            return false;
        };
        let Some(offset) = slice.find(part) else {
            return false;
        };
        position += offset + part.len();
    }
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn glob_and_policy_union_semantics() {
        let policy_set = McpToolPolicySet::from_wire(Some(vec![
            WireMcpToolPolicy {
                patterns: vec!["github:*".to_owned(), "-github:delete_*".to_owned()],
                read_only_only: true,
            },
            WireMcpToolPolicy {
                patterns: vec!["github:create_issue".to_owned()],
                read_only_only: false,
            },
        ]));

        assert_eq!(
            policy_set.evaluate_call("github", "list_issues"),
            ToolCallVerdict::RequiresReadOnly
        );
        assert_eq!(
            policy_set.evaluate_call("github", "create_issue"),
            ToolCallVerdict::Allowed
        );
        assert_eq!(
            policy_set.evaluate_call("github", "delete_repo"),
            ToolCallVerdict::Denied
        );
        assert_eq!(
            policy_set.evaluate_call("linear", "list_issues"),
            ToolCallVerdict::Denied
        );

        assert!(policy_set.allows_tool("github", "list_issues", true));
        assert!(!policy_set.allows_tool("github", "list_issues", false));
        assert!(policy_set.allows_tool("github", "create_issue", false));
        assert!(!policy_set.allows_tool("github", "delete_repo", true));
    }
}
