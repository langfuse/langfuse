-- The edit dialog used to save all four capability switches, so a model nobody
-- decided anything for was stored with every capability false. A missing
-- capability now means "unknown" and an explicit false means "not supported",
-- so reset exactly that shape to unknown. Models with any capability true, or
-- any other mix, are left alone: their false values may be deliberate.
UPDATE "registry_models"
SET "capabilities" = '{}'::jsonb
WHERE "capabilities" = '{"tools": false, "vision": false, "jsonMode": false, "reasoning": false}'::jsonb;
