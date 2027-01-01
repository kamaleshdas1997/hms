// The tables of the `hms` schema: the platform, the plans and settings, and the records shared by every hotel (the audit log, devices and
// the data version). First written by `drizzle-kit pull` from the database, then adjusted by hand: timestamps are `Date`, a day is text.
// A test (tests/drizzle-schema.test.ts) compares every table here with the real database.
import { pgSchema, timestamp, text, integer, pgPolicy, check, uniqueIndex, uuid, boolean, index, foreignKey, jsonb, bigint, date, primaryKey } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

export const hms = pgSchema("hms");

export const hotelRole = hms.enum("hotel_role", ['owner', 'manager'])

export const hotelStatus = hms.enum("hotel_status", ['active', 'suspended', 'provisioning'])
export type HotelStatus = (typeof hotelStatus.enumValues)[number]

export const plans = hms.table("plans", {
	code: text().primaryKey().notNull(),
	name: text().notNull(),
	pricePaise: integer("price_paise"),
	trialDays: integer("trial_days"),
	roomLimit: integer("room_limit"),
	staffLimit: integer("staff_limit"),
	reportMonths: integer("report_months"),
	sortOrder: integer("sort_order").notNull(),
	features: text().array().default(["RAY"]).notNull(),
	graceDays: integer("grace_days").default(7).notNull(),
}, (table) => [
	pgPolicy("plans_read", { as: "permissive", for: "select", to: ["public"], using: sql`true` }),
	pgPolicy("plans_change", { as: "permissive", for: "update", to: ["public"] }),
	check("plans_features", sql`features <@ ARRAY['csv_export'::text, 'audit_history'::text]`),
	check("plans_grace_days", sql`(grace_days >= 0) AND (grace_days <= 90)`),
	check("plans_name", sql`(length(btrim(name)) >= 1) AND (length(btrim(name)) <= 40)`),
	check("plans_price_paise_check", sql`price_paise >= 0`),
	check("plans_report_months_check", sql`report_months > 0`),
	check("plans_room_limit_check", sql`room_limit > 0`),
	check("plans_staff_limit_check", sql`staff_limit > 0`),
	check("plans_trial_days_check", sql`trial_days > 0`),
]);

export const permissions = hms.table("permissions", {
	code: text().primaryKey().notNull(),
}, (table) => [
	pgPolicy("permissions_read", { as: "permissive", for: "select", to: ["public"], using: sql`true` }),
]);

export const users = hms.table("users", {
	id: uuid().primaryKey().notNull(),
	email: text().notNull(),
	name: text().notNull(),
	isSuperUser: boolean("is_super_user").default(false).notNull(),
	mustChangePassword: boolean("must_change_password").default(true).notNull(),
	createdAt: timestamp("created_at", { precision: 6, withTimezone: true, mode: 'date' }).default(sql`CURRENT_TIMESTAMP`).notNull(),
}, (table) => [
	uniqueIndex("users_email_key").using("btree", table.email.asc().nullsLast().op("text_ops")),
	pgPolicy("users_read", { as: "permissive", for: "select", to: ["public"], using: sql`((id = hms.app_user_id()) OR hms.app_is_super() OR hms.app_works_in_current_hotel(id))` }),
	pgPolicy("users_add", { as: "permissive", for: "insert", to: ["public"] }),
	pgPolicy("users_change_self", { as: "permissive", for: "update", to: ["public"] }),
	check("users_email_check", sql`email = lower(email)`),
]);

