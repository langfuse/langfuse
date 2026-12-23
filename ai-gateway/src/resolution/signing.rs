use std::fmt::Write;

use aws_lc_rs::{constant_time::verify_slices_are_equal, hmac};

use crate::crypto::{digest_bytes, hmac_sha256, lowercase_hex, sha256, sha256_parts};

pub(crate) fn authorization(service_key: &str, credential: &str, timestamp: u64) -> String {
    let key_hash = lowercase_hex(sha256(credential.as_bytes()).as_ref());
    let payload = format!("gateway-web-v1\n{timestamp}\n{key_hash}");
    let signature = lowercase_hex(hmac_sha256(service_key.as_bytes(), payload.as_bytes()).as_ref());
    format!("HMAC timestamp={timestamp},signature={signature}")
}

/// Non-reversible 64-bit deployment token carried in `langfuse-gateway-hop`.
/// Both Web and `ai-gateway` derive this from the shared service key so self-loops
/// reject on hop 1 while chains across distinct deployments remain allowed.
pub(crate) fn hop_token(service_key: &str) -> String {
    let digest = sha256_parts(&[b"langfuse-gateway-hop-v1\n", service_key.as_bytes()]);
    let bytes = digest.as_ref();
    lowercase_hex(bytes.get(..8).unwrap_or(bytes))
}

const MCP_SESSION_PREFIX: &str = "lf1.";
const MCP_SESSION_MAC_BYTES: usize = 16;

pub(crate) struct McpSessionScope<'a> {
    pub(crate) organization_id: &'a str,
    pub(crate) server_id: &'a str,
    pub(crate) principal: &'a str,
}

/// Domain-separated 256-bit key derived from the shared service key for
/// binding opaque `2025-11-25` upstream `Mcp-Session-Id` values to their caller.
pub(crate) fn mcp_session_key(service_key: &str) -> [u8; 32] {
    digest_bytes(&sha256_parts(&[
        b"langfuse-mcp-session-v1\n",
        service_key.as_bytes(),
    ]))
}

pub(crate) fn wrap_mcp_session_id(
    key: &[u8; 32],
    scope: &McpSessionScope<'_>,
    upstream_sid: &str,
) -> String {
    let mac = mcp_session_mac(key, scope, upstream_sid);
    let bytes = mac.as_ref();
    let hex_tag = lowercase_hex(bytes.get(..MCP_SESSION_MAC_BYTES).unwrap_or(bytes));
    format!("{MCP_SESSION_PREFIX}{hex_tag}.{upstream_sid}")
}

pub(crate) fn unwrap_mcp_session_id<'a>(
    key: &[u8; 32],
    scope: &McpSessionScope<'_>,
    client_sid: &'a str,
) -> Option<&'a str> {
    let (hex_tag, upstream_sid) = client_sid
        .strip_prefix(MCP_SESSION_PREFIX)?
        .split_once('.')?;
    if upstream_sid.is_empty() {
        return None;
    }
    let tag = decode_hex_16(hex_tag)?;
    let mac = mcp_session_mac(key, scope, upstream_sid);
    verify_slices_are_equal(mac.as_ref().get(..MCP_SESSION_MAC_BYTES)?, &tag).ok()?;
    Some(upstream_sid)
}

fn mcp_session_mac(key: &[u8; 32], scope: &McpSessionScope<'_>, upstream_sid: &str) -> hmac::Tag {
    let mut payload = String::with_capacity(128 + upstream_sid.len());
    for field in [
        scope.organization_id,
        scope.server_id,
        scope.principal,
        upstream_sid,
    ] {
        let _ = writeln!(payload, "{}:{field}", field.len());
    }
    hmac_sha256(key, payload.as_bytes())
}

fn decode_hex_16(hex: &str) -> Option<[u8; MCP_SESSION_MAC_BYTES]> {
    let bytes = hex.as_bytes();
    if bytes.len() != MCP_SESSION_MAC_BYTES * 2 {
        return None;
    }
    let nibble = |byte: u8| match byte {
        b'0'..=b'9' => Some(byte - b'0'),
        b'a'..=b'f' => Some(byte - b'a' + 10),
        _ => None,
    };
    let (pairs, _) = bytes.as_chunks::<2>();
    let mut out = [0u8; MCP_SESSION_MAC_BYTES];
    for (dst, &[hi, lo]) in out.iter_mut().zip(pairs.iter()) {
        *dst = (nibble(hi)? << 4) | nibble(lo)?;
    }
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn matches_web_v1_fixture() {
        assert_eq!(
            authorization(
                "gateway-web-test-secret-not-for-production",
                "gw_test_alice",
                1_800_000_000
            ),
            "HMAC timestamp=1800000000,signature=e104b6baa50d9b766b036e27876683aa1f4bff7f31bb6af66dce6b636a53b2bd"
        );
    }

    #[test]
    fn mcp_session_id_hmac_binds_scope_and_rejects_tampering() {
        let key = mcp_session_key("gateway-web-test-secret-not-for-production");
        let scope_a = McpSessionScope {
            organization_id: "org-1",
            server_id: "srv-1",
            principal: "user:alice",
        };
        let scope_b = McpSessionScope {
            organization_id: "org-1",
            server_id: "srv-1",
            principal: "user:bob",
        };
        let wrapped = wrap_mcp_session_id(&key, &scope_a, "up-sess.123");
        assert!(wrapped.starts_with("lf1."));
        assert_eq!(
            unwrap_mcp_session_id(&key, &scope_a, &wrapped),
            Some("up-sess.123")
        );
        for bad_scope in [
            scope_b,
            McpSessionScope {
                organization_id: "org-2",
                ..scope_a
            },
            McpSessionScope {
                server_id: "srv-2",
                ..scope_a
            },
            McpSessionScope {
                principal: "key:alice",
                ..scope_a
            },
        ] {
            assert_eq!(unwrap_mcp_session_id(&key, &bad_scope, &wrapped), None);
        }
        let empty_sid = format!(
            "{}.",
            wrapped.split('.').take(2).collect::<Vec<_>>().join(".")
        );
        for bad_sid in [
            "up-sess.123".to_owned(),
            wrapped.to_uppercase(),
            empty_sid,
            format!("{wrapped}x"),
        ] {
            assert_eq!(unwrap_mcp_session_id(&key, &scope_a, &bad_sid), None);
        }
    }
}
