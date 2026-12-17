use std::borrow::Cow;

use serde::{
    Deserialize, Deserializer,
    de::{MapAccess, Visitor},
};
use serde_json::value::RawValue;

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

/// `None` (field omitted by older Web during rolling deploys) allows all tools;
/// `Some(policies)` enforces the union of those policies (`Some([])` denies all).
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(transparent)]
pub(crate) struct McpToolPolicySet(Option<Vec<McpToolPolicy>>);

impl McpToolPolicySet {
    pub(crate) fn is_unrestricted(&self, server_name: &str) -> bool {
        let Some(policies) = &self.0 else {
            return true;
        };
        let lower_server = server_name.to_lowercase();
        policies
            .iter()
            .any(|policy| policy.is_unrestricted_for(&lower_server))
    }

    pub(crate) fn allows_tool(&self, lower_server_name: &str, tool_name: &str) -> bool {
        let Some(policies) = &self.0 else {
            return true;
        };
        let lower_slug = format!("{lower_server_name}:{}", tool_name.to_lowercase());
        policies
            .iter()
            .any(|policy| policy.matches_slug(&lower_slug))
    }

    /// Evaluates a `tools/call` target name; fails closed when a restricted policy
    /// receives a call with a missing/blank tool name.
    pub(crate) fn allows_call(&self, server_name: &str, tool_name: Option<&str>) -> bool {
        if self.is_unrestricted(server_name) {
            return true;
        }
        tool_name.is_some_and(|name| self.allows_tool(&server_name.to_lowercase(), name))
    }
}

/// Filters a `tools/list` JSON-RPC response using borrowed `&RawValue` tool slices
/// (inspecting only `name` without building a DOM for `inputSchema` or `description`).
/// Returns `Ok(None)` when all tools are allowed so callers forward original bytes verbatim.
pub(crate) fn filter_tools_list_bytes(
    raw_bytes: &[u8],
    server_name: &str,
    tool_policy: &McpToolPolicySet,
) -> Result<Option<Vec<u8>>, ()> {
    let RawObjectEntries(outer_entries) = serde_json::from_slice(raw_bytes).map_err(|_| ())?;
    let Some(result_raw) = outer_entries
        .iter()
        .find(|(key, _)| key == "result")
        .map(|(_, value)| *value)
    else {
        return Ok(None);
    };
    let Ok(RawObjectEntries(result_entries)) = serde_json::from_str(result_raw.get()) else {
        return Ok(None);
    };
    let Some(tools_raw) = result_entries
        .iter()
        .find(|(key, _)| key == "tools")
        .map(|(_, value)| *value)
    else {
        return Ok(None);
    };
    let Ok(raw_tools) = serde_json::from_str::<Vec<&RawValue>>(tools_raw.get()) else {
        return Ok(None);
    };

    let lower_server = server_name.to_lowercase();
    let kept: Vec<&RawValue> = raw_tools
        .iter()
        .copied()
        .filter(|raw_tool| {
            let Ok(head) = serde_json::from_str::<ToolNameHead<'_>>(raw_tool.get()) else {
                return false;
            };
            let Some(name) = head
                .name
                .as_deref()
                .map(str::trim)
                .filter(|name| !name.is_empty())
            else {
                return false;
            };
            tool_policy.allows_tool(&lower_server, name)
        })
        .collect();

    if kept.len() == raw_tools.len() {
        return Ok(None);
    }

    let rewritten =
        rebuild_tools_list_bytes(&outer_entries, &result_entries, &kept, raw_bytes.len())?;
    Ok(Some(rewritten))
}

struct RawObjectEntries<'a>(Vec<(Cow<'a, str>, &'a RawValue)>);

impl<'de: 'a, 'a> Deserialize<'de> for RawObjectEntries<'a> {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        struct EntriesVisitor;
        impl<'de> Visitor<'de> for EntriesVisitor {
            type Value = RawObjectEntries<'de>;

            fn expecting(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
                formatter.write_str("a JSON object")
            }

            fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<Self::Value, A::Error> {
                let mut entries = Vec::with_capacity(map.size_hint().unwrap_or(4));
                while let Some((key, value)) = map.next_entry::<Cow<'de, str>, &'de RawValue>()? {
                    entries.push((key, value));
                }
                Ok(RawObjectEntries(entries))
            }
        }
        deserializer.deserialize_map(EntriesVisitor)
    }
}

#[derive(Deserialize)]
struct ToolNameHead<'a> {
    name: Option<Cow<'a, str>>,
}

fn rebuild_tools_list_bytes(
    outer_entries: &[(Cow<'_, str>, &RawValue)],
    result_entries: &[(Cow<'_, str>, &RawValue)],
    kept_tools: &[&RawValue],
    capacity_hint: usize,
) -> Result<Vec<u8>, ()> {
    let mut out = Vec::with_capacity(capacity_hint);
    out.push(b'{');
    for (index, (key, value)) in outer_entries.iter().enumerate() {
        if index > 0 {
            out.push(b',');
        }
        serde_json::to_writer(&mut out, key.as_ref()).map_err(|_| ())?;
        out.push(b':');
        if key == "result" {
            write_result_with_filtered_tools(&mut out, result_entries, kept_tools)?;
        } else {
            out.extend_from_slice(value.get().as_bytes());
        }
    }
    out.push(b'}');
    Ok(out)
}

fn write_result_with_filtered_tools(
    out: &mut Vec<u8>,
    result_entries: &[(Cow<'_, str>, &RawValue)],
    kept_tools: &[&RawValue],
) -> Result<(), ()> {
    out.push(b'{');
    for (index, (key, value)) in result_entries.iter().enumerate() {
        if index > 0 {
            out.push(b',');
        }
        serde_json::to_writer(&mut *out, key.as_ref()).map_err(|_| ())?;
        out.push(b':');
        if key == "tools" {
            out.push(b'[');
            for (tool_index, tool) in kept_tools.iter().enumerate() {
                if tool_index > 0 {
                    out.push(b',');
                }
                out.extend_from_slice(tool.get().as_bytes());
            }
            out.push(b']');
        } else {
            out.extend_from_slice(value.get().as_bytes());
        }
    }
    out.push(b'}');
    Ok(())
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
        let policy_set = McpToolPolicySet(Some(vec![
            McpToolPolicy {
                includes: vec!["github:*".to_owned()],
                excludes: vec!["github:delete_*".to_owned()],
            },
            McpToolPolicy {
                includes: vec!["linear:list_*".to_owned()],
                excludes: vec![],
            },
        ]));

        assert!(policy_set.allows_call("github", Some("list_issues")));
        assert!(!policy_set.allows_call("github", Some("delete_repo")));
        assert!(policy_set.allows_call("linear", Some("list_issues")));
        assert!(!policy_set.allows_call("linear", Some("create_issue")));
        assert!(!policy_set.allows_call("notion", Some("search")));
    }
}