export const sessions = hms.table("sessions", {
	id: uuid().primaryKey().notNull(),
	userId: uuid("user_id").notNull(),
	hotelId: uuid("hotel_id"),
	createdAt: timestamp("created_at", { precision: 6, withTimezone: true, mode: 'date' }).default(sql`CURRENT_TIMESTAMP`).notNull(),
	lastSeenAt: timestamp("last_seen_at", { precision: 6, withTimezone: true, mode: 'date' }).default(sql`CURRENT_TIMESTAMP`).notNull(),
	supportReason: text("support_reason"),
	supportStartedAt: timestamp("support_started_at", { precision: 6, withTimezone: true, mode: 'date' }),
}, (table) => [
	index("sessions_user_id_idx").using("btree", table.userId.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.hotelId],
			foreignColumns: [hotels.id],
			name: "sessions_hotel_id_fkey"
		}).onUpdate("cascade").onDelete("set null"),
	foreignKey({
			columns: [table.userId],
			foreignColumns: [users.id],
			name: "sessions_user_id_fkey"
		}).onUpdate("cascade").onDelete("restrict"),
	pgPolicy("sessions_own", { as: "permissive", for: "all", to: ["public"], using: sql`(user_id = hms.app_user_id())` }),
]);

export const securitySettings = hms.table("security_settings", {
	id: boolean().default(true).primaryKey().notNull(),
	maxFailedLogins: integer("max_failed_logins").default(5).notNull(),
	lockoutMinutes: integer("lockout_minutes").default(15).notNull(),
}, (table) => [
	check("security_settings_lockout_minutes_check", sql`lockout_minutes >= 1`),
	check("security_settings_max_failed_logins_check", sql`max_failed_logins >= 1`),
	check("security_settings_one_row", sql`CHECK (id)`),
]);

export const loginAttempts = hms.table("login_attempts", {
	userId: uuid("user_id").primaryKey().notNull(),
	failedCount: integer("failed_count").default(0).notNull(),
	lastFailedAt: timestamp("last_failed_at", { precision: 6, withTimezone: true, mode: 'date' }),
	lockedUntil: timestamp("locked_until", { precision: 6, withTimezone: true, mode: 'date' }),
	lockedPasswordHash: text("locked_password_hash"),
});

export const auditLog = hms.table("audit_log", {
	id: uuid().primaryKey().notNull(),
	hotelId: uuid("hotel_id"),
	actorUserId: uuid("actor_user_id"),
	action: text().notNull(),
	entityType: text("entity_type").notNull(),
	entityId: text("entity_id"),
	before: jsonb(),
	after: jsonb(),
	createdAt: timestamp("created_at", { precision: 6, withTimezone: true, mode: 'date' }).default(sql`CURRENT_TIMESTAMP`).notNull(),
	support: boolean().default(false).notNull(),
}, (table) => [
	index("audit_log_hotel_id_created_at_idx").using("btree", table.hotelId.asc().nullsLast().op("timestamptz_ops"), table.createdAt.asc().nullsLast().op("timestamptz_ops")),
	foreignKey({
			columns: [table.actorUserId],
			foreignColumns: [users.id],
			name: "audit_log_actor_user_id_fkey"
		}).onUpdate("cascade").onDelete("set null"),
	foreignKey({
			columns: [table.hotelId],
			foreignColumns: [hotels.id],
			name: "audit_log_hotel_id_fkey"
		}).onUpdate("cascade").onDelete("set null"),
	pgPolicy("audit_read", { as: "permissive", for: "select", to: ["public"], using: sql`(hms.app_is_super() OR ((hotel_id = ( SELECT hms.app_hotel_id() AS app_hotel_id)) AND ( SELECT hms.app_access_ok() AS app_access_ok)))` }),
	pgPolicy("audit_add", { as: "permissive", for: "insert", to: ["public"] }),
]);

