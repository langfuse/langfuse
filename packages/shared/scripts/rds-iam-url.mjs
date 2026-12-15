// Prints the given Postgres URL with a fresh RDS IAM authentication token as
// its password, for the Prisma CLI in web/entrypoint.sh when
// DATABASE_AUTH_MODE=aws-iam. The token is valid for 15 minutes; RDS checks it
// only at login. Region and credentials come from the AWS SDK default chain.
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
if (url.searchParams.get("sslaccept") === "accept_invalid_certs") {
  throw new Error(
    "DATABASE_AUTH_MODE=aws-iam requires certificate verification; remove sslaccept=accept_invalid_certs",
  );
}

const token = await new Signer({
  hostname: url.hostname.replace(/^\[(.*)\]$/, "$1"),
  port: url.port ? Number(url.port) : 5432,
  username: decodeURIComponent(url.username),
}).getAuthToken();

// The token is itself a URL with a percent-encoded query string. Encoding it
// once more keeps Prisma's decoding of the password from altering it.
url.password = encodeURIComponent(token);
const withToken = url.toString();
process.stdout.write(
  sslmode === null
    ? `${withToken}${url.search ? "&" : "?"}sslmode=require`
    : withToken,
);
