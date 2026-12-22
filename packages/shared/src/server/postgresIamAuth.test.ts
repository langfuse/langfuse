import { mkdtempSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { Pool } from "pg";
import { Duplex } from "stream";
import { describe, expect, it } from "vitest";

import { VERSION } from "../constants/VERSION";
import {
  createPoolClientClass,
  parseIamConnectionConfig,
  parsePhysicalCores,
} from "./postgresIamAuth";

describe("parseIamConnectionConfig", () => {
  it("maps a Prisma-style URL to a verified TLS pool config", () => {
    const caFile = join(mkdtempSync(join(tmpdir(), "rds-ca-")), "bundle.pem");
    writeFileSync(caFile, "test-ca");

    const config = parseIamConnectionConfig(
      `postgresql://lf%40admin@[::1]:6543/lang%2Dfuse?schema=lf&connection_limit=4&pool_timeout=0&connect_timeout=3&socket_timeout=30&max_connection_lifetime=600&options=-c%20statement_timeout%3D60000&sslmode=require&sslcert=${encodeURIComponent(caFile)}`,
    );

    expect(config).toEqual({
      host: "::1",
      port: 6543,
      user: "lf@admin",
      schema: "lf",
      connectTimeoutMillis: 3000,
      poolConfig: {
        host: "::1",
        port: 6543,
        user: "lf@admin",
        database: "lang-fuse",
        max: 4,
        connectionTimeoutMillis: 0,
        idleTimeoutMillis: 300_000,
        maxLifetimeSeconds: 600,
        query_timeout: 30_000,
        application_name: `langfuse/${VERSION.replace("v", "")}`,
        options: "-c statement_timeout=60000",
        ssl: { rejectUnauthorized: true, ca: "test-ca" },
      },
    });
  });

  it.each([
    ["lf.abc123.eu-west-1.rds.amazonaws.com", "eu-west-1"],
    ["lf.cluster-abc123.us-gov-west-1.rds.amazonaws.com", "us-gov-west-1"],
    ["lf.abc123.rds.cn-north-1.amazonaws.com.cn", "cn-north-1"],
    ["db.internal", undefined],
  ])("reads the signing region from host %s", (host, region) => {
    expect(
      parseIamConnectionConfig(`postgresql://u@${host}:5432/langfuse`).region,
    ).toBe(region);
  });

  it.each([
    ["a password", "postgresql://u:secret@db:5432/langfuse"],
    ["a relative CA path", "postgresql://u@db:5432/langfuse?sslcert=ca.pem"],
    [
      "disabled certificate checks",
      "postgresql://u@db:5432/langfuse?sslaccept=accept_invalid_certs",
    ],
    ["TLS turned off", "postgresql://u@db:5432/langfuse?sslmode=disable"],
    [
      "a lifetime that overflows Node's timers",
      "postgresql://u@db:5432/langfuse?max_connection_lifetime=2592000",
    ],
    ["no database", "postgresql://u@db:5432"],
    [
      "an unsupported parameter",
      "postgresql://u@db:5432/langfuse?sslidentity=/client.p12",
    ],
  ])("rejects a URL with %s", (_, url) => {
    expect(() => parseIamConnectionConfig(url)).toThrow(/DATABASE/);
  });
});

// Accepts any login and then never answers, like a server busy with a query.
class HangingPostgres extends Duplex {
  startupPacket?: string;
  connect() {
    process.nextTick(() => this.emit("connect"));
    return this;
  }
  setNoDelay() {
    return this;
  }
  _read() {}
  _write(chunk: Buffer, _encoding: BufferEncoding, done: () => void) {
    if (this.startupPacket === undefined) {
      this.startupPacket = chunk.toString("latin1");
      // AuthenticationOk, then ReadyForQuery (idle).
      this.push(Buffer.from([0x52, 0, 0, 0, 8, 0, 0, 0, 0]));
      this.push(Buffer.from([0x5a, 0, 0, 0, 5, 0x49]));
    }
    done();
  }
}

describe("createPoolClientClass", () => {
  const connect = async () => {
    const server = new HangingPostgres();
    const pool = new Pool({
      Client: createPoolClientClass({
        connectionTimeoutMillis: 1000,
        schema: 'lf "app"',
      }),
      stream: () => server,
      user: "u",
      query_timeout: 20,
    });
    return { server, pool, client: await pool.connect() };
  };

  it("drops a connection whose query timed out inside a transaction", async () => {
    const { pool, client } = await connect();

    await expect(client.query("SELECT pg_sleep(60)")).rejects.toThrow(
      "Query read timeout",
    );
    // Prisma then rolls back and releases the connection without an error.
    await expect(client.query("ROLLBACK")).rejects.toThrow();
    client.release();

    expect(pool.totalCount).toBe(0);
  });

  it("opens sessions in UTC", async () => {
    const { server, client } = await connect();
    client.release(true);

    expect(server.startupPacket).toContain("\0TimeZone\0UTC\0");
  });

  it("sets search_path without startup options, which RDS Proxy refuses", async () => {
    const { server, client } = await connect();
    client.release(true);

    expect(server.startupPacket).toContain('\0search_path\0"lf ""app"""\0');
    expect(server.startupPacket).not.toContain("\0options\0");
  });
});

describe("parsePhysicalCores", () => {
  const cpu = (socket: number) =>
    `processor\t: 0\nphysical id\t: ${socket}\nsiblings\t: 16\ncore id\t\t: 0\ncpu cores\t: 8\n`;

  it("counts each socket's cores once, not its hardware threads", () => {
    const cpuinfo = [cpu(0), cpu(0), cpu(1), cpu(1)].join("\n");
    expect(parsePhysicalCores(cpuinfo)).toBe(16);
  });

  it("returns 0 when the topology is not listed, as on ARM", () => {
    expect(parsePhysicalCores("processor\t: 0\nBogoMIPS\t: 243.75\n")).toBe(0);
  });
});
