-- Same rule as before, written the way Prisma writes it, so that Prisma sees no difference.
ALTER TABLE "hms"."gst_rule" DROP CONSTRAINT "gst_rule_below_fkey", DROP CONSTRAINT "gst_rule_above_fkey";
ALTER TABLE "hms"."gst_rule" ADD CONSTRAINT "gst_rule_below_bracket_id_fkey" FOREIGN KEY ("below_bracket_id") REFERENCES "hms"."gst_brackets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "hms"."gst_rule" ADD CONSTRAINT "gst_rule_above_bracket_id_fkey" FOREIGN KEY ("above_bracket_id") REFERENCES "hms"."gst_brackets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
