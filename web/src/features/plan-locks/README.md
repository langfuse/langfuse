# Plan locks

A plan lock is how the UI shows a plan-gated feature or limit: what is blocked, the Cloud plan that lifts it, and the one way forward (upgrade for owners, ask an owner for everyone else, talk to sales for Enterprise). A role lock (the user's role can't do the action) always wins over a plan lock, since an upgrade would not help that user. Off Cloud, locks keep the plain "not available in your current plan" text.

The entitlements themselves (which plan has what) stay in `features/entitlements`; this folder only reads them.

- `locks`: one rule per lock, the entitlement or limit that gates it.
- `lockCopy`: each lock's words: the name and value of a feature, the counted noun of a limit, a page's title and docs link.
- `resolveLock`: the lock's state for a user, plan and usage; `lowestPlanWith` reads the lifting plan from the entitlements table.
- `describeLock`: the state as sentences, one action and, for a feature, its docs. `describePageLock` does the same for a locked page.
- `useLock`: the state for the signed-in user on the current page.
- `usePlanLockTracking`: sends `plan_lock:shown` once (with `isVisible` when given the lock's element) and returns the reporters for a click (`plan_lock:action_clicked`) and for a message read (`plan_lock:opened`).

## Components

- `LockedActionButton`: an `ActionButton` that, when locked, opens a `LockPopover` on hover, focus or a click.
- `LockPopover`: shows a message beside any locked control (a button, a field, a link).
- `LockMessage`: what a lock says, with one full-width action and, for a feature, Learn more.
- `LockedPage` and `PlanLockedPage`: a locked page or section, as a banner under its own heading or a card.
- `UpgradePrompt`: the banner and card a locked page shows.
- `PresetLockFooter`: under the date range presets, how far back the plan reads.
- `DataHistoryNote`: the note over a cut range. A limit's usage ("2 of 3 queues") shows in the button's tooltip.
- `LinkClicks`: reports clicks on the design system's links without changing them.

## Add a lock

1. Add a rule to `locks` and its words to `lockCopy`.
2. Use `<LockedActionButton lock="<id>" hasAccess={…} used={…}>` where the action is, or `<PlanLockedPage lock="<id>">` around a page.
3. The tests of `resolveLock` and `describeLock` cover the rule through the entitlements table; add a case only for new wording. The `LockedPage` gallery stories show every lock from the real rules.
