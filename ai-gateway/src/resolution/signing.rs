use hmac::{Hmac, KeyInit, Mac};
use reqwest::{Method, header::HeaderValue};
use sha2::{Digest, Sha256};
use std::fmt::Write;

const EMPTY_SHA256_HEX: [u8; 64] =
    *b"e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

pub(crate) struct RequestSignatureInput<'a> {
    pub(crate) method: &'a Method,
    /// App-relative Langfuse route path (without deployment base-path prefix).
    pub(crate) path: &'a str,
    pub(crate) query: Option<&'a str>,
    pub(crate) credential: &'a str,
    pub(crate) body: &'a [u8],
    pub(crate) timestamp: u64,
}

/// Builds a sensitive `langfuse-gateway-authorization` header (`gateway-web-v2`)
/// binding timestamp, method, app-relative path/query, credential digest, and body
/// digest directly via stack buffers (zero intermediate heap allocations).
pub(crate) fn authorization_header(
    service_key: &str,
    input: &RequestSignatureInput<'_>,
) -> HeaderValue {
    let mut ts_buf = [0u8; 20];
    let ts = format_u64_stack(input.timestamp, &mut ts_buf);

    #[expect(clippy::expect_used, reason = "HMAC accepts keys of any length")]
    let mut mac = Hmac::<Sha256>::new_from_slice(service_key.as_bytes()).expect("valid HMAC key");
    mac.update(b"gateway-web-v2\n");
    mac.update(ts);
    mac.update(b"\n");
    mac.update(input.method.as_str().as_bytes());
    mac.update(b"\n");
    let path = input.path.trim_end_matches('/');
    mac.update(if path.is_empty() {
        b"/"
    } else {
        path.as_bytes()
    });
    if let Some(query) = input.query
        && !query.is_empty()
    {
        mac.update(b"?");
        mac.update(query.as_bytes());
    }
    mac.update(b"\n");
    mac.update(&sha256_hex_stack(input.credential.as_bytes()));
    mac.update(b"\n");
    let body_hash = if input.body.is_empty() {
        EMPTY_SHA256_HEX
    } else {
        sha256_hex_stack(input.body)
    };
    mac.update(&body_hash);

    let sig = encode_hex_32(&mac.finalize().into_bytes().into());
    // Max length: 19 ("HMAC v=2,timestamp=") + 20 + 11 (",signature=") + 64 = 114 <= 128.
    let mut header_buf = [0u8; 128];
    let mut len = 0usize;
    for chunk in [b"HMAC v=2,timestamp=".as_slice(), ts, b",signature=", &sig] {
        if let Some(dst) = header_buf.get_mut(len..len + chunk.len()) {
            dst.copy_from_slice(chunk);
            len += chunk.len();
        }
    }
    #[expect(clippy::expect_used, reason = "ASCII header bytes are always valid")]
    let mut value =
        HeaderValue::from_bytes(header_buf.get(..len).unwrap_or_default()).expect("valid header");
    value.set_sensitive(true);
    value
}

fn sha256_hex_stack(bytes: &[u8]) -> [u8; 64] {
    encode_hex_32(&Sha256::digest(bytes).into())
}

fn encode_hex_32(digest: &[u8; 32]) -> [u8; 64] {
    const fn nibble(n: u8) -> u8 {
        if n < 10 { b'0' + n } else { b'a' + (n - 10) }
    }
    let mut out = [0u8; 64];
    for (&byte, pair) in digest.iter().zip(out.as_chunks_mut::<2>().0.iter_mut()) {
        *pair = [nibble(byte >> 4), nibble(byte & 0x0f)];
    }
    out
}

fn format_u64_stack(mut value: u64, buf: &mut [u8; 20]) -> &[u8] {
    let mut len = 0usize;
    for slot in buf.iter_mut().rev() {
        *slot = b'0' + u8::try_from(value % 10).unwrap_or(0);
        value /= 10;
        len += 1;
        if value == 0 {
            break;
        }
    }
    buf.get(buf.len().saturating_sub(len)..).unwrap_or(b"0")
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
    fn matches_web_v2_fixture() {
        let secret = "gateway-web-test-secret-not-for-production";
        assert_eq!(
            authorization_header(
                secret,
                &RequestSignatureInput {
                    method: &Method::POST,
                    path: "/api/internal/ai-gateway/v1/resolve",
                    query: None,
                    credential: "gw_test_alice",
                    body: br#"{"apiFormat":"openai.responses","model":"primary:gpt-4.1","requestBytes":0}"#,
                    timestamp: 1_800_000_000,
                },
            ),
            "HMAC v=2,timestamp=1800000000,signature=50e825d69f7ab5689f7f34094ab3a111a6bf673a586034e0631450a58713eaa3"
        );
        assert_eq!(
            authorization_header(
                secret,
                &RequestSignatureInput {
                    method: &Method::GET,
                    path: "/api/internal/ai-gateway/v1/models",
                    query: Some("api_format=openai.responses"),
                    credential: "gw_test_alice",
                    body: b"",
                    timestamp: 1_800_000_000,
                },
            ),
            "HMAC v=2,timestamp=1800000000,signature=3eb7a6dfa33e9b98583206d4c81029ed9f1bd2e93f6a416537b9a9ffd57f829f"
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
