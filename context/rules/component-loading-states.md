---
area: Components and state
globs: ["web/**/*.tsx"]
applies_when: A component and its loading placeholder must maintain matching layout and dimensions.
keywords:
  - "Skeleton"
  - "isLoading"
  - "layout shift"
---

## Rule

Keep loading and loaded states in one component when they share a layout. Render the common structure once and require data only in the loaded state.

## Guidance

If a card and its skeleton each define height and padding, changing one can cause a jump when data arrives. Share the outer element and swap only the content.

## Example

### Invalid

```tsx
function UserCardSkeleton() {
  return <div className="flex h-16 items-center px-4"><Skeleton /></div>;
}

function UserCard({ name }: { name: string }) {
  return <div className="flex h-16 items-center px-4">{name}</div>;
}
```

### Valid

```tsx
type UserCardProps =
  | { state: "loading" }
  | { state: "loaded"; name: string };

function UserCard(props: UserCardProps) {
  return (
    <div className="flex h-16 items-center px-4">
      {props.state === "loading" ? <Skeleton /> : props.name}
    </div>
  );
}
```

## When this does not apply

Reusable skeleton primitives and genuinely different loading layouts, such as a full-page progress screen, can remain separate.
