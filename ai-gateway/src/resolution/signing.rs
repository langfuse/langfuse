use hmac::{Hmac, KeyInit, Mac};
use sha2::{Digest, Sha256};
use std::fmt::Write;

pub(crate) fn authorization(service_key: &str, credential: &str, timestamp: u64) -> String {
    let key_hash = lowercase_hex(&Sha256::digest(credential.as_bytes()));
    let payload = format!("gateway-web-v1\n{timestamp}\n{key_hash}");
    #[expect(clippy::expect_used, reason = "HMAC accepts keys of any length")]
    let mut mac = Hmac::<Sha256>::new_from_slice(service_key.as_bytes()).expect("valid HMAC key");
    mac.update(payload.as_bytes());
    let signature = lowercase_hex(&mac.finalize().into_bytes());
    format!("HMAC timestamp={timestamp},signature={signature}")
}

/// Non-reversible 64-bit deployment token carried in `langfuse-gateway-hop`.
/// Both Web and `ai-gateway` derive this from the shared service key so self-loops
/// reject on hop 1 while chains across distinct deployments remain allowed.
pub(crate) fn hop_token(service_key: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(b"langfuse-gateway-hop-v1\n");
    hasher.update(service_key.as_bytes());
    let digest = hasher.finalize();
    lowercase_hex(digest.get(..8).unwrap_or(&digest))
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
    let mut hasher = Sha256::new();
    hasher.update(b"langfuse-mcp-session-v1\n");
    hasher.update(service_key.as_bytes());
    hasher.finalize().into()
}

pub(crate) fn wrap_mcp_session_id(
    key: &[u8; 32],
    scope: &McpSessionScope<'_>,
    upstream_sid: &str,
) -> String {
    let digest = build_mcp_session_mac(key, scope, upstream_sid)
        .finalize()
        .into_bytes();
    let hex_tag = lowercase_hex(digest.get(..MCP_SESSION_MAC_BYTES).unwrap_or(&digest));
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
    build_mcp_session_mac(key, scope, upstream_sid)
        .verify_truncated_left(&tag)
        .ok()?;
    Some(upstream_sid)
}

fn build_mcp_session_mac(
    key: &[u8; 32],
    scope: &McpSessionScope<'_>,
    upstream_sid: &str,
) -> Hmac<Sha256> {
    #[expect(clippy::expect_used, reason = "HMAC accepts keys of any length")]
    let mut mac = Hmac::<Sha256>::new_from_slice(key).expect("valid HMAC key");
    for field in [
        scope.organization_id,
        scope.server_id,
        scope.principal,
        upstream_sid,
    ] {
        mac.update(field.len().to_string().as_bytes());
        mac.update(b":");
        mac.update(field.as_bytes());
        mac.update(b"\n");
    }
    mac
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

fn lowercase_hex(bytes: &[u8]) -> String {
    let mut encoded = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        #[expect(clippy::expect_used, reason = "writing to a String cannot fail")]
        write!(encoded, "{byte:02x}").expect("writing to String cannot fail");
    }
    encoded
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
