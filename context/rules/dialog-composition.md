---
globs: ["web/**/*.ts{,x}"]
applies_when: A caller opens a dialog, tooltip or hover card or supplies its trigger.
---

## Rule

Compose triggers and overlay content separately.

Overlay owners manage content and open state. Callers supply triggers through trigger props or controller callbacks, including when the trigger is nested inside another component. Use `DialogController` for dialogs and the design-system render-prop trigger APIs for `Tooltip` and `HoverCard`.

Do not drive `DialogController` with external `isOpen` or `openCount` props, key remounts, or conditional mounts that set `initialState`. Keep dialog state, forms and permission logic out of trigger buttons.

## Example

For example, selecting Delete should close the row menu but leave the confirmation dialog open. Here `RowMenu` mounts its children only while the menu is open. In the invalid version, selecting Delete removes the subtree that owns the dialog. In the valid version, the row owns the controller and the menu receives only a callback.

The [dataset action refactor](https://github.com/langfuse/langfuse/pull/15531) shows the same separation for a toolbar. The old `DatasetActionButton` bundled the trigger with dialog state and forms. In the simplified example below, the update controller owns the dialog and the toolbar renders its own Edit button, so its label and icon are visible beside the other actions.

### Invalid

```tsx
function TraceRowActions({ traceId }: { traceId: string }) {
  return (
    <RowMenu>
      <DeleteMenuItem traceId={traceId} />
    </RowMenu>
  );
}

function DeleteMenuItem({ traceId }: { traceId: string }) {
  const [isOpen, setIsOpen] = useState(false);

  return (
    <>
      <MenuItem onSelect={() => setIsOpen(true)}>Delete</MenuItem>
      {isOpen && (
        <DeleteTraceDialog traceId={traceId} onClose={() => setIsOpen(false)} />
      )}
    </>
  );
}

function DatasetToolbar({ dataset }: { dataset: Dataset }) {
  return <DatasetActionButton dataset={dataset} />;
}
```

### Valid

```tsx
function TraceRowActions({ traceId }: { traceId: string }) {
  return (
    <DialogController
      renderDialog={({ closeDialog }) => (
        <DeleteTraceDialog traceId={traceId} onClose={closeDialog} />
      )}
    >
      {({ openDialog }) => (
        <TraceRowMenu onDelete={() => openDialog()} />
      )}
    </DialogController>
  );
}

function TraceRowMenu({ onDelete }: { onDelete: () => void }) {
  return (
    <RowMenu>
      <MenuItem onSelect={onDelete}>Delete</MenuItem>
    </RowMenu>
  );
}

function DatasetToolbar({ dataset }: { dataset: Dataset }) {
  return (
    <UpdateDatasetDialogController dataset={dataset}>
      {({ openDialog }) => (
        <IconButton icon={Pencil} label="Edit" onClick={() => openDialog()} />
      )}
    </UpdateDatasetDialogController>
  );
}
```

## When this does not apply

`initialState` can open a dialog on mount from the URL or saved state. The controller still owns later open and close transitions.
