use crate::crypto::{hmac_sha256, lowercase_hex, sha256, sha256_parts};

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
}
