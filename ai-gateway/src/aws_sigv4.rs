//! AWS Signature Version 4 credentials and HTTP POST request signing for Amazon Bedrock.
use std::{fmt, time::SystemTime};

use aws_credential_types::Credentials;
use aws_sigv4::{
    http_request::{SignableBody, SignableRequest, SigningSettings, sign},
    sign::v4,
};
use axum::http::{HeaderMap, HeaderName, HeaderValue, header};
use reqwest::Url;
use secrecy::{ExposeSecret, SecretString};
use serde::Deserialize;
use sha2::{Digest, Sha256};

use crate::resolution::{bedrock::is_aws_region, string_enum, valid_token};

#[derive(Clone, Copy, Deserialize)]
enum AwsSigV4Type {
    #[serde(rename = "aws-sigv4")]
    AwsSigV4,
}

/// AWS service name for `SigV4` signing. Restricted to Bedrock so resolved credentials
/// can never be signed for another AWS service.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
pub(crate) enum AwsSigV4Service {
    #[serde(rename = "bedrock")]
    Bedrock,
}

impl AwsSigV4Service {
    pub(crate) fn as_str(self) -> &'static str {
        match self {
            Self::Bedrock => "bedrock",
        }
    }
}

/// Resolved AWS `SigV4` credentials for a Bedrock connection or guardrail.
#[derive(Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct AwsSigV4Auth {
    #[serde(rename = "type", deserialize_with = "string_enum")]
    _auth_type: AwsSigV4Type,
    access_key_id: SecretString,
    secret_access_key: SecretString,
    #[serde(default)]
    session_token: Option<SecretString>,
    region: String,
    #[serde(deserialize_with = "string_enum")]
    service: AwsSigV4Service,
}

impl fmt::Debug for AwsSigV4Auth {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter
            .debug_struct("AwsSigV4Auth")
            .field("region", &self.region)
            .field("service", &self.service)
            .finish_non_exhaustive()
    }
}

impl AwsSigV4Auth {
    #[cfg(test)]
    pub(crate) fn for_test(
        access_key_id: &str,
        secret_access_key: &str,
        session_token: Option<&str>,
        region: &str,
    ) -> Self {
        Self {
            _auth_type: AwsSigV4Type::AwsSigV4,
            access_key_id: SecretString::from(access_key_id),
            secret_access_key: SecretString::from(secret_access_key),
            session_token: session_token.map(SecretString::from),
            region: region.to_owned(),
            service: AwsSigV4Service::Bedrock,
        }
    }

    pub(crate) fn region(&self) -> &str {
        &self.region
    }

    pub(crate) fn is_valid(&self) -> bool {
        valid_token(self.access_key_id.expose_secret())
            && valid_token(self.secret_access_key.expose_secret())
            && self
                .session_token
                .as_ref()
                .is_none_or(|token| valid_token(token.expose_secret()))
            && is_aws_region(&self.region)
    }

    pub(crate) fn credentials(&self) -> AwsSigV4Credentials<'_> {
        AwsSigV4Credentials {
            access_key_id: self.access_key_id.expose_secret(),
            secret_access_key: self.secret_access_key.expose_secret(),
            session_token: self.session_token.as_ref().map(ExposeSecret::expose_secret),
            region: &self.region,
            service: self.service,
        }
    }
}

/// Borrowed view of resolved AWS `SigV4` credentials for request signing.
/// Deliberately implements neither `Debug` nor `Display`.
#[derive(Clone, Copy)]
pub struct AwsSigV4Credentials<'a> {
    access_key_id: &'a str,
    secret_access_key: &'a str,
    session_token: Option<&'a str>,
    region: &'a str,
    service: AwsSigV4Service,
}

impl<'a> AwsSigV4Credentials<'a> {
    pub(crate) fn region(self) -> &'a str {
        self.region
    }

    pub(crate) fn is_valid(self) -> bool {
        valid_token(self.access_key_id)
            && valid_token(self.secret_access_key)
            && self.session_token.is_none_or(valid_token)
            && is_aws_region(self.region)
    }
}

/// Sanitized `SigV4` signing failure; never retains credential material.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct SigV4Error;

/// Signs an outbound HTTP `POST` request with AWS `SigV4` and writes the resulting
/// `authorization`, `x-amz-date`, and optional `x-amz-security-token` headers
/// into `headers`.
pub(crate) fn sign_post(
    url: &Url,
    headers: &mut HeaderMap,
    body: &[u8],
    credentials: AwsSigV4Credentials<'_>,
) -> Result<(), SigV4Error> {
    sign_post_at(
        url,
        headers,
        SignableBody::Bytes(body),
        credentials,
        SystemTime::now(),
    )
}

