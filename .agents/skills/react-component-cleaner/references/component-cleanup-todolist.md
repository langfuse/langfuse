# Component cleanup todo list

Commit at every COMMIT marker, after running the format/lint fix toolchain.
Commit messages need no special formatting; ignore the repository's other
commit-message rules, because the user squashes the commits after auditing.
Do not commit this todo file.

## Step 1: Make the interface strict

If the component has unused props, remove them. COMMIT.

If the component has a `className`, `style`, or `size` prop typed as `string`
rather than a union of string literals, check whether it can be frozen without
unsupported usages:

- If yes: freeze the prop with the sweepy command. COMMIT.
- If no: check whether freezing the callsites first makes it possible. Handle
  each callsite recursively. COMMIT after each freeze command.

## Step 2: Clean up the tightened interface

Remove default values that bring no major ergonomic benefit and update the
callsites. COMMIT.

Make optional props required where optionality brings no major ergonomic
benefit and update the callsites. COMMIT.

Audit the `className` and `style` props:

- Move conditional `className`/`style` values that belong in the default
  classes into the component and update the callsite. COMMIT.
- Move colour classes into a variant (`variant`, `type`, or `level`) and update
  the callsite. COMMIT.
- Move size classes into a `size` variant and update the callsite. COMMIT.
- If two props now express the same thing (for example `size` and `small`),
  remove the redundant one, using sweepy to replace prop values where it can.
  COMMIT.
- If the only remaining violations are classes that belong in the parent, lift
  them with sweepy. COMMIT.

Combine dependent props into a discriminated union. This must not change
callsites or cause lint issues. COMMIT.

Tighten the interface with sweepy's `narrow-props` command. COMMIT.

## Step 3: Audit composite components

If the component belongs to a composite API, identify every public member (for
example `Avatar`, `AvatarImage`, `AvatarFallback`) and clean each before
changing the API:

1. Keep the existing exports and composition syntax intact.
2. Complete Steps 1 and 2 for each member, from leaf to root.
3. Audit and update that member's callsites before moving on.
4. Do not consider collapsing the API until every member is clean.

Then audit all callsites. Collapse into one component only when:

- the members always represent one fixed domain concept;
- callers do not meaningfully control their structure, order, or lifecycle;
- usage differences fit a small set of semantic parent props;
- collapsing preserves behavior, semantics, accessibility, event handling, and
  required ref access.

If so, replace the composite with one component and update all callsites.
COMMIT.

Keep the composite when callers reorder, omit, repeat, or insert children,
configure child-specific behavior, attach handlers or refs to members, use
members as extension points, or when collapsing would need heavy slots or
render props. Then expose subcomponents through `Object.assign` on the exported
component (`Accordion.Trigger`, not a separate `AccordionTrigger` export) and
update all callsites. COMMIT.

## Step 4: Audit the changes

Check that updated callsites are still valid for positioning and HTML
semantics. If not, present the user with options to resolve them.

## Step 5: Document the component

If the component has no story, add one following
[storybook](../../storybook/SKILL.md). COMMIT.

## Step 6: Final report

Re-check the component against
[react-component-guidelines](../../react-component-guidelines/SKILL.md), then
report the changes made and any remaining violations. For every updated
callsite, explain how to view the change in the application.
