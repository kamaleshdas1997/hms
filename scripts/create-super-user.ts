// Makes the app owner's login: `npm run user:create-super`. The app owner is always admin@hms.com with the same id in every environment
// (src/shared/super-admin.ts); their row in hms.users comes from the migration, so run `npm run db:migrate` first.
// Prints a temporary password once. Do not run it in CI: the password would end up in a public log.
import { setTemporaryPassword } from "../src/server/accounts";
import { createSuperAdminLogin } from "../src/server/super-admin";
import { SUPER_ADMIN } from "../src/shared/super-admin";
import { runScript, withAdminDb } from "./admin-db";

runScript(async () => {
  const row = await withAdminDb(async (_db, pool) => (await pool.query("select id from hms.users where id = $1 and email = $2 and is_super_user", [SUPER_ADMIN.id, SUPER_ADMIN.email])).rows[0]);
  if (!row) throw new Error("The super user's row is not in hms.users. Run `npm run db:migrate` first.");
  if (!(await createSuperAdminLogin())) throw new Error(`${SUPER_ADMIN.email} already has a login in Supabase Auth. Nothing was changed. To set a new password, run: npm run user:reset-password -- ${SUPER_ADMIN.email}`);
  const password = await setTemporaryPassword(SUPER_ADMIN.id);
  console.log(`Super user login created: ${SUPER_ADMIN.email} (id ${SUPER_ADMIN.id})`);
  console.log(`Temporary password (shown once): ${password}`);
});
