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
    fn is_unrestricted_for(&self, lower_server: &str) -> bool {
        self.excludes.is_empty()
            && self.includes.iter().any(|entry| {
                let (server_glob, tool_glob) = split_entry(entry);
                is_all_wildcards(tool_glob) && matches_glob(server_glob, lower_server)
            })
    }

    fn allows(&self, lower_server: &str, lower_source: Option<&str>, lower_tool: &str) -> bool {
        self.includes
            .iter()
            .any(|entry| matches_entry(entry, lower_server, lower_tool))
            && !self.excludes.iter().any(|entry| {
                matches_entry(entry, lower_server, lower_tool)
                    || lower_source.is_some_and(|source| matches_entry(entry, source, lower_tool))
            })
    }
}

/// Splits an entry at its first `:` into a server and a tool glob. Without `:`
/// the entry only checks the tool name, on any server.
fn split_entry(entry: &str) -> (&str, &str) {
    entry.split_once(':').unwrap_or(("*", entry))
}

fn matches_entry(entry: &str, lower_server: &str, lower_tool: &str) -> bool {
    let (server_glob, tool_glob) = split_entry(entry);
    matches_glob(server_glob, lower_server) && matches_glob(tool_glob, lower_tool)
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

    fn allows_tool(&self, lower_server: &str, tool_name: &str) -> bool {
        let lower_tool = tool_name.to_lowercase();
        self.0
            .iter()
            .any(|policy| policy.allows(lower_server, None, &lower_tool))
    }

    /// `tool_name` is the source server's own name for the tool, without the
    /// `<source>__` prefix. Excludes for the source server also apply here, so a
    /// blocked tool cannot be reached through a virtual server.
    pub(crate) fn allows_virtual_tool(
        &self,
        virtual_server: &str,
        source_server: &str,
        tool_name: &str,
    ) -> bool {
        let (lower_server, lower_source, lower_tool) = (
            virtual_server.to_lowercase(),
            source_server.to_lowercase(),
            tool_name.to_lowercase(),
        );
        self.0
            .iter()
            .any(|policy| policy.allows(&lower_server, Some(&lower_source), &lower_tool))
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
            .filter(|name| !name.is_empty() && name.trim() == *name)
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

    fn policy(includes: &[&str], excludes: &[&str]) -> McpToolPolicySet {
        let owned = |entries: &[&str]| entries.iter().map(|&entry| entry.to_owned()).collect();
        McpToolPolicySet(vec![McpToolPolicy {
            includes: owned(includes),
            excludes: owned(excludes),
        }])
    }

    #[test]
    fn entries_check_server_and_tool_name_separately() {
        let by_tool = policy(&["*search*"], &[]);
        assert!(by_tool.allows_call("github", Some("search_code")));
        assert!(!by_tool.allows_call("elasticsearch", Some("drop_index")));

        let blocked = policy(&["*"], &["git*", "delete_*", "*:drop_*"]);
        assert!(blocked.allows_call("github", Some("list_issues")));
        assert!(blocked.allows_call("github", Some("ns:drop_table")));
        for tool in ["git_push", "Delete_repo", "drop_table"] {
            assert!(!blocked.allows_call("github", Some(tool)), "{tool}");
        }
    }

    #[test]
    fn virtual_tools_match_without_prefix_and_keep_source_excludes() {
        let by_name = policy(&["bundle:create_*"], &[]);
        assert!(by_name.allows_virtual_tool("bundle", "linear", "create_issue"));
        assert!(!by_name.allows_virtual_tool("bundle", "linear", "list__issues"));

        let source_exclude = policy(&["*"], &["linear:create_issue"]);
        assert!(!source_exclude.allows_virtual_tool("bundle", "Linear", "create_issue"));
        assert!(source_exclude.allows_virtual_tool("bundle", "jira", "create_issue"));

        // Allowing the source server alone does not grant access to the virtual server.
        assert!(!policy(&["linear:*"], &[]).allows_virtual_tool("bundle", "linear", "get"));
    }
}
