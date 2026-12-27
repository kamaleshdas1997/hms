-- Undo of 20261227090000_rate_limits. Apply it as a new migration. The counters hold nothing worth keeping.
DROP FUNCTION "hms"."rate_limit_take"(text, int, int, timestamptz);
DROP TABLE "hms"."rate_limits";
