---
area: Components and state
globs: ["web/**/*.ts{,x}"]
applies_when: A component or its descendants fetch data, perform mutations or require network mocks to render.
keywords:
  - "Connected"
  - "useQuery"
  - "useMutation"
  - "network mocks"
---

## Rule

Keep API access in a connected wrapper. Pass data and callbacks into a presentational tree whose components make no API calls of their own.

## Guidance

Fetching a user inside each row can turn one table render into a request per user. Fetch the collection in `ConnectedUserList` and render `UserList` with fixture-friendly props. Its Storybook stories can then exercise selection without mocking the network. Verify API integration separately.

## Example

### Invalid

```tsx
function UserList({ ids }: { ids: string[] }) {
  return ids.map(id => <UserRow key={id} id={id} />);
}

function UserRow({ id }: { id: string }) {
  const user = useUser(id);
  return <span>{user.name}</span>;
}
```

### Valid

```tsx
function ConnectedUserList({ ids }: { ids: string[] }) {
  const users = useUsers(ids);
  return <UserList users={users} />;
}

function UserList({ users }: { users: User[] }) {
  return users.map(user => <span key={user.id}>{user.name}</span>);
}
```

## When this does not apply

Local interaction state such as keyboard focus or an expanded row needs no connected wrapper. Calling a supplied `onSave` callback is also fine; the wrapper owns the mutation.