export const devices = hms.table("devices", {
	id: uuid().primaryKey().notNull(),
	hotelId: uuid("hotel_id").notNull(),
	userId: uuid("user_id").notNull(),
	name: text().notNull(),
	secretHash: text("secret_hash").notNull(),
	registeredAt: timestamp("registered_at", { precision: 6, withTimezone: true, mode: 'date' }).default(sql`CURRENT_TIMESTAMP`).notNull(),
	lastSeenAt: timestamp("last_seen_at", { precision: 6, withTimezone: true, mode: 'date' }).default(sql`CURRENT_TIMESTAMP`).notNull(),
	removedAt: timestamp("removed_at", { precision: 6, withTimezone: true, mode: 'date' }),
	removedBy: uuid("removed_by"),
	billSeries: text("bill_series"),
}, (table) => [
	uniqueIndex("devices_bill_series_key").using("btree", table.hotelId.asc().nullsLast().op("text_ops"), table.billSeries.asc().nullsLast().op("text_ops")).where(sql`(bill_series IS NOT NULL)`),
	index("devices_hotel_id_idx").using("btree", table.hotelId.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.hotelId],
			foreignColumns: [hotels.id],
			name: "devices_hotel_id_fkey"
		}).onUpdate("cascade").onDelete("restrict"),
	foreignKey({
			columns: [table.removedBy],
			foreignColumns: [users.id],
			name: "devices_removed_by_fkey"
		}).onUpdate("cascade").onDelete("set null"),
	foreignKey({
			columns: [table.userId],
			foreignColumns: [users.id],
			name: "devices_user_id_fkey"
		}).onUpdate("cascade").onDelete("restrict"),
	pgPolicy("devices_read", { as: "permissive", for: "select", to: ["public"], using: sql`((hotel_id = ( SELECT hms.app_hotel_id() AS app_hotel_id)) AND ( SELECT hms.app_access_ok() AS app_access_ok) AND ((user_id = hms.app_user_id()) OR (hms.app_hotel_role() = 'owner'::hms.hotel_role) OR hms.app_is_super()))` }),
	pgPolicy("devices_add", { as: "permissive", for: "insert", to: ["public"] }),
	pgPolicy("devices_change", { as: "permissive", for: "update", to: ["public"] }),
]);

export const gstRule = hms.table("gst_rule", {
	id: boolean().default(true).primaryKey().notNull(),
	// You can use { mode: "bigint" } if numbers are exceeding js number limitations
	thresholdPaise: bigint("threshold_paise", { mode: "number" }).notNull(),
	belowBracketId: uuid("below_bracket_id").notNull(),
	aboveBracketId: uuid("above_bracket_id").notNull(),
	updatedAt: timestamp("updated_at", { precision: 6, withTimezone: true, mode: 'date' }).default(sql`CURRENT_TIMESTAMP`).notNull(),
}, (table) => [
	foreignKey({
			columns: [table.aboveBracketId],
			foreignColumns: [gstBrackets.id],
			name: "gst_rule_above_bracket_id_fkey"
		}).onUpdate("cascade").onDelete("restrict"),
	foreignKey({
			columns: [table.belowBracketId],
			foreignColumns: [gstBrackets.id],
			name: "gst_rule_below_bracket_id_fkey"
		}).onUpdate("cascade").onDelete("restrict"),
	pgPolicy("gst_rule_read", { as: "permissive", for: "select", to: ["public"], using: sql`true` }),
	pgPolicy("gst_rule_change", { as: "permissive", for: "update", to: ["public"] }),
	check("gst_rule_single", sql`CHECK (id)`),
	check("gst_rule_threshold", sql`threshold_paise >= 0`),
]);

export const gstBrackets = hms.table("gst_brackets", {
	id: uuid().primaryKey().notNull(),
	name: text().notNull(),
	retiredAt: timestamp("retired_at", { precision: 6, withTimezone: true, mode: 'date' }),
	createdAt: timestamp("created_at", { precision: 6, withTimezone: true, mode: 'date' }).default(sql`CURRENT_TIMESTAMP`).notNull(),
}, (table) => [
	uniqueIndex("gst_brackets_name_key").using("btree", table.name.asc().nullsLast().op("text_ops")),
	pgPolicy("gst_brackets_read", { as: "permissive", for: "select", to: ["public"], using: sql`true` }),
	pgPolicy("gst_brackets_add", { as: "permissive", for: "insert", to: ["public"] }),
	pgPolicy("gst_brackets_change", { as: "permissive", for: "update", to: ["public"] }),
]);

