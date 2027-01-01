// Makes a super user's login: `npm run user:create-super`. Prints a temporary password once. Do not run it in CI logs that anyone can read.
//
//   npm run user:create-super
//     The app owner: always admin@hms.com with the same id in every environment (src/shared/super-admin.ts). Their row in hms.users comes
//     from the migration, so run `npm run db:migrate` first; this makes the login in Supabase Auth with the same id.
//
//   npm run user:create-super -- someone@example.com "Their Name"
//     Another super user, with a new id: the login and the row are both made here. The browser tests use this for their own super users.
import { setTemporaryPassword, withNewAccount } from "../src/server/accounts";
import { users } from "../src/server/schema";
import { createSuperAdminLogin } from "../src/server/super-admin";
import { SUPER_ADMIN } from "../src/shared/super-admin";
import { newPersonSchema } from "../src/shared/validation";
import { runScript, withAdminDb } from "./admin-db";

runScript(async () => {
  const [email, ...nameParts] = process.argv.slice(2);

  if (email) {
    const person = newPersonSchema.safeParse({ email, name: nameParts.join(" ") });
    if (!person.success) {
      throw new Error(`${person.error.issues[0]!.message}\nUsage: npm run user:create-super -- you@example.com "Your Name"`);
    }
    const taken = "This email already has an account. Nothing was changed.";
    await withNewAccount(person.data.email, taken, async ({ userId, temporaryPassword }) => {
      await withAdminDb((db) => db.insert(users).values({ id: userId, ...person.data, isSuperUser: true }));
      console.log(`Super user created: ${person.data.email}`);
      console.log(`Temporary password (shown once): ${temporaryPassword}`);
    });
    return;
  }

  const row = await withAdminDb(async (_db, pool) => (await pool.query("select id from hms.users where id = $1 and email = $2 and is_super_user", [SUPER_ADMIN.id, SUPER_ADMIN.email])).rows[0]);
  if (!row) throw new Error("The super user's row is not in hms.users. Run `npm run db:migrate` first.");
  if (!(await createSuperAdminLogin())) throw new Error(`${SUPER_ADMIN.email} already has a login in Supabase Auth. Nothing was changed. To set a new password, run: npm run user:reset-password -- ${SUPER_ADMIN.email}`);
  const password = await setTemporaryPassword(SUPER_ADMIN.id);
  console.log(`Super user login created: ${SUPER_ADMIN.email} (id ${SUPER_ADMIN.id})`);
  console.log(`Temporary password (shown once): ${password}`);
});
