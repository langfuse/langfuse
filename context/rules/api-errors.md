---
area: API errors
globs: ["**/*.ts", "**/*.rs", "**/*.sql"]
applies_when: An API route, tRPC procedure, validator or service raises or translates errors.
keywords:
  - "TRPCError"
  - "statusCode"
  - "HTTP status"
  - "BAD_REQUEST"
  - "error mapping"
  - "INTERNAL_SERVER_ERROR"
---

## Rule

Preserve known error classifications through validation, services and handlers. Return the matching HTTP status and assert it in error-path tests, not just the message.

## Guidance

A catch-all handler wraps every service error as an internal failure. Preserve known classifications and assert the final HTTP response, not just the error message:

| Request | Expected status |
| --- | --- |
| Malformed pagination cursor | `400` |
| Missing credentials | `401` |
| Authenticated caller lacks permission | `403` |
| Authorized lookup finds no project | `404` |
| Duplicate project name | `409` |
| Unexpected server failure | `500` |

## When this does not apply

Do not classify every failure as a client error. Reserve `5xx` for unexpected server or infrastructure failures, such as a database outage.
