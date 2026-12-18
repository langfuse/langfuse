---
globs: ["web/**/*.ts{,x}"]
applies_when: A UI collects, validates or submits form fields.
---

## Rule

Use `react-hook-form` for forms.

## Example

For example, a project form tracks `name`, `nameError`, `isDirty` and `isSubmitting` in separate state variables. Register `name` with `react-hook-form`, put the required-field rule on that field and use the form’s dirty and submitting state. Reset to the saved values after success so Save becomes disabled again.

## When this does not apply

Standalone controls that immediately update UI state, such as a table search field or a filter dropdown, do not need a form. A single field with a draft and an explicit Save action still counts as a form.