export const gstRates = hms.table("gst_rates", {
	id: uuid().primaryKey().notNull(),
	bracketId: uuid("bracket_id").notNull(),
	rateBp: integer("rate_bp").notNull(),
	effectiveFrom: date("effective_from").notNull(),
	createdAt: timestamp("created_at", { precision: 6, withTimezone: true, mode: 'date' }).default(sql`CURRENT_TIMESTAMP`).notNull(),
}, (table) => [
	uniqueIndex("gst_rates_bracket_id_effective_from_key").using("btree", table.bracketId.asc().nullsLast().op("date_ops"), table.effectiveFrom.asc().nullsLast().op("date_ops")),
	foreignKey({
			columns: [table.bracketId],
			foreignColumns: [gstBrackets.id],
			name: "gst_rates_bracket_id_fkey"
		}).onUpdate("cascade").onDelete("restrict"),
	pgPolicy("gst_rates_read", { as: "permissive", for: "select", to: ["public"], using: sql`true` }),
	pgPolicy("gst_rates_add", { as: "permissive", for: "insert", to: ["public"] }),
	check("gst_rates_range", sql`(rate_bp >= 0) AND (rate_bp <= 10000)`),
]);

export const hotels = hms.table("hotels", {
	id: uuid().primaryKey().notNull(),
	name: text().notNull(),
	timeZone: text("time_zone").default('Asia/Kolkata').notNull(),
	status: hotelStatus().default('active').notNull(),
	createdAt: timestamp("created_at", { precision: 6, withTimezone: true, mode: 'date' }).default(sql`CURRENT_TIMESTAMP`).notNull(),
	deletedAt: timestamp("deleted_at", { precision: 6, withTimezone: true, mode: 'date' }),
	address: text(),
	state: text(),
	gstin: text(),
	website: text(),
	contactEmail: text("contact_email"),
	currency: text().default('INR').notNull(),
	checkInTime: text("check_in_time").default('14:00').notNull(),
	checkOutTime: text("check_out_time").default('11:00').notNull(),
	gstRegistered: boolean("gst_registered").default(false).notNull(),
	pricesIncludeGst: boolean("prices_include_gst").default(false).notNull(),
	nextBillSeries: integer("next_bill_series").default(1).notNull(),
	/** The schema that holds this hotel's own tables (rooms, bookings, guests, money). Typed by the app owner when the hotel is made, lowercase, and never changed. */
	schemaName: text("schema_name").notNull(),
}, (table) => [
	pgPolicy("hotels_read", { as: "permissive", for: "select", to: ["public"], using: sql`(hms.app_is_super() OR (EXISTS ( SELECT 1
   FROM hms.hotel_members m
  WHERE ((m.hotel_id = hotels.id) AND (m.user_id = hms.app_user_id()) AND (m.removed_at IS NULL)))))` }),
	pgPolicy("hotels_add", { as: "permissive", for: "insert", to: ["public"] }),
	pgPolicy("hotels_change", { as: "permissive", for: "update", to: ["public"] }),
	pgPolicy("hotels_edit_profile", { as: "permissive", for: "update", to: ["public"] }),
	check("hotels_currency", sql`currency ~ '^[A-Z]{3}$'::text`),
	check("hotels_gstin_format", sql`(gstin IS NULL) OR (gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$'::text)`),
	check("hotels_gstin_when_registered", sql`(NOT gst_registered) OR (gstin IS NOT NULL)`),
	check("hotels_schema_name_format", sql`(schema_name ~ '^[a-z][a-z0-9_]{2,39}$'::text) AND (schema_name !~ '^(pg_|hms_)'::text) AND (schema_name <> ALL (ARRAY['hms'::text, 'public'::text]))`),
	check("hotels_times", sql`(check_in_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'::text) AND (check_out_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'::text)`),
]);

