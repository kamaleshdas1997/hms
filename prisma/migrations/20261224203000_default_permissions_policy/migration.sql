-- The super user decides what a new hotel starts with. Hotels that already exist keep
-- what they have: only "Reset to default" and new hotels read these rows.
create policy defaults_add on hms.default_role_permissions for insert
  with check (hms.app_is_super());
create policy defaults_remove on hms.default_role_permissions for delete
  using (hms.app_is_super());
grant insert, delete on hms.default_role_permissions to hms_app;
