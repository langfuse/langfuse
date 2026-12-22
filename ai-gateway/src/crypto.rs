//! Process cryptographic primitives and FIPS 140-3 startup enforcement backed by AWS-LC.
use std::fmt::Write;

use aws_lc_rs::{digest, hmac, rand};
use opentelemetry::trace::{SpanId, TraceId};
use opentelemetry_sdk::trace::IdGenerator;
use rustls::crypto::{CryptoProvider, aws_lc_rs as rustls_aws_lc_rs};

/// Whether FIPS 140-3 mode is enforced at startup (`LANGFUSE_REQUIRE_FIPS`).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum FipsMode {
    #[default]
    Standard,
    Required,
}

/// Startup failure when `LANGFUSE_REQUIRE_FIPS=true` cannot be satisfied.
#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum CryptoInitError {
    #[error("LANGFUSE_REQUIRE_FIPS=true but AWS-LC FIPS mode is not active")]
    AwsLcNotFips,
    #[error("LANGFUSE_REQUIRE_FIPS=true but the rustls crypto provider is not in FIPS mode")]
    RustlsNotFips,
}

/// Identity of the linked AWS-LC cryptographic module for startup audit logging.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct FipsModuleInfo {
    pub name: &'static str,
    pub version: &'static str,
    pub fips_version: Option<u32>,
}

/// Returns the name and version metadata of the linked AWS-LC module.
pub fn fips_module_info() -> FipsModuleInfo {
    FipsModuleInfo {
        name: if aws_lc_rs::try_fips_mode().is_ok() {
            "AWS-LC-FIPS"
        } else {
            "AWS-LC"
        },
        version: aws_lc_rs::awslc_version(),
        fips_version: aws_lc_rs::fips_version(),
    }
}

/// Installs the process-default rustls [`CryptoProvider`] backed by `aws-lc-rs`.
///
/// Under [`FipsMode::Required`], verifies both AWS-LC FIPS mode and a FIPS-approved
/// rustls provider and installs only FIPS-approved cipher suites and NIST P-256/P-384
/// key-exchange groups (with TLS 1.2 Extended Master Secret required), failing closed
/// otherwise. Under [`FipsMode::Standard`], installs `ALL_CIPHER_SUITES` and
/// `DEFAULT_KX_GROUPS`, and TLS clients do not require Extended Master Secret.
///
/// # Errors
/// Returns [`CryptoInitError`] if [`FipsMode::Required`] is requested and either
/// AWS-LC or the installed rustls provider is not operating in FIPS mode.
pub fn init(mode: FipsMode) -> Result<(), CryptoInitError> {
    match mode {
        FipsMode::Required => {
            aws_lc_rs::try_fips_mode().map_err(|_| CryptoInitError::AwsLcNotFips)?;
            let provider = fips_provider();
            if !provider.fips() {
                return Err(CryptoInitError::RustlsNotFips);
            }
            if provider.install_default().is_err()
                && !CryptoProvider::get_default().is_some_and(|installed| installed.fips())
            {
                return Err(CryptoInitError::RustlsNotFips);
            }
        }
        FipsMode::Standard => {
            let _ = default_non_fips_provider().install_default();
        }
    }
    Ok(())
}

fn fips_provider() -> CryptoProvider {
    #[cfg(feature = "fips")]
    {
        let mut provider = rustls::crypto::default_fips_provider();
        // Pin key exchange to NIST P-256 and P-384 so FIPS mode never negotiates
        // X25519MLKEM768 (rustls concatenates X25519 + ML-KEM in Rust outside AWS-LC,
        // and CMVP #5596 does not cover X25519).
        provider.kx_groups = vec![
            rustls_aws_lc_rs::kx_group::SECP256R1,
            rustls_aws_lc_rs::kx_group::SECP384R1,
        ];
        provider
    }
    #[cfg(not(feature = "fips"))]
    {
        rustls_aws_lc_rs::default_provider()
    }
}

fn default_non_fips_provider() -> CryptoProvider {
    let mut provider = rustls_aws_lc_rs::default_provider();
    provider.cipher_suites = rustls_aws_lc_rs::ALL_CIPHER_SUITES.to_vec();
    provider.kx_groups = rustls_aws_lc_rs::DEFAULT_KX_GROUPS.to_vec();
    provider
}

pub(crate) fn sha256(data: &[u8]) -> digest::Digest {
    digest::digest(&digest::SHA256, data)
}