export const mfaRecoveryCodes = hms.table("mfa_recovery_codes", {
	id: uuid().primaryKey().notNull(),
	userId: uuid("user_id").notNull(),
	codeHash: text("code_hash").notNull(),
	usedAt: timestamp("used_at", { precision: 6, withTimezone: true, mode: 'date' }),
	createdAt: timestamp("created_at", { precision: 6, withTimezone: true, mode: 'date' }).default(sql`CURRENT_TIMESTAMP`).notNull(),
}, (table) => [
	index("mfa_recovery_codes_user_id_idx").using("btree", table.userId.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.userId],
			foreignColumns: [users.id],
			name: "mfa_recovery_codes_user_id_fkey"
		}).onUpdate("cascade").onDelete("restrict"),
	pgPolicy("mfa_codes_own", { as: "permissive", for: "all", to: ["public"], using: sql`(user_id = hms.app_user_id())`, withCheck: sql`(user_id = hms.app_user_id())`  }),
]);

export const subscriptions = hms.table("subscriptions", {
	hotelId: uuid("hotel_id").primaryKey().notNull(),
	planCode: text("plan_code").notNull(),
	startedAt: timestamp("started_at", { precision: 6, withTimezone: true, mode: 'date' }).default(sql`CURRENT_TIMESTAMP`).notNull(),
	trialEndsAt: timestamp("trial_ends_at", { precision: 6, withTimezone: true, mode: 'date' }),
	endsAt: timestamp("ends_at", { precision: 6, withTimezone: true, mode: 'date' }),
	priceOverridePaise: integer("price_override_paise"),
	reportMonthsOverride: integer("report_months_override"),
	roomLimitOverride: integer("room_limit_override"),
	staffLimitOverride: integer("staff_limit_override"),
}, (table) => [
	foreignKey({
			columns: [table.hotelId],
			foreignColumns: [hotels.id],
			name: "subscriptions_hotel_id_fkey"
		}).onUpdate("cascade").onDelete("restrict"),
	foreignKey({
			columns: [table.planCode],
			foreignColumns: [plans.code],
			name: "subscriptions_plan_code_fkey"
		}).onUpdate("cascade").onDelete("restrict"),
	pgPolicy("subscriptions_read", { as: "permissive", for: "select", to: ["public"], using: sql`(hms.app_is_super() OR ((hotel_id = ( SELECT hms.app_hotel_id() AS app_hotel_id)) AND ( SELECT hms.app_access_ok() AS app_access_ok)))` }),
	pgPolicy("subscriptions_add", { as: "permissive", for: "insert", to: ["public"] }),
	pgPolicy("subscriptions_change", { as: "permissive", for: "update", to: ["public"] }),
	check("subscriptions_end", sql`(ends_at IS NULL) OR (ends_at > started_at)`),
	check("subscriptions_overrides", sql`(price_override_paise >= 0) AND (room_limit_override > 0) AND (staff_limit_override > 0) AND (report_months_override > 0)`),
]);

export const retentionSettings = hms.table("retention_settings", {
	id: boolean().default(true).primaryKey().notNull(),
	photoRetentionDays: integer("photo_retention_days"),
	updatedBy: uuid("updated_by"),
	updatedAt: timestamp("updated_at", { precision: 6, withTimezone: true, mode: 'date' }).default(sql`CURRENT_TIMESTAMP`).notNull(),
}, (table) => [
	pgPolicy("retention_settings_read", { as: "permissive", for: "select", to: ["public"], using: sql`true` }),
	pgPolicy("retention_settings_change", { as: "permissive", for: "update", to: ["public"] }),
	check("retention_settings_days", sql`(photo_retention_days IS NULL) OR ((photo_retention_days >= 1) AND (photo_retention_days <= 3650))`),
	check("retention_settings_one_row", sql`CHECK (id)`),
]);

