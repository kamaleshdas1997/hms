-- Undoes the first migration. This erases every hotel, person and audit entry, so
-- take a backup first. Logins in Supabase Auth are not removed.
--
-- The schema itself stays, because Prisma keeps its migration history in it. The
-- hms_app role stays too, because it is shared by all databases on the server.
drop table hms.audit_log, hms.sessions, hms.subscriptions, hms.role_permissions,
  hms.hotel_members, hms.hotels, hms.users, hms.default_role_permissions,
  hms.permissions, hms.plans;
drop function hms.auth_find_user_id(text), hms.auth_use_session(uuid, uuid, integer),
  hms.app_works_in_current_hotel(uuid), hms.app_can_access(uuid),
  hms.app_has_permission(text), hms.app_hotel_role(), hms.app_is_super(),
  hms.app_hotel_id(), hms.app_user_id();
drop type hms.hotel_role, hms.hotel_status;
revoke usage on schema hms from hms_app;
