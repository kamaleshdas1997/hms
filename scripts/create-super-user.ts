import { withNewAccount } from "../src/server/accounts";
import { newPersonSchema } from "../src/shared/validation";
import { runScript, withAdminDb } from "./admin-db";

runScript(async () => {
  const [email, ...nameParts] = process.argv.slice(2);
  const person = newPersonSchema.safeParse({ email, name: nameParts.join(" ") });
  if (!person.success) {
    throw new Error(
      `${person.error.issues[0]!.message}\nUsage: npm run user:create-super -- you@example.com "Your Name"`,
    );
  }
  const taken = "This email already has an account. Nothing was changed.";
  await withNewAccount(person.data.email, taken, async ({ userId, temporaryPassword }) => {
    await withAdminDb((db) =>
      db.user.create({ data: { id: userId, ...person.data, isSuperUser: true } }),
    );
    console.log(`Super user created: ${person.data.email}`);
    console.log(`Temporary password (shown once): ${temporaryPassword}`);
  });
});
