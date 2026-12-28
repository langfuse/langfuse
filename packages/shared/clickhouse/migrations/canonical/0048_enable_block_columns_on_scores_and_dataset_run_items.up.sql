-- No-op. scores (0003) and dataset_run_items_rmt (0024) set enable_block_number_column and enable_block_offset_column at creation: ClickHouse refuses to change them on an existing table, because existing rows could then share a (_block_number, _block_offset) pair and lightweight updates and deletes would affect more rows than intended.
SELECT 1;
