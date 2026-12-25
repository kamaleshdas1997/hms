-- Days after a plan ends before the hotel becomes read-only (#52). The super user can change it per plan.
ALTER TABLE "hms"."plans" ADD COLUMN "grace_days" INTEGER NOT NULL DEFAULT 7;
ALTER TABLE "hms"."plans" ADD CONSTRAINT plans_grace_days CHECK (grace_days BETWEEN 0 AND 90);
GRANT UPDATE (grace_days) ON hms.plans TO hms_app;
