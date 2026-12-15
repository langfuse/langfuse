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
    #[expect(clippy::expect_used, reason = "HMAC accepts keys of any length")]
    let mut mac = Hmac::<Sha256>::new_from_slice(service_key.as_bytes()).expect("valid HMAC key");
    mac.update(b"langfuse-gateway-hop-v1");
    let digest = mac.finalize().into_bytes();
    lowercase_hex(digest.get(..8).unwrap_or(&digest))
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
}
