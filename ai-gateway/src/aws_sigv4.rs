//! AWS Signature Version 4 credentials and HTTP POST request signing for Amazon Bedrock.
use std::{
    borrow::Cow,
    collections::BTreeMap,
    fmt::{self, Write as _},
    time::SystemTime,
};

use axum::http::{HeaderMap, HeaderName, HeaderValue, header};
use chrono::{DateTime, Utc};
use reqwest::Url;
use secrecy::{ExposeSecret, SecretString};
use serde::Deserialize;

use crate::{
    crypto::{hmac_sha256, lowercase_hex, sha256, sha256_parts},
    resolution::{bedrock::is_aws_region, string_enum, valid_token},
};

const EXCLUDED_HEADERS: [&str; 4] = [
    "authorization",
    "user-agent",
    "x-amzn-trace-id",
    "transfer-encoding",
];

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
    let payload_hash = lowercase_hex(sha256(body).as_ref());
    sign_post_at(url, headers, &payload_hash, credentials, SystemTime::now())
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
    sign_post_at(url, headers, &payload_hash, credentials, SystemTime::now())
}

fn sha256_hex_parts(parts: &[impl AsRef<[u8]>]) -> String {
    lowercase_hex(sha256_parts(parts).as_ref())
}

fn sign_post_at(
    url: &Url,
    headers: &mut HeaderMap,
    payload_hash: &str,
    credentials: AwsSigV4Credentials<'_>,
    time: SystemTime,
) -> Result<(), SigV4Error> {
    let Some(host) = url.host_str() else {
        return Err(SigV4Error);
    };
    if !credentials.is_valid() {
        return Err(SigV4Error);
    }

    // Drop any stale auth/SigV4 headers before computing the canonical request.
    headers.remove(header::AUTHORIZATION);
    headers.remove("x-api-key");
    headers.remove("x-amz-date");
    headers.remove("x-amz-security-token");
    headers.remove("x-amz-content-sha256");

    let utc: DateTime<Utc> = time.into();
    let date_stamp = utc.format("%Y%m%d").to_string();
    let amz_date = utc.format("%Y%m%dT%H%M%SZ").to_string();

    let mut canonical_headers: BTreeMap<String, Vec<String>> = BTreeMap::new();
    for (name, value) in headers.iter() {
        let name = name.as_str();
        if EXCLUDED_HEADERS.contains(&name) {
            continue;
        }
        let value = value.to_str().map_err(|_| SigV4Error)?;
        canonical_headers
            .entry(name.to_owned())
            .or_default()
            .push(trim_all(value));
    }

    canonical_headers
        .entry("host".to_owned())
        .or_insert_with(|| {
            let host_header = match url.port() {
                Some(port) => format!("{host}:{port}"),
                None => host.to_owned(),
            };
            vec![host_header]
        });
    canonical_headers.insert("x-amz-date".to_owned(), vec![amz_date.clone()]);
    if let Some(session_token) = credentials.session_token {
        canonical_headers.insert(
            "x-amz-security-token".to_owned(),
            vec![trim_all(session_token)],
        );
    }

    let mut canonical_headers_block = String::new();
    let mut signed_headers = String::new();
    for (index, (name, values)) in canonical_headers.iter().enumerate() {
        if index > 0 {
            signed_headers.push(';');
        }
        signed_headers.push_str(name);
        canonical_headers_block.push_str(name);
        canonical_headers_block.push(':');
        for (value_index, value) in values.iter().enumerate() {
            if value_index > 0 {
                canonical_headers_block.push(',');
            }
            canonical_headers_block.push_str(value);
        }
        canonical_headers_block.push('\n');
    }

    let canonical_uri = percent_encode_sigv4(&normalize_uri_path(url.path()), false);
    let canonical_query = canonical_query(url);
    let canonical_request = format!(
        "POST\n{canonical_uri}\n{canonical_query}\n{canonical_headers_block}\n{signed_headers}\n{payload_hash}"
    );

    let service = credentials.service.as_str();
    let scope = format!("{date_stamp}/{}/{service}/aws4_request", credentials.region);
    let hashed_canonical_request = lowercase_hex(sha256(canonical_request.as_bytes()).as_ref());
    let string_to_sign =
        format!("AWS4-HMAC-SHA256\n{amz_date}\n{scope}\n{hashed_canonical_request}");

    let k_secret = format!("AWS4{}", credentials.secret_access_key);
    let k_date = hmac_sha256(k_secret.as_bytes(), date_stamp.as_bytes());
    let k_region = hmac_sha256(k_date.as_ref(), credentials.region.as_bytes());
    let k_service = hmac_sha256(k_region.as_ref(), service.as_bytes());
    let k_signing = hmac_sha256(k_service.as_ref(), b"aws4_request");
    let signature =
        lowercase_hex(hmac_sha256(k_signing.as_ref(), string_to_sign.as_bytes()).as_ref());

    let date_value = HeaderValue::from_str(&amz_date).map_err(|_| SigV4Error)?;
    let mut authorization_value = HeaderValue::from_str(&format!(
        "AWS4-HMAC-SHA256 Credential={}/{scope}, SignedHeaders={signed_headers}, Signature={signature}",
        credentials.access_key_id
    ))
    .map_err(|_| SigV4Error)?;
    authorization_value.set_sensitive(true);

    headers.insert(HeaderName::from_static("x-amz-date"), date_value);
    headers.insert(header::AUTHORIZATION, authorization_value);
    if let Some(session_token) = credentials.session_token {
        let mut token_value = HeaderValue::from_str(session_token).map_err(|_| SigV4Error)?;
        token_value.set_sensitive(true);
        headers.insert(HeaderName::from_static("x-amz-security-token"), token_value);
    }
    Ok(())
}

