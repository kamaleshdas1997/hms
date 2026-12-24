import { setTemporaryPassword } from "../src/server/accounts";
import { recordAudit } from "../src/server/audit";
import { emailSchema } from "../src/shared/validation";
import { runScript, withAdminDb } from "./admin-db";

// For lost temporary passwords, until reset by email exists (#5).
runScript(async () => {
  const email = emailSchema.safeParse(process.argv[2] ?? "");
  if (!email.success) {
    throw new Error(
      `${email.error.issues[0]!.message}\nUsage: npm run user:reset-password -- person@example.com`,
    );
  }
  await withAdminDb(async (db) => {
    const user = await db.user.findUnique({ where: { email: email.data } });
    if (!user) throw new Error("No account uses this email.");
    // First, so that a half-finished reset leaves the person with less access, not more.
    await db.$transaction(async (tx) => {
      await tx.user.update({ where: { id: user.id }, data: { mustChangePassword: true } });
      await tx.session.deleteMany({ where: { userId: user.id } });
      await recordAudit(tx, {
        actorId: null,
        action: "password.reset_by_command",
        entityType: "user",
        entityId: user.id,
      });
    });
    const password = await setTemporaryPassword(user.id);
    console.log(`Temporary password for ${email.data} (shown once): ${password}`);
  });
});
