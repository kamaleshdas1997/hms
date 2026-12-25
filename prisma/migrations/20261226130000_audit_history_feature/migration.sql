-- The history of changes is a plan feature (#53): Pro and Enterprise have it.
ALTER TABLE hms.plans DROP CONSTRAINT plans_features;
ALTER TABLE hms.plans ADD CONSTRAINT plans_features CHECK (features <@ array['csv_export', 'audit_history']::text[]);
UPDATE hms.plans SET features = array_append(features, 'audit_history') WHERE code IN ('pro', 'enterprise') AND NOT 'audit_history' = ANY (features);
