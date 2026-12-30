-- Run only after all workers that read or refresh the Stripe snapshot have drained.
DROP TABLE IF EXISTS "billing_meter_backups";