/// Signs an outbound HTTP `POST` request whose body is streamed from multiple
/// byte slices, hashing the slices in-place without concatenating them.
pub(crate) fn sign_post_parts(
    url: &Url,
    headers: &mut HeaderMap,
    parts: &[impl AsRef<[u8]>],
    credentials: AwsSigV4Credentials<'_>,
) -> Result<(), SigV4Error> {
    let payload_hash = sha256_hex_parts(parts);
    sign_post_at(
        url,
        headers,
        SignableBody::Precomputed(payload_hash),
        credentials,
        SystemTime::now(),
    )
}

fn sha256_hex_parts(parts: &[impl AsRef<[u8]>]) -> String {
    let mut hasher = Sha256::new();
    for part in parts {
        hasher.update(part.as_ref());
    }
    let digest = hasher.finalize();
    let mut hex = String::with_capacity(digest.len() * 2);
    for byte in digest {
        use std::fmt::Write;
        let _ = write!(&mut hex, "{byte:02x}");
    }
    hex
}

fn sign_post_at(
    url: &Url,
    headers: &mut HeaderMap,
    body: SignableBody<'_>,
    credentials: AwsSigV4Credentials<'_>,
    time: SystemTime,
) -> Result<(), SigV4Error> {
    if url.host_str().is_none() || !credentials.is_valid() {
        return Err(SigV4Error);
    }

    // Drop any stale auth/SigV4 headers before computing the canonical request.
    headers.remove(header::AUTHORIZATION);
    headers.remove("x-api-key");
    headers.remove("x-amz-date");
    headers.remove("x-amz-security-token");
    headers.remove("x-amz-content-sha256");

    let header_pairs: Vec<(&str, &str)> = headers
        .iter()
        .map(|(name, value)| value.to_str().map(|value| (name.as_str(), value)))
        .collect::<Result<_, _>>()
        .map_err(|_| SigV4Error)?;

    let identity = Credentials::new(
        credentials.access_key_id,
        credentials.secret_access_key,
        credentials.session_token.map(str::to_owned),
        None,
        "langfuse-ai-gateway",
    )
    .into();
    let params = v4::SigningParams::builder()
        .identity(&identity)
        .region(credentials.region)
        .name(credentials.service.as_str())
        .time(time)
        .settings(SigningSettings::default())
        .build()
        .map_err(|_| SigV4Error)?
        .into();

    let signable = SignableRequest::new("POST", url.as_str(), header_pairs.into_iter(), body)
        .map_err(|_| SigV4Error)?;

    let (instructions, _signature) = sign(signable, &params)
        .map_err(|_| SigV4Error)?
        .into_parts();
    let (signed_headers, _params) = instructions.into_parts();

    for signed in signed_headers {
        let name = HeaderName::from_bytes(signed.name().as_bytes()).map_err(|_| SigV4Error)?;
        let mut value = HeaderValue::from_str(signed.value()).map_err(|_| SigV4Error)?;
        if signed.sensitive()
            || name == header::AUTHORIZATION
            || name.as_str() == "x-amz-security-token"
        {
            value.set_sensitive(true);
        }
        headers.insert(name, value);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use std::time::{Duration, UNIX_EPOCH};

    use super::*;

    fn fixed_time() -> SystemTime {
        // 2026-11-30T12:00:00Z
        UNIX_EPOCH + Duration::from_hours(498_900)
    }

    #[test]
    fn signs_bedrock_post_with_session_token_and_marks_secrets_sensitive() {
        let auth = AwsSigV4Auth::for_test(
            "ASIAIOSFODNN7EXAMPLE",
            "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
            Some("AQoDYXdzEJr///example-session-token"),
            "us-east-1",
        );
        let url = Url::parse("https://bedrock-runtime.us-east-1.amazonaws.com/openai/v1/responses")
            .unwrap();
        let mut headers = HeaderMap::new();
        headers.insert(
            header::CONTENT_TYPE,
            HeaderValue::from_static("application/json"),
        );
        headers.insert(
            header::ACCEPT_ENCODING,
            HeaderValue::from_static("identity"),
        );
        let body = br#"{"model":"global.openai.gpt-5.4","input":"hello"}"#;

        sign_post_at(
            &url,
            &mut headers,
            SignableBody::Bytes(body),
            auth.credentials(),
            fixed_time(),
        )
        .unwrap();

        let mut parted_headers = HeaderMap::new();
        parted_headers.insert(
            header::CONTENT_TYPE,
            HeaderValue::from_static("application/json"),
        );
        parted_headers.insert(
            header::ACCEPT_ENCODING,
            HeaderValue::from_static("identity"),
        );
        sign_post_at(
            &url,
            &mut parted_headers,
            SignableBody::Precomputed(sha256_hex_parts(&[
                &br#"{"model":"#[..],
                br#""global.openai.gpt-5.4""#,
                br#","input":"hello"}"#,
            ])),
            auth.credentials(),
            fixed_time(),
        )
        .unwrap();
        assert_eq!(
            headers.get(header::AUTHORIZATION).unwrap().as_bytes(),
            parted_headers
                .get(header::AUTHORIZATION)
                .unwrap()
                .as_bytes(),
        );

        let authorization = headers.get(header::AUTHORIZATION).unwrap();
        assert!(authorization.is_sensitive());
        let authorization = authorization.to_str().unwrap();
        assert!(
            authorization.starts_with(
                "AWS4-HMAC-SHA256 Credential=ASIAIOSFODNN7EXAMPLE/20261130/us-east-1/bedrock/aws4_request, SignedHeaders=accept-encoding;content-type;host;x-amz-date;x-amz-security-token, Signature="
            ),
            "unexpected authorization header: {authorization}"
        );
        assert_eq!(headers.get("x-amz-date").unwrap(), "20261130T120000Z");
        let session_token = headers.get("x-amz-security-token").unwrap();
        assert!(session_token.is_sensitive());
        assert_eq!(session_token, "AQoDYXdzEJr///example-session-token");
        // Changing the body changes the signature.
        let mut modified = HeaderMap::new();
        modified.insert(
            header::CONTENT_TYPE,
            HeaderValue::from_static("application/json"),
        );
        modified.insert(
            header::ACCEPT_ENCODING,
            HeaderValue::from_static("identity"),
        );
        sign_post_at(
            &url,
            &mut modified,
            SignableBody::Bytes(br#"{"model":"global.openai.gpt-5.4","input":"goodbye"}"#),
            auth.credentials(),
            fixed_time(),
        )
        .unwrap();
        assert_ne!(
            headers.get(header::AUTHORIZATION).unwrap().as_bytes(),
            modified.get(header::AUTHORIZATION).unwrap().as_bytes()
        );
    }

    #[test]
    fn signs_without_session_token_and_with_encoded_arn_path() {
        let auth = AwsSigV4Auth::for_test(
            "AKIAIOSFODNN7EXAMPLE",
            "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
            None,
            "eu-central-1",
        );
        let url = Url::parse(
            "https://bedrock-runtime.eu-central-1.amazonaws.com/guardrail/arn%3Aaws%3Abedrock%3Aeu-central-1%3A123456789012%3Aguardrail%2Fabc123def/version/1/apply",
        )
        .unwrap();
        let mut headers = HeaderMap::new();
        headers.insert(
            header::CONTENT_TYPE,
            HeaderValue::from_static("application/json"),
        );
        let body = br#"{"source":"INPUT","content":[{"text":{"text":"hello"}}]}"#;

        sign_post_at(
            &url,
            &mut headers,
            SignableBody::Bytes(body),
            auth.credentials(),
            fixed_time(),
        )
        .unwrap();

        let authorization = headers
            .get(header::AUTHORIZATION)
            .unwrap()
            .to_str()
            .unwrap();
        assert!(
            authorization.starts_with(
                "AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20261130/eu-central-1/bedrock/aws4_request, SignedHeaders=content-type;host;x-amz-date, Signature="
            ),
            "unexpected authorization header: {authorization}"
        );
        assert!(!headers.contains_key("x-amz-security-token"));
    }

    #[test]
    fn debug_redacts_all_secret_fields() {
        let auth = AwsSigV4Auth::for_test(
            "ASIA-SECRET-ACCESS-KEY-ID",
            "SUPER-SECRET-ACCESS-KEY",
            Some("SUPER-SECRET-SESSION-TOKEN"),
            "us-east-1",
        );
        let debug = format!("{auth:?}");
        for secret in [
            "ASIA-SECRET-ACCESS-KEY-ID",
            "SUPER-SECRET-ACCESS-KEY",
            "SUPER-SECRET-SESSION-TOKEN",
        ] {
            assert!(!debug.contains(secret), "debug leaked {secret}: {debug}");
        }
        assert!(debug.contains("us-east-1"));
    }
}
