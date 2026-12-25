-- Replacing a dataset item ends its current version with an UPDATE, leaving a
-- dead row behind. With the default scale factors a large table collects
-- hundreds of thousands of dead rows before autovacuum runs, and reads keep
-- visiting their index entries. Vacuum and analyze after a small fraction of
-- the table changes instead.
ALTER TABLE "dataset_items" SET (
    autovacuum_vacuum_scale_factor = 0.01,
    autovacuum_analyze_scale_factor = 0.005
);
