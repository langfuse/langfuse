import { describe, expect, it } from "vitest";

import { getMediaUploadErrorGroup } from "@/src/features/media/fns/getMediaUploadErrorGroup";

const s3Error = (code: string, message: string) =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<Error><Code>${code}</Code><Message>${message}</Message><RequestId>ABC</RequestId></Error>`;

describe("getMediaUploadErrorGroup", () => {
  it("groups successful uploads as none", () => {
    expect(
      getMediaUploadErrorGroup({
        uploadHttpStatus: 201,
        uploadHttpError: "ignored",
      }),
    ).toBe("none");
  });

  it.each([
    ["url_expired", 403, s3Error("AccessDenied", "Request has expired")],
    [
      "client_network_policy",
      403,
      s3Error(
        "AccessDenied",
        'User: arn:aws:sts::123456789012:assumed-role/web/x is not authorized to perform: s3:PutObject on resource: "arn:aws:s3:::bucket/key" because no VPC endpoint policy allows the s3:PutObject action',
      ),
    ],
    [
      "non_storage_response",
      403,
      "<html><body>Blocked by policy</body></html>",
    ],
    ["non_storage_response", 403, ""],
    [
      "signature_mismatch",
      403,
      s3Error(
        "SignatureDoesNotMatch",
        "The request signature we calculated does not match the signature you provided.",
      ),
    ],
    ["signature_mismatch", 403, "SignatureDoesNotMatch"],
    ["other", 403, "403 Forbidden"],
    ["other", 503, ""],
    ["other", 502, "<html><body>Bad Gateway</body></html>"],
    ["other", 403, s3Error("AccessDenied", "Access Denied")],
    [
      "other",
      500,
      s3Error("InternalError", "We encountered an internal error."),
    ],
    ["other", 403, null],
  ])("groups a %s failure", (group, uploadHttpStatus, uploadHttpError) => {
    expect(
      getMediaUploadErrorGroup({ uploadHttpStatus, uploadHttpError }),
    ).toBe(group);
  });
});
