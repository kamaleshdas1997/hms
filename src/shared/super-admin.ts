/**
 * The app owner (super user). The same id and email in every environment: the row in `hms.users` is made by the migration
 * `drizzle/platform/0001_super_admin.sql`, and the login in Supabase Auth is made with this id by `npm run user:create-super`
 * (or by the dev reset workflow). So the two always match, whichever project they are in.
 * Keep the three values here and in that migration the same.
 */
export const SUPER_ADMIN = {
  id: "e81ce5c4-e2fe-4083-ace0-27ca81a57d82",
  email: "admin@hms.com",
  name: "Super Admin",
} as const;