export const subscriptionChanges = hms.table("subscription_changes", {
	id: uuid().primaryKey().notNull(),
	hotelId: uuid("hotel_id").notNull(),
	planCode: text("plan_code").notNull(),
	startsOn: date("starts_on").notNull(),
	endsOn: date("ends_on"),
	terms: jsonb().notNull(),
	note: text().default('').notNull(),
	changedBy: uuid("changed_by").notNull(),
	changedAt: timestamp("changed_at", { precision: 6, withTimezone: true, mode: 'date' }).default(sql`CURRENT_TIMESTAMP`).notNull(),
}, (table) => [
	index("subscription_changes_hotel_id_changed_at_idx").using("btree", table.hotelId.asc().nullsLast().op("timestamptz_ops"), table.changedAt.asc().nullsLast().op("timestamptz_ops")),
	foreignKey({
			columns: [table.hotelId],
			foreignColumns: [hotels.id],
			name: "subscription_changes_hotel_id_fkey"
		}).onUpdate("cascade").onDelete("restrict"),
	foreignKey({
			columns: [table.planCode],
			foreignColumns: [plans.code],
			name: "subscription_changes_plan_code_fkey"
		}).onUpdate("cascade").onDelete("restrict"),
	pgPolicy("subscription_changes_read", { as: "permissive", for: "select", to: ["public"], using: sql`(hms.app_is_super() OR (hms.app_can_access(hotel_id) AND hms.app_has_permission('report.view'::text)))` }),
	pgPolicy("subscription_changes_add", { as: "permissive", for: "insert", to: ["public"] }),
	check("subscription_changes_dates", sql`(ends_on IS NULL) OR (ends_on >= starts_on)`),
]);

export const invoices = hms.table("invoices", {
	id: uuid().primaryKey().notNull(),
	hotelId: uuid("hotel_id").notNull(),
	planCode: text("plan_code").notNull(),
	periodStart: date("period_start").notNull(),
	periodEnd: date("period_end").notNull(),
	amountPaise: integer("amount_paise").notNull(),
	status: text().default('due').notNull(),
	paidOn: date("paid_on"),
	paidNote: text("paid_note").default('').notNull(),
	gateway: text(),
	gatewayRef: text("gateway_ref"),
	createdBy: uuid("created_by").notNull(),
	createdAt: timestamp("created_at", { precision: 6, withTimezone: true, mode: 'date' }).default(sql`CURRENT_TIMESTAMP`).notNull(),
	updatedAt: timestamp("updated_at", { precision: 6, withTimezone: true, mode: 'date' }).default(sql`CURRENT_TIMESTAMP`).notNull(),
}, (table) => [
	index("invoices_hotel_id_period_start_idx").using("btree", table.hotelId.asc().nullsLast().op("date_ops"), table.periodStart.asc().nullsLast().op("date_ops")),
	foreignKey({
			columns: [table.hotelId],
			foreignColumns: [hotels.id],
			name: "invoices_hotel_id_fkey"
		}).onUpdate("cascade").onDelete("restrict"),
	foreignKey({
			columns: [table.planCode],
			foreignColumns: [plans.code],
			name: "invoices_plan_code_fkey"
		}).onUpdate("cascade").onDelete("restrict"),
	pgPolicy("invoices_read", { as: "permissive", for: "select", to: ["public"], using: sql`(hms.app_is_super() OR (hms.app_can_access(hotel_id) AND hms.app_has_permission('report.view'::text)))` }),
	pgPolicy("invoices_add", { as: "permissive", for: "insert", to: ["public"] }),
	pgPolicy("invoices_change", { as: "permissive", for: "update", to: ["public"] }),
	check("invoices_amount", sql`amount_paise >= 0`),
	check("invoices_paid", sql`(status = 'paid'::text) = (paid_on IS NOT NULL)`),
	check("invoices_period", sql`period_end >= period_start`),
	check("invoices_status", sql`status = ANY (ARRAY['due'::text, 'paid'::text, 'void'::text])`),
]);

export const hotelDataVersions = hms.table("hotel_data_versions", {
	hotelId: uuid("hotel_id").primaryKey().notNull(),
	// You can use { mode: "bigint" } if numbers are exceeding js number limitations
	version: bigint({ mode: "number" }).default(0).notNull(),
	updatedAt: timestamp("updated_at", { precision: 6, withTimezone: true, mode: 'date' }).default(sql`CURRENT_TIMESTAMP`).notNull(),
}, (table) => [
	foreignKey({
			columns: [table.hotelId],
			foreignColumns: [hotels.id],
			name: "hotel_data_versions_hotel_id_fkey"
		}).onUpdate("cascade").onDelete("restrict"),
	pgPolicy("hotel_data_versions_read", { as: "permissive", for: "select", to: ["public"], using: sql`hms.app_can_access(hotel_id)` }),
]);

