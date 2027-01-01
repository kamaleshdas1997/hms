import { randomBytes } from "node:crypto";
import { SUPER_ADMIN } from "@/shared/super-admin";
import { adminAuth } from "./accounts";

/**
 * Makes the app owner's login in Supabase Auth with the fixed id of `SUPER_ADMIN`, so that it matches the row the migration put in
 * `hms.users`. Returns false when that login already exists (nothing is changed then). The row must exist: run `npm run db:migrate` first.
 */
export async function createSuperAdminLogin(password: string = randomBytes(18).toString("base64url")): Promise<boolean> {
  const { error } = await adminAuth().createUser({ id: SUPER_ADMIN.id, email: SUPER_ADMIN.email, password, email_confirm: true });
  if (!error) return true;
  if (error.code === "email_exists" || error.code === "user_already_exists" || error.code === "id_exists") return false;
  throw error;
}