/// Normalizes a URI path per RFC 3986 section 5.2.4, matching AWS `SigV4` canonicalization.
fn normalize_uri_path(path: &str) -> Cow<'_, str> {
    if path.is_empty() {
        return Cow::Borrowed("/");
    }
    let rooted = if path.starts_with('/') {
        Cow::Borrowed(path)
    } else {
        Cow::Owned(format!("/{path}"))
    };
    if !(rooted.contains('.') || rooted.contains("//")) {
        return rooted;
    }
    let mut segments = Vec::new();
    for segment in rooted.split('/') {
        match segment {
            "" | "." => {}
            ".." => {
                segments.pop();
            }
            other => segments.push(other),
        }
    }
    let mut result = format!("/{}", segments.join("/"));
    let ends_with_slash = ["/", "/.", "/./", "/..", "/../"]
        .iter()
        .any(|suffix| rooted.ends_with(suffix));
    if ends_with_slash && !result.ends_with('/') {
        result.push('/');
    }
    Cow::Owned(result)
}

fn percent_encode_sigv4(input: &str, encode_slash: bool) -> String {
    let mut encoded = String::with_capacity(input.len());
    for byte in input.bytes() {
        if byte.is_ascii_alphanumeric()
            || matches!(byte, b'-' | b'_' | b'.' | b'~')
            || (!encode_slash && byte == b'/')
        {
            encoded.push(char::from(byte));
        } else {
            #[expect(clippy::expect_used, reason = "writing to a String cannot fail")]
            write!(encoded, "%{byte:02X}").expect("writing to String cannot fail");
        }
    }
    encoded
}

fn canonical_query(url: &Url) -> String {
    let Some(query) = url.query() else {
        return String::new();
    };
    if query.is_empty() {
        return String::new();
    }
    let mut pairs: Vec<(String, String)> = url
        .query_pairs()
        .map(|(key, value)| {
            (
                percent_encode_sigv4(&key, true),
                percent_encode_sigv4(&value, true),
            )
        })
        .collect();
    pairs.sort();
    let mut out = String::new();
    for (index, (key, value)) in pairs.iter().enumerate() {
        if index > 0 {
            out.push('&');
        }
        out.push_str(key);
        out.push('=');
        out.push_str(value);
    }
    out
}

/// Trims leading/trailing ASCII spaces and collapses runs of ASCII spaces into one,
/// matching AWS `SigV4` canonical header value normalization.
fn trim_all(text: &str) -> String {
    let trimmed = text.trim_matches(' ');
    let mut out = String::with_capacity(trimmed.len());
    let mut prev_space = false;
    for ch in trimmed.chars() {
        if ch == ' ' {
            if !prev_space {
                out.push(' ');
            }
            prev_space = true;
        } else {
            out.push(ch);
            prev_space = false;
        }
    }
    out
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
        let payload_hash = lowercase_hex(sha256(body).as_ref());

        sign_post_at(
            &url,
            &mut headers,
            &payload_hash,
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
            &sha256_hex_parts(&[
                &br#"{"model":"#[..],
                br#""global.openai.gpt-5.4""#,
                br#","input":"hello"}"#,
            ]),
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
        assert_eq!(
            authorization,
            "AWS4-HMAC-SHA256 Credential=ASIAIOSFODNN7EXAMPLE/20261130/us-east-1/bedrock/aws4_request, SignedHeaders=accept-encoding;content-type;host;x-amz-date;x-amz-security-token, Signature=9dba1a4fd3138ca2ca18a464ca50f59b9c5b680c8b2507f410be3bbdd2be06cc"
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
        let modified_hash = lowercase_hex(
            sha256(br#"{"model":"global.openai.gpt-5.4","input":"goodbye"}"#).as_ref(),
        );
        sign_post_at(
            &url,
            &mut modified,
            &modified_hash,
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
        let payload_hash = lowercase_hex(sha256(body).as_ref());

        sign_post_at(
            &url,
            &mut headers,
            &payload_hash,
            auth.credentials(),
            fixed_time(),
        )
        .unwrap();

        let authorization = headers
            .get(header::AUTHORIZATION)
            .unwrap()
            .to_str()
            .unwrap();
        assert_eq!(
            authorization,
            "AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20261130/eu-central-1/bedrock/aws4_request, SignedHeaders=content-type;host;x-amz-date, Signature=6c459fd0b827bb6b640aa55b34adb052c207411b8089b8b0d8f0b780f56d1037"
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
