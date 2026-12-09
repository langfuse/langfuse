-- CreateTable
CREATE TABLE "oauth_applications" (
    "id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "client_id" TEXT NOT NULL,
    "client_secret_hash" TEXT,
    "name" TEXT NOT NULL,
    "redirect_uris" TEXT[],
    "scopes" TEXT[],
    "is_first_party" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "oauth_applications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "oidc_provider_records" (
    "model" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "grant_id" TEXT,
    "user_code" TEXT,
    "uid" TEXT,
    "expires_at" TIMESTAMP(3),
    "consumed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "oidc_provider_records_pkey" PRIMARY KEY ("model","id")
);

-- CreateTable
CREATE TABLE "oauth_grant_organizations" (
    "grant_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "client_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "org_id" TEXT NOT NULL,

    CONSTRAINT "oauth_grant_organizations_pkey" PRIMARY KEY ("grant_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "oauth_applications_client_id_key" ON "oauth_applications"("client_id");

-- CreateIndex
CREATE INDEX "oidc_provider_records_grant_id_idx" ON "oidc_provider_records"("grant_id");

-- CreateIndex
CREATE INDEX "oidc_provider_records_uid_idx" ON "oidc_provider_records"("uid");

-- CreateIndex
CREATE INDEX "oidc_provider_records_user_code_idx" ON "oidc_provider_records"("user_code");

-- CreateIndex
CREATE INDEX "oidc_provider_records_expires_at_idx" ON "oidc_provider_records"("expires_at");

-- CreateIndex
CREATE INDEX "oauth_grant_organizations_user_id_idx" ON "oauth_grant_organizations"("user_id");

-- CreateIndex
CREATE INDEX "oauth_grant_organizations_org_id_user_id_idx" ON "oauth_grant_organizations"("org_id", "user_id");

-- AddForeignKey
ALTER TABLE "oauth_grant_organizations" ADD CONSTRAINT "oauth_grant_organizations_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

