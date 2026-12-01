# Feature READMEs

A large feature folder's `README.md` is an owner map for humans and agents,
not a changelog. Update it in place, touching only the sections the change
affects.

## Sections

- **Surface**: the product surface the folder owns.
- **Entry points**: route files or parents that mount the feature, and the
  page/view lifecycle owners they call.
- **Structure**: what each subfolder owns. Root `components/` only for
  components reused across surfaces in the feature; surface folders (for
  example `detail/`) hold page controllers, local stores, `actions/`,
  integration hooks, and private containers.
- **External consumers**: other features importing these components, so shared
  exports stay context-free.
- **State ownership**: where server, route, local feature, global, DOM
  integration, and view-only state live, and where known spread state remains.
- **Performance and stability boundaries**: each high-frequency or externally
  unstable interaction (scroll, selection, hover, expansion, filters, saved
  views, columns, drawers, peek, keyboard navigation, translation, resize) and
  which boundary is allowed to update for it.
- **Migration state**: "Improved in current shape", "Still spread", and "Next
  slice" (one or two atomic slices). If the feature is mid-migration, say so;
  do not present it as the final pattern.
- **Development context**: skills, migration notes, or docs to read before
  extending the feature.
