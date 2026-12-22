import { vi, describe, it, expect } from "vitest";

vi.mock("../services/getOrganizationAdminEmails", () => ({
  getOrganizationAdminEmails: vi.fn(),
}));

vi.mock(
  "../services/email/auditLogExportFailed/sendAuditLogExportFailedEmail",
  () => ({ sendAuditLogExportFailedEmail: vi.fn() }),
);

vi.mock("../../env", () => ({
  env: {
    EMAIL_FROM_ADDRESS: "noreply@example.com",
    SMTP_CONNECTION_URL: "smtp://localhost:25",
    NEXTAUTH_URL: "https://example.com/langfuse/api/auth",
    CLOUD_CRM_EMAIL: undefined,
  },
}));

import { sendAuditLogExportFailedEmail } from "../services/email/auditLogExportFailed/sendAuditLogExportFailedEmail";
import { getOrganizationAdminEmails } from "../services/getOrganizationAdminEmails";
import { notifyAuditLogExportFailed } from "./notifyAuditLogExportFailed";

describe("notifyAuditLogExportFailed", () => {
  it("keeps the base path in the settings link when NEXTAUTH_URL ends in /api/auth", async () => {
    vi.mocked(getOrganizationAdminEmails).mockResolvedValue([
      "admin@example.com",
    ]);

    await notifyAuditLogExportFailed({ orgId: "org_1", orgName: "My Org" });

    expect(sendAuditLogExportFailedEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        settingsUrl:
          "https://example.com/langfuse/organization/org_1/settings/audit-log-export",
      }),
    );
  });
});
