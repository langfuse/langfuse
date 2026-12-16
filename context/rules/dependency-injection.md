---
area: Architecture
globs: ["**/*"]
applies_when: A service constructs or receives collaborators such as repositories or clients.
keywords:
  - "constructor"
  - "dependency injection"
---

## Rule

Inject dependencies through constructors. Call ordinary helpers directly.

## Guidance

A report service needs storage and a date formatter. Constructing storage inside `export` fixes the destination for every caller. Accept storage once and call the pure formatter directly.

## Example

### Invalid

```ts
class ReportService {
  export(date: Date, body: string) {
    const storage = new CloudStorage();
    return storage.write(formatDate(date), body);
  }
}
```

### Valid

```ts
class ReportService {
  constructor(private readonly storage: ReportStorage) {}

  export(date: Date, body: string) {
    return this.storage.write(formatDate(date), body);
  }
}
```

## When this does not apply

Call pure formatters directly.
