import { type Prisma } from "@langfuse/shared/src/db";

/** Error raised when a SCIM `/Users` filter is malformed or unsupported. */
export class InvalidScimFilterError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidScimFilterError";
  }
}

/** Supports `userName eq "..."`; rejects anything else per RFC 7644 §3.4.2.2. */
export function parseScimUserFilter(filter: unknown): Prisma.UserWhereInput {
  if (filter === undefined || filter === "") return {};
  if (typeof filter !== "string") {
    throw new InvalidScimFilterError("Invalid filter");
  }
  const match = filter.trim().match(/^userName\s+eq\s+"((?:[^"\\]|\\.)*)"$/i);
  if (!match) {
    throw new InvalidScimFilterError(
      'Unsupported filter. Supported: userName eq "..."',
    );
  }
  const value = match[1].replace(/\\(.)/g, "$1");
  return { email: value.toLowerCase() };
}
