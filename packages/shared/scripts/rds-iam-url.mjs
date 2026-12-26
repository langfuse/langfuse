// Prints the given Postgres URL with a fresh RDS IAM authentication token as
// its password, for the Prisma CLI in web/entrypoint.sh when
// DATABASE_AUTH_MODE=aws-iam. The token is valid for 15 minutes; RDS checks it
// only at login. Credentials come from the AWS SDK default chain.
//
// Usage: node rds-iam-url.mjs "postgresql://user@host:5432/db?sslcert=/ca.pem"
import { Signer } from "@aws-sdk/rds-signer";

const url = new URL(process.argv[2] ?? "");
if (url.password) {
  throw new Error(
    "DATABASE_URL must not contain a password when DATABASE_AUTH_MODE=aws-iam",
  );
}
const sslmode = url.searchParams.get("sslmode");
if (sslmode !== null && sslmode !== "require") {
  throw new Error(
    `DATABASE_AUTH_MODE=aws-iam requires sslmode=require, got sslmode=${sslmode}`,
  );
}
const sslaccept = url.searchParams.get("sslaccept");
if (sslaccept !== null && sslaccept !== "strict") {
  throw new Error(
    `DATABASE_AUTH_MODE=aws-iam requires certificate verification; remove sslaccept=${sslaccept}`,
  );
}

const hostname = url.hostname.replace(/^\[(.*)\]$/, "$1");
// Same rule as regionFromRdsHost in src/server/postgresIamAuth.ts, which the
// image does not ship as a standalone module. Undefined falls back to the AWS
// SDK default chain.
const region =
  /\.([a-z0-9-]+)\.rds\.amazonaws\.com$/.exec(hostname)?.[1] ??
  /\.rds\.([a-z0-9-]+)\.amazonaws\.com\.cn$/.exec(hostname)?.[1];

const token = await new Signer({
  hostname,
  region,
  port: url.port ? Number(url.port) : 5432,
  username: decodeURIComponent(url.username),
}).getAuthToken();

// The token is itself a URL with a percent-encoded query string. Encoding it
// once more keeps Prisma's decoding of the password from altering it.
url.password = encodeURIComponent(token);
let withToken = url.toString();
const append = (param) => {
  withToken += `${withToken.includes("?") ? "&" : "?"}${param}`;
};
if (sslmode === null) append("sslmode=require");
// Prisma accepts any server certificate unless told otherwise, which would
// hand the token to whoever answers.
if (sslaccept === null) append("sslaccept=strict");
process.stdout.write(withToken);
