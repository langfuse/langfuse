# Multi-query dashboard charts

Each widget contains one visualization. Add series to compare independently filtered populations, or formulas to calculate from their returned aggregates. Use separate widgets for different visualizations, incompatible units, or headline totals. Markdown widgets explain sections of a dashboard.

Click the widget title to rename it. The editor updates its preview as query settings change. Formula edits and legend toggles use data already in memory. Save chart persists the definition; Cancel preserves the saved widget.

Each new series has one aggregate and at most one user-selected breakdown. Add another series for another aggregate. Group by is a single selection: choosing another field replaces the current field, and clearing it removes the breakdown. Existing widgets and templates with multiple aggregates or breakdowns retain them for compatibility; they cannot add more through these controls. Their metrics remain visible and removable, and replacing a saved compound grouping explicitly replaces the whole grouping. This is an authoring simplification, not a new query-engine limit or query batching mechanism.

**Where** uses the shared filter/search composer with a registry derived from the current query view's supported filters. Opening it suggests observed fields and values; metadata values use the existing filter-options requests. Complete conditions apply on selection, Enter or blur. Unfinished text stays local to the composer: the chart continues using applied filters, and saving waits until the draft is applied or discarded. Saved filters that the grammar cannot represent remain visible and removable, and are preserved when other conditions change. The stored `FilterState` and query endpoints are unchanged.

Choose **Add formula** and type a series name to find its metrics. Pick with the mouse or arrow keys and **Enter**. For example, enter `Observations with key / All observations` to chart coverage. A formula's number shows two decimals at most. The input suggests operators and accepts numbers and parentheses. Series shortcuts such as `A / B` also work. Multi-metric series include the metric name, such as `Support · Total cost`.

Unnamed formulas use their expression as the legend label. Renaming a source updates its displayed name without changing stable metric references. Explicit formula names stay as entered. Incomplete formulas remain editable while other series continue to plot. Missing values and zero denominators produce gaps, not fabricated zeros.

`MultiQueryEditor` owns one chart draft. `MultiQueryChart` and the editor share `useMultiQueryWidget` and the result renderer. `SeriesLegend` toggles plotted series and reveals the full list on hover, focus or tap. Reader selections do not change saved settings or formula inputs.

`multiQueryModel` builds up to five ordinary analytics queries. `useMultiQueryResults` schedules each source and reuses cached results. Dashboard dates and filters apply to each source. Saved chart cards defer queries until near the viewport, then remain mounted. These requests are independent; formulas do not introduce new SQL or merge scans.

Chart and Markdown definitions share the whole-widget contract `{ schemaVersion: 1, kind, config }`. A chart's kind is `multiQuery`, with title, description, queries, display and optional formulas in config. Markdown's kind is `markdown`. Breaking contract changes advance the schema version for all new writes; kinds do not have independent versions. Unshipped tabbed rich definitions are not supported.

Legacy Home preset cards still convert explicitly into separate ordinary widgets. The first keeps the original grid slot, with the others packed into new rows immediately below the source row. Following content shifts down, and the grid preserves intentional empty cells. Saved positions are authoritative for all readers: dragging or deleting a widget does not automatically close gaps. Classic widgets without a definition adapt their query fields when opened in the editor. Dashboard placements continue to reference saved widget IDs.
