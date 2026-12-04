# RFC: Halo Notebooks First Stage

Halo notebooks can be reports you follow as they take shape or interactive applications for one-off and recurring internal workflows. An investigation notebook explains what happened and lets you inspect the evidence. A PII review notebook can queue traces flagged for potential PII and let a reviewer inspect each one inline. A future action could record the reviewer’s decision.

**Example:** Ask Halo to investigate why checkout timeouts spiked after a deploy, then get back to work. Halo runs the investigation in the background and sends you a link when the notebook is ready to review. Open it to see what Halo found, compare latency before and after the deploy, and inspect a representative trace inline. Approve publication to pin the report to a specific revision.

## Data model

```text
Project
└─ Notebook
   └─ Revisions
      ├─ Layout → visible documents and titles
      └─ Documents (stable IDs; versioned with the notebook; properties stored as JSON)
         └─ Blocks (stable IDs; versioned schemas)
```

| Block | Reader use |
| -- | -- |
| `text@1` | Read findings and follow evidence links. |
| `chart@1` | Explore live Metrics V2 trends, comparisons, and headline numbers. |
| `table@1` | Look up saved values or live observations. |
| `embed@1` | Inspect traces and sessions inline. |
| `row@1` | Group related evidence, such as a trace and the findings that reference it. |
| `button@1` | Model a button that runs an action when clicked. The first release supports no actions. |

* **Block links:** Block IDs are unique within a document, including child blocks. A link to a block survives replacing or moving it within that document if its ID stays the same. Moving it to another document changes its address.
* **Older publications:** Readers should still be able to open them. If a block’s schema is unsupported or its data is unavailable, show that state in place and keep the rest of the report readable.

+++ ### Prisma schema

```
model Notebook {
  id              String                   @id @default(cuid())
  projectId       String                   @map("project_id")
  project         Project                  @relation(fields: [projectId], references: [id], onDelete: Cascade)
  title           String
  createdAt       DateTime                 @default(now()) @map("created_at")
  updatedAt       DateTime                 @updatedAt @map("updated_at")
  revisions       NotebookRevision[]

  @@unique([id, projectId])
  @@index([projectId, id])
  @@map("notebooks")
}

model NotebookRevision {
  notebookId       String                     @map("notebook_id")
  notebook         Notebook                   @relation(fields: [notebookId], references: [id], onDelete: Cascade)
  number           Int
  authorId         String?                    @map("author_id")
  editedAt         DateTime?                  @map("edited_at")
  /// Null until published. Application code must treat a published revision and its documents as immutable.
  /// Further edits go into an unpublished revision.
  publishedAt      DateTime?                  @map("published_at")
  layout           Json                       @default("{\"kind\":\"default\"}")
  documents        NotebookRevisionDocument[]

  @@id([notebookId, number])
  @@map("notebook_revisions")
}

model NotebookRevisionDocument {
  notebookId  String                @map("notebook_id")
  revision    Int
  snapshot    NotebookRevision      @relation(fields: [notebookId, revision], references: [notebookId, number], onDelete: Cascade)
  documentId  String                @map("document_id")
  title       String
  properties  Json                  @default("{}")
  jsonl       String

  @@id([notebookId, revision, documentId])
  @@map("notebook_revision_documents")
}
```

+++

## Layout

A notebook is a collection of documents. Each revision stores each document’s content as JSONL and its properties as a JSON object keyed by property name. A layout defines how those documents relate to each other and how they’re rendered together. It’s the same idea as a Notion database view, an Obsidian Base, or a Linear view: the layout gives structure to the collection, and each entry has its own content.

| Layout | Navigation | Entry point |
| -- | -- | -- |
| Simple (`default`) | Single report | `main` |
| Inbox | Document list and detail, with titles and properties such as status or priority | First reachable entry |

Layouts apply at notebook level. Removing an entry from draft navigation does not delete the document, but its draft reader link becomes unavailable. All documents must be reachable before publishing. Pinned versions keep their own navigation.

We’ll launch with simple and inbox layouts. More layouts could follow, such as a Kanban board / swimlane view that groups documents by status.

## Drafts, publication, and links

A working draft saves successful edits immediately. Every edit could create a revision. We may group nearby edits into one revision to keep history readable. Each successful edit still saves immediately. Publishing pins a revision to a numbered version.

Publishing marks an approved revision as published. The revision keeps its existing number: publishing revision 7 gives readers a pinned link to revision 7. Reader history shows published revisions and the current draft, if present.

Application code must keep published revisions and their referenced layout, documents, and property values immutable. Further edits go into an unpublished revision. Live query results and embedded resources still resolve at view time.

Whole-notebook validation returns a fingerprint. Publication must verify that the revision still matches the approved fingerprint. If it has changed, revalidate and request approval again. Publishing an already-published revision returns its existing pinned link. Restore, undo, and publishing an older unpublished revision remain open.

```text
Revision 1 ──────── Revision 2 ───────────── Revision 3 (latest draft)
  initial findings    chart + evidence         updated conclusion
                                              ↑
                                               Published (immutable)
```

Publication does not cache chart results or widget state. Live evidence is resolved when viewed, under the viewer’s permissions and applicable data-access limits, and can change or become unavailable after publication.

### URLs

Paths are relative to `/project/:projectId`:

| Path | Opens |
| -- | -- |
| `/notebooks/123` | Entry document in the latest revision, whether draft or published. |
| `/notebooks/123/issue-12` | That document in the latest revision, if exposed by its layout. |
| `/notebooks/123/issue-12?revision=2` | That document in publication 2, if exposed by that version’s layout. |

## Access and rollout

Please see [Halo Artifacts/Reports/Apps/Notebooks](https://linear.app/clickhouse/project/halo-artifactsreportsappsnotebooks-3a28e254e314/overview#heading-access-and-rollout-e9b4d62c)'s "Access and rollout" section.