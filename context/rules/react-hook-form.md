---
area: Components and state
globs: ["web/**/*.ts{,x}"]
applies_when: A UI collects, validates or submits form fields.
keywords:
  - "useForm"
  - "react-hook-form"
  - "handleSubmit"
---

## Rule

Use `react-hook-form` for forms.

## Guidance

A project form tracks `name`, `nameError`, `isDirty` and `isSubmitting` in separate state variables. Register `name` with `react-hook-form`, put the required-field rule on that field and use the form’s dirty and submitting state. Reset to the saved values after success so Save becomes disabled again.

## When this does not apply

A disclosure toggle is not a form.
