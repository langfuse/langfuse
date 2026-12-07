/** OAuthErrorCode is the `error` value of an OAuth 2.1 or RFC 7591 error response. */
export type OAuthErrorCode =
  | "invalid_request"
  | "invalid_client"
  | "invalid_grant"
  | "unauthorized_client"
  | "unsupported_grant_type"
  | "unsupported_response_type"
  | "invalid_scope"
  | "invalid_target"
  | "access_denied"
  | "invalid_redirect_uri"
  | "invalid_client_metadata";

/** OAuthError is an error the client may see, rendered as `{ error, error_description }`. */
export class OAuthError extends Error {
  constructor(
    readonly error: OAuthErrorCode,
    readonly description: string,
    readonly status = 400,
  ) {
    super(description);
    this.name = "OAuthError";
  }

  toJSON() {
    return { error: this.error, error_description: this.description };
  }
}

/**
 * UnsafeAuthorizationRequestError is an authorize request whose client or
 * redirect URI cannot be trusted, so the error is shown to the user and never
 * sent to the redirect URI.
 */
export class UnsafeAuthorizationRequestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnsafeAuthorizationRequestError";
  }
}