export const appSettings = hms.table("app_settings", {
	id: boolean().default(true).primaryKey().notNull(),
	name: text().default('Hotel management').notNull(),
	email: text(),
	gstin: text(),
	address: text(),
	phone: text(),
	logo: text(),
	updatedBy: uuid("updated_by"),
	updatedAt: timestamp("updated_at", { precision: 6, withTimezone: true, mode: 'date' }).default(sql`CURRENT_TIMESTAMP`).notNull(),
}, (table) => [
	pgPolicy("app_settings_read", { as: "permissive", for: "select", to: ["public"], using: sql`true` }),
	pgPolicy("app_settings_change", { as: "permissive", for: "update", to: ["public"] }),
	check("app_settings_gstin", sql`(gstin IS NULL) OR (gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$'::text)`),
	check("app_settings_logo", sql`(logo IS NULL) OR ((length(logo) <= 200000) AND (logo ~ '^data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$'::text))`),
	check("app_settings_name", sql`(length(btrim(name)) >= 1) AND (length(btrim(name)) <= 80)`),
	check("app_settings_one_row", sql`CHECK (id)`),
]);

export const hotelStorage = hms.table("hotel_storage", {
	hotelId: uuid("hotel_id").primaryKey().notNull(),
	provider: text().default('supabase').notNull(),
	googleEmail: text("google_email"),
	folderId: text("folder_id"),
	refreshTokenEnc: text("refresh_token_enc"),
	connectedAt: timestamp("connected_at", { precision: 6, withTimezone: true, mode: 'date' }),
	connectedBy: uuid("connected_by"),
	updatedBy: uuid("updated_by"),
	updatedAt: timestamp("updated_at", { precision: 6, withTimezone: true, mode: 'date' }).default(sql`CURRENT_TIMESTAMP`).notNull(),
}, (table) => [
	foreignKey({
			columns: [table.hotelId],
			foreignColumns: [hotels.id],
			name: "hotel_storage_hotel_id_fkey"
		}).onUpdate("cascade").onDelete("restrict"),
	pgPolicy("hotel_storage_read", { as: "permissive", for: "select", to: ["public"], using: sql`(hms.app_is_super() OR hms.app_can_access(hotel_id))` }),
	pgPolicy("hotel_storage_add", { as: "permissive", for: "insert", to: ["public"] }),
	pgPolicy("hotel_storage_change", { as: "permissive", for: "update", to: ["public"] }),
	check("hotel_storage_connection", sql`((folder_id IS NULL) AND (refresh_token_enc IS NULL) AND (google_email IS NULL) AND (connected_at IS NULL)) OR ((folder_id IS NOT NULL) AND (refresh_token_enc IS NOT NULL) AND (google_email IS NOT NULL) AND (connected_at IS NOT NULL))`),
	check("hotel_storage_provider", sql`provider = ANY (ARRAY['supabase'::text, 'google_drive'::text])`),
]);

export const defaultRolePermissions = hms.table("default_role_permissions", {
	role: hotelRole().notNull(),
	permission: text().notNull(),
}, (table) => [
	foreignKey({
			columns: [table.permission],
			foreignColumns: [permissions.code],
			name: "default_role_permissions_permission_fkey"
		}).onUpdate("cascade").onDelete("restrict"),
	primaryKey({ columns: [table.role, table.permission], name: "default_role_permissions_pkey"}),
	pgPolicy("defaults_read", { as: "permissive", for: "select", to: ["public"], using: sql`true` }),
	pgPolicy("defaults_add", { as: "permissive", for: "insert", to: ["public"] }),
	pgPolicy("defaults_remove", { as: "permissive", for: "delete", to: ["public"] }),
	check("reports_are_owner_only", sql`(role = 'owner'::hms.hotel_role) OR (permission <> 'report.view'::text)`),
]);

