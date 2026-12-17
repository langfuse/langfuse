use serde::Deserialize;
use serde_json::Value;

/// Pre-normalized (trimmed, lowercased, split into includes/excludes) by Web `/mcp/resolve`.
#[derive(Debug, Clone, Deserialize)]
struct McpToolPolicy {
    includes: Vec<String>,
    #[serde(default)]
    excludes: Vec<String>,
}

impl McpToolPolicy {
    fn is_unrestricted_for(&self, lower_server_name: &str) -> bool {
        if !self.excludes.is_empty() {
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

/// Union of matching `MCP_ACCESS` policies returned by Web `/mcp/resolve` (`[]` denies all).
#[derive(Debug, Clone, Deserialize)]
#[serde(transparent)]
pub(crate) struct McpToolPolicySet(Vec<McpToolPolicy>);

impl McpToolPolicySet {
    pub(crate) fn is_unrestricted(&self, server_name: &str) -> bool {
        let lower_server = server_name.to_lowercase();
        self.0
            .iter()
            .any(|policy| policy.is_unrestricted_for(&lower_server))
    }

    pub(crate) fn allows_tool(&self, lower_server_name: &str, tool_name: &str) -> bool {
        let lower_slug = format!("{lower_server_name}:{}", tool_name.to_lowercase());
        self.0.iter().any(|policy| policy.matches_slug(&lower_slug))
    }

    /// Evaluates a `tools/call` target name; fails closed when a restricted policy
    /// receives a missing, blank, or untrimmed tool name (preventing whitespace
    /// bypasses against upstream servers that trim `params.name`).
    pub(crate) fn allows_call(&self, server_name: &str, tool_name: Option<&str>) -> bool {
        if self.is_unrestricted(server_name) {
            return true;
        }
        tool_name
            .filter(|name| !name.is_empty() && name.trim() == *name)
            .is_some_and(|name| self.allows_tool(&server_name.to_lowercase(), name))
    }
}

/// Filters `result.tools` in place against `tool_policy`.
/// Returns `true` only when at least one tool was removed so callers forward
/// original bytes verbatim whenever nothing changed.
pub(crate) fn filter_tools_list_in_place(
    value: &mut Value,
    server_name: &str,
    tool_policy: &McpToolPolicySet,
) -> bool {
    let Some(tools) = value
        .get_mut("result")
        .and_then(Value::as_object_mut)
        .and_then(|result| result.get_mut("tools"))
        .and_then(Value::as_array_mut)
    else {
        return false;
    };
    let lower_server = server_name.to_lowercase();
    let original_len = tools.len();
    tools.retain(|tool| {
        tool.get("name")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|name| !name.is_empty())
            .is_some_and(|name| tool_policy.allows_tool(&lower_server, name))
    });
    tools.len() != original_len
}

fn is_all_wildcards(value: &str) -> bool {
    !value.is_empty() && value.bytes().all(|byte| byte == b'*')
}

/// Case-sensitive glob matcher supporting `*` wildcards (callers lowercase both inputs).
fn matches_glob(pattern: &str, value: &str) -> bool {
    let mut parts = pattern.split('*');
    let Some(first) = parts.next() else {
        return false;
    };
    let Some(last) = parts.next_back() else {
        return pattern == value;
    };
    let Some(mut rest) = value.strip_prefix(first).and_then(|s| s.strip_suffix(last)) else {
        return false;
    };
    parts.all(|part| {
        let Some((_, after)) = rest.split_once(part) else {
            return false;
        };
        rest = after;
        true
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn glob_and_policy_union_semantics() {
        let policy_set = McpToolPolicySet(vec![
            McpToolPolicy {
                includes: vec!["github:*".to_owned()],
                excludes: vec!["github:delete_*".to_owned()],
            },
            McpToolPolicy {
                includes: vec!["linear:list_*".to_owned()],
                excludes: vec![],
            },
        ]);

        assert!(policy_set.allows_call("github", Some("list_issues")));
        assert!(!policy_set.allows_call("github", Some("delete_repo")));
        assert!(!policy_set.allows_call("github", Some(" delete_repo")));
        assert!(!policy_set.allows_call("github", Some("list_issues ")));
        assert!(policy_set.allows_call("linear", Some("list_issues")));
        assert!(!policy_set.allows_call("linear", Some("create_issue")));
        assert!(!policy_set.allows_call("notion", Some("search")));
    }
}
