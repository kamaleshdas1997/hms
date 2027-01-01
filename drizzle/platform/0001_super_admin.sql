-- The app owner's row, with the same id in every environment. Their login in Supabase Auth is made with this id by
-- `npm run user:create-super` (see src/shared/super-admin.ts), so the id in auth.users and in hms.users always match.
-- The password is never in a migration: it lives in Supabase Auth only.
insert into hms.users (id, email, name, is_super_user)
values ('e81ce5c4-e2fe-4083-ace0-27ca81a57d82', 'admin@hms.com', 'Super Admin', true)
on conflict (id) do nothing;