export const rolePermissions = hms.table("role_permissions", {
	hotelId: uuid("hotel_id").notNull(),
	role: hotelRole().notNull(),
	permission: text().notNull(),
}, (table) => [
	foreignKey({
			columns: [table.hotelId],
			foreignColumns: [hotels.id],
			name: "role_permissions_hotel_id_fkey"
		}).onUpdate("cascade").onDelete("restrict"),
	foreignKey({
			columns: [table.permission],
			foreignColumns: [permissions.code],
			name: "role_permissions_permission_fkey"
		}).onUpdate("cascade").onDelete("restrict"),
	primaryKey({ columns: [table.hotelId, table.role, table.permission], name: "role_permissions_pkey"}),
	pgPolicy("role_permissions_read", { as: "permissive", for: "select", to: ["public"], using: sql`((hotel_id = ( SELECT hms.app_hotel_id() AS app_hotel_id)) AND ( SELECT hms.app_access_ok() AS app_access_ok))` }),
	pgPolicy("role_permissions_add", { as: "permissive", for: "insert", to: ["public"] }),
	pgPolicy("role_permissions_remove", { as: "permissive", for: "delete", to: ["public"] }),
	check("reports_are_owner_only", sql`(role = 'owner'::hms.hotel_role) OR (permission <> 'report.view'::text)`),
]);

/** Which migration has been applied to which schema: "hms" for the platform, a hotel's schema for its own tables. Written by the migration runner alone. */
export const schemaMigrations = hms.table("schema_migrations", {
	schemaName: text("schema_name").notNull(),
	name: text().notNull(),
	checksum: text().notNull(),
	appliedAt: timestamp("applied_at", { precision: 6, withTimezone: true, mode: 'date' }).default(sql`CURRENT_TIMESTAMP`).notNull(),
	appVersion: text("app_version"),
}, (table) => [
	primaryKey({ columns: [table.schemaName, table.name], name: "schema_migrations_pkey"}),
]);

export const rateLimits = hms.table("rate_limits", {
	key: text().notNull(),
	windowStart: timestamp("window_start", { precision: 6, withTimezone: true, mode: 'date' }).notNull(),
	count: integer().default(0).notNull(),
}, (table) => [
	primaryKey({ columns: [table.key, table.windowStart], name: "rate_limits_pkey"}),
]);

export const hotelMembers = hms.table("hotel_members", {
	hotelId: uuid("hotel_id").notNull(),
	userId: uuid("user_id").notNull(),
	role: hotelRole().notNull(),
	createdAt: timestamp("created_at", { precision: 6, withTimezone: true, mode: 'date' }).default(sql`CURRENT_TIMESTAMP`).notNull(),
	removedAt: timestamp("removed_at", { precision: 6, withTimezone: true, mode: 'date' }),
}, (table) => [
	index("hotel_members_user_id_idx").using("btree", table.userId.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.hotelId],
			foreignColumns: [hotels.id],
			name: "hotel_members_hotel_id_fkey"
		}).onUpdate("cascade").onDelete("restrict"),
	foreignKey({
			columns: [table.userId],
			foreignColumns: [users.id],
			name: "hotel_members_user_id_fkey"
		}).onUpdate("cascade").onDelete("restrict"),
	primaryKey({ columns: [table.hotelId, table.userId], name: "hotel_members_pkey"}),
	pgPolicy("members_read", { as: "permissive", for: "select", to: ["public"], using: sql`((user_id = hms.app_user_id()) OR hms.app_is_super() OR ((hotel_id = ( SELECT hms.app_hotel_id() AS app_hotel_id)) AND ( SELECT hms.app_access_ok() AS app_access_ok)))` }),
	pgPolicy("members_add", { as: "permissive", for: "insert", to: ["public"] }),
	pgPolicy("members_change", { as: "permissive", for: "update", to: ["public"] }),
]);