pub(crate) fn sha256_parts(parts: &[impl AsRef<[u8]>]) -> digest::Digest {
    let mut context = digest::Context::new(&digest::SHA256);
    for part in parts {
        context.update(part.as_ref());
    }
    context.finish()
}

pub(crate) fn digest_bytes(digest: &digest::Digest) -> [u8; digest::SHA256_OUTPUT_LEN] {
    let mut bytes = [0u8; digest::SHA256_OUTPUT_LEN];
    bytes.copy_from_slice(digest.as_ref());
    bytes
}

pub(crate) fn hmac_sha256(key: &[u8], data: &[u8]) -> hmac::Tag {
    let key = hmac::Key::new(hmac::HMAC_SHA256, key);
    hmac::sign(&key, data)
}

pub(crate) fn lowercase_hex(bytes: &[u8]) -> String {
    let mut encoded = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        let _ = write!(encoded, "{byte:02x}");
    }
    encoded
}

/// OpenTelemetry ID generator backed by AWS-LC's CSPRNG (`RAND_bytes`).
#[derive(Clone, Copy, Debug, Default)]
pub(crate) struct AwsLcIdGenerator;

fn fill_non_zero<const N: usize>() -> [u8; N] {
    let mut bytes = [0u8; N];
    // Retry on the negligible 2^(-8*N) chance of an all-zero ID; break if
    // RAND_bytes fails so callers never spin indefinitely.
    for _ in 0..8 {
        if rand::fill(&mut bytes).is_err() {
            break;
        }
        if bytes.iter().any(|&byte| byte != 0) {
            return bytes;
        }
    }
    if let Some(last) = bytes.last_mut() {
        *last = 1;
    }
    bytes
}

impl IdGenerator for AwsLcIdGenerator {
    fn new_trace_id(&self) -> TraceId {
        TraceId::from_bytes(fill_non_zero::<16>())
    }

    fn new_span_id(&self) -> SpanId {
        SpanId::from_bytes(fill_non_zero::<8>())
    }
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use super::*;

    fn client_config_for(provider: CryptoProvider) -> rustls::ClientConfig {
        rustls::ClientConfig::builder_with_provider(Arc::new(provider))
            .with_safe_default_protocol_versions()
            .unwrap()
            .with_root_certificates(rustls::RootCertStore::empty())
            .with_no_client_auth()
    }

    #[test]
    fn non_fips_provider_preserves_all_suites_and_standard_ems_default() {
        let standard = default_non_fips_provider();
        assert!(!standard.fips());
        assert_eq!(
            standard.cipher_suites.len(),
            rustls_aws_lc_rs::ALL_CIPHER_SUITES.len()
        );
        assert_eq!(
            standard.kx_groups.len(),
            rustls_aws_lc_rs::DEFAULT_KX_GROUPS.len()
        );
        let config = client_config_for(standard);
        assert!(!config.fips());
        assert!(!config.require_ems);
    }

    #[cfg(feature = "fips")]
    #[test]
    fn fips_provider_is_active_and_requires_ems() {
        assert!(aws_lc_rs::try_fips_mode().is_ok());

        let fips = fips_provider();
        assert!(fips.fips());
        assert!(
            fips.cipher_suites
                .iter()
                .all(rustls::SupportedCipherSuite::fips)
        );
        assert_eq!(
            fips.kx_groups
                .iter()
                .map(|group| group.name())
                .collect::<Vec<_>>(),
            vec![rustls::NamedGroup::secp256r1, rustls::NamedGroup::secp384r1]
        );

        let config = client_config_for(fips);
        assert!(config.fips());
        assert!(config.require_ems);

        let module = fips_module_info();
        assert_eq!(module.name, "AWS-LC-FIPS");
        assert!(!module.version.is_empty());
        assert!(module.fips_version.is_some());
    }

    #[test]
    fn id_generator_produces_distinct_valid_ids() {
        let generator = AwsLcIdGenerator;
        let first_trace = generator.new_trace_id();
        let second_trace = generator.new_trace_id();
        assert_ne!(first_trace, TraceId::INVALID);
        assert_ne!(second_trace, TraceId::INVALID);
        assert_ne!(first_trace, second_trace);

        let first_span = generator.new_span_id();
        let second_span = generator.new_span_id();
        assert_ne!(first_span, SpanId::INVALID);
        assert_ne!(second_span, SpanId::INVALID);
        assert_ne!(first_span, second_span);
    }
}
