// The tables of one hotel: rooms, bookings, guests, ID photos, money. They are written without a schema, so that Postgres finds them in
// whichever schema the search path names: `hms` for now, and each hotel's own schema later (see docs/platform-plan.md).
// First written by `drizzle-kit pull`, then adjusted by hand: timestamps are `Date`, a day is text.
import { pgTable, timestamp, text, integer, pgPolicy, check, uniqueIndex, uuid, boolean, index, foreignKey, jsonb, date, smallint, primaryKey } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { gstBrackets, hotels, users } from "./platform";

export const syncChanges = pgTable("sync_changes", {
	id: uuid().primaryKey().notNull(),
	hotelId: uuid("hotel_id").notNull(),
	userId: uuid("user_id").notNull(),
	deviceId: uuid("device_id").notNull(),
	tableName: text("table_name").notNull(),
	recordId: text("record_id").notNull(),
	op: text().notNull(),
	payload: jsonb(),
	deviceTime: timestamp("device_time", { precision: 6, withTimezone: true, mode: 'date' }).notNull(),
	sentAt: timestamp("sent_at", { precision: 6, withTimezone: true, mode: 'date' }).notNull(),
	receivedAt: timestamp("received_at", { precision: 6, withTimezone: true, mode: 'date' }).default(sql`CURRENT_TIMESTAMP`).notNull(),
	status: text().notNull(),
	reason: text(),
	base: jsonb(),
	resolves: uuid(),
	conflicts: jsonb(),
	choices: jsonb(),
	review: text(),
	reviewedBy: uuid("reviewed_by"),
	reviewedAt: timestamp("reviewed_at", { precision: 6, withTimezone: true, mode: 'date' }),
}, (table) => [
	index("sync_changes_hotel_id_received_at_idx").using("btree", table.hotelId.asc().nullsLast().op("timestamptz_ops"), table.receivedAt.asc().nullsLast().op("timestamptz_ops")),
	foreignKey({
			columns: [table.hotelId],
			foreignColumns: [hotels.id],
			name: "sync_changes_hotel_id_fkey"
		}).onUpdate("cascade").onDelete("restrict"),
	foreignKey({
			columns: [table.reviewedBy],
			foreignColumns: [users.id],
			name: "sync_changes_reviewed_by_fkey"
		}).onUpdate("cascade").onDelete("set null"),
	foreignKey({
			columns: [table.userId],
			foreignColumns: [users.id],
			name: "sync_changes_user_id_fkey"
		}).onUpdate("cascade").onDelete("restrict"),
	pgPolicy("sync_read", { as: "permissive", for: "select", to: ["public"], using: sql`((hotel_id = ( SELECT hms.app_hotel_id() AS app_hotel_id)) AND ( SELECT hms.app_access_ok() AS app_access_ok))` }),
	pgPolicy("sync_add", { as: "permissive", for: "insert", to: ["public"] }),
	pgPolicy("sync_review", { as: "permissive", for: "update", to: ["public"] }),
	check("sync_changes_op", sql`op = ANY (ARRAY['put'::text, 'delete'::text])`),
	check("sync_changes_review", sql`(review IS NULL) OR ((status = 'held'::text) AND (review = ANY (ARRAY['approved'::text, 'discarded'::text])))`),
	check("sync_changes_status", sql`status = ANY (ARRAY['applied'::text, 'rejected'::text, 'held'::text])`),
]);

export const roomDeductions = pgTable("room_deductions", {
	id: uuid().primaryKey().notNull(),
	hotelId: uuid("hotel_id").notNull(),
	roomId: uuid("room_id").notNull(),
	name: text().notNull(),
	kind: text().notNull(),
	value: integer().notNull(),
	createdAt: timestamp("created_at", { precision: 6, withTimezone: true, mode: 'date' }).default(sql`CURRENT_TIMESTAMP`).notNull(),
}, (table) => [
	foreignKey({
			columns: [table.hotelId],
			foreignColumns: [hotels.id],
			name: "room_deductions_hotel_id_fkey"
		}).onUpdate("cascade").onDelete("restrict"),
	foreignKey({
			columns: [table.hotelId, table.roomId],
			foreignColumns: [rooms.id, rooms.hotelId],
			name: "room_deductions_room_id_hotel_id_fkey"
		}).onUpdate("cascade").onDelete("restrict"),
	pgPolicy("room_deductions_read", { as: "permissive", for: "select", to: ["public"], using: sql`((hotel_id = ( SELECT hms.app_hotel_id() AS app_hotel_id)) AND ( SELECT hms.app_access_ok() AS app_access_ok))` }),
	pgPolicy("room_deductions_add", { as: "permissive", for: "insert", to: ["public"] }),
	pgPolicy("room_deductions_remove", { as: "permissive", for: "delete", to: ["public"] }),
	check("room_deductions_kind", sql`((kind = 'percent'::text) AND ((value >= 0) AND (value <= 10000))) OR ((kind = 'fixed'::text) AND ((value >= 0) AND (value <= 1000000000)))`),
]);

export const roomTypes = pgTable("room_types", {
	id: uuid().primaryKey().notNull(),
	hotelId: uuid("hotel_id").notNull(),
	name: text().notNull(),
	nameKey: text("name_key").notNull(),
	defaultPricePaise: integer("default_price_paise"),
	hiddenAt: timestamp("hidden_at", { precision: 6, withTimezone: true, mode: 'date' }),
	createdAt: timestamp("created_at", { precision: 6, withTimezone: true, mode: 'date' }).default(sql`CURRENT_TIMESTAMP`).notNull(),
	updatedAt: timestamp("updated_at", { precision: 6, withTimezone: true, mode: 'date' }).default(sql`CURRENT_TIMESTAMP`).notNull(),
}, (table) => [
	uniqueIndex("room_types_hotel_id_name_key_key").using("btree", table.hotelId.asc().nullsLast().op("uuid_ops"), table.nameKey.asc().nullsLast().op("text_ops")),
	foreignKey({
			columns: [table.hotelId],
			foreignColumns: [hotels.id],
			name: "room_types_hotel_id_fkey"
		}).onUpdate("cascade").onDelete("restrict"),
	pgPolicy("room_types_read", { as: "permissive", for: "select", to: ["public"], using: sql`((hotel_id = ( SELECT hms.app_hotel_id() AS app_hotel_id)) AND ( SELECT hms.app_access_ok() AS app_access_ok))` }),
	pgPolicy("room_types_add", { as: "permissive", for: "insert", to: ["public"] }),
	pgPolicy("room_types_change", { as: "permissive", for: "update", to: ["public"] }),
	check("room_types_price", sql`(default_price_paise IS NULL) OR ((default_price_paise >= 0) AND (default_price_paise <= 1000000000))`),
]);

export const rooms = pgTable("rooms", {
	id: uuid().primaryKey().notNull(),
	hotelId: uuid("hotel_id").notNull(),
	number: text().notNull(),
	numberKey: text("number_key").notNull(),
	roomTypeId: uuid("room_type_id").notNull(),
	pricePaise: integer("price_paise").notNull(),
	gstBracketId: uuid("gst_bracket_id"),
	checkInTime: text("check_in_time"),
	checkOutTime: text("check_out_time"),
	hiddenAt: timestamp("hidden_at", { precision: 6, withTimezone: true, mode: 'date' }),
	createdAt: timestamp("created_at", { precision: 6, withTimezone: true, mode: 'date' }).default(sql`CURRENT_TIMESTAMP`).notNull(),
	updatedAt: timestamp("updated_at", { precision: 6, withTimezone: true, mode: 'date' }).default(sql`CURRENT_TIMESTAMP`).notNull(),
	gstRateBp: integer("gst_rate_bp").notNull(),
}, (table) => [
	uniqueIndex("rooms_hotel_id_number_key_key").using("btree", table.hotelId.asc().nullsLast().op("uuid_ops"), table.numberKey.asc().nullsLast().op("text_ops")),
	foreignKey({
			columns: [table.gstBracketId],
			foreignColumns: [gstBrackets.id],
			name: "rooms_gst_bracket_id_fkey"
		}).onUpdate("cascade").onDelete("restrict"),
	foreignKey({
			columns: [table.hotelId],
			foreignColumns: [hotels.id],
			name: "rooms_hotel_id_fkey"
		}).onUpdate("cascade").onDelete("restrict"),
	foreignKey({
			columns: [table.hotelId, table.roomTypeId],
			foreignColumns: [roomTypes.id, roomTypes.hotelId],
			name: "rooms_room_type_id_hotel_id_fkey"
		}).onUpdate("cascade").onDelete("restrict"),
	pgPolicy("rooms_add", { as: "permissive", for: "insert", to: ["public"], withCheck: sql`((hotel_id = ( SELECT hms.app_hotel_id() AS app_hotel_id)) AND ( SELECT hms.app_access_ok() AS app_access_ok) AND hms.app_has_permission('room.edit'::text))`  }),
	pgPolicy("rooms_read", { as: "permissive", for: "select", to: ["public"] }),
	pgPolicy("rooms_change", { as: "permissive", for: "update", to: ["public"] }),
	check("rooms_gst_rate", sql`(gst_rate_bp >= 0) AND (gst_rate_bp <= 10000)`),
	check("rooms_price", sql`(price_paise >= 0) AND (price_paise <= 1000000000)`),
	check("rooms_times", sql`((check_in_time IS NULL) OR (check_in_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'::text)) AND ((check_out_time IS NULL) OR (check_out_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'::text))`),
]);

export const bills = pgTable("bills", {
	id: uuid().primaryKey().notNull(),
	hotelId: uuid("hotel_id").notNull(),
	bookingId: uuid("booking_id").notNull(),
	status: text().default('draft').notNull(),
	gstApplied: boolean("gst_applied").default(true).notNull(),
	gstRemovedReason: text("gst_removed_reason").default('').notNull(),
	gstRemovedBy: uuid("gst_removed_by"),
	gstRemovedByName: text("gst_removed_by_name").default('').notNull(),
	gstRemovedAt: timestamp("gst_removed_at", { precision: 6, withTimezone: true, mode: 'date' }),
	createdBy: uuid("created_by").notNull(),
	createdAt: timestamp("created_at", { precision: 6, withTimezone: true, mode: 'date' }).default(sql`CURRENT_TIMESTAMP`).notNull(),
	updatedAt: timestamp("updated_at", { precision: 6, withTimezone: true, mode: 'date' }).default(sql`CURRENT_TIMESTAMP`).notNull(),
	fy: text(),
	gstCheck: text("gst_check"),
	gstDifference: jsonb("gst_difference"),
	issueNote: text("issue_note").default('').notNull(),
	issuedAt: timestamp("issued_at", { precision: 6, withTimezone: true, mode: 'date' }),
	issuedBy: uuid("issued_by"),
	issuedByName: text("issued_by_name").default('').notNull(),
	issuedOnDevice: uuid("issued_on_device"),
	number: text(),
	seq: integer(),
	series: text(),
	snapshot: jsonb(),
}, (table) => [
	index("bills_booking_id_idx").using("btree", table.bookingId.asc().nullsLast().op("uuid_ops")),
	uniqueIndex("bills_number_key").using("btree", table.hotelId.asc().nullsLast().op("text_ops"), table.number.asc().nullsLast().op("text_ops")).where(sql`(number IS NOT NULL)`),
	uniqueIndex("bills_one_active_per_booking").using("btree", table.bookingId.asc().nullsLast().op("uuid_ops")).where(sql`(status = ANY (ARRAY['draft'::text, 'issued'::text]))`),
	uniqueIndex("bills_series_serial_key").using("btree", table.hotelId.asc().nullsLast().op("uuid_ops"), table.series.asc().nullsLast().op("uuid_ops"), table.fy.asc().nullsLast().op("uuid_ops"), table.seq.asc().nullsLast().op("int4_ops")).where(sql`(number IS NOT NULL)`),
	foreignKey({
			columns: [table.hotelId, table.bookingId],
			foreignColumns: [bookings.id, bookings.hotelId],
			name: "bills_booking_id_hotel_id_fkey"
		}).onUpdate("cascade").onDelete("restrict"),
	foreignKey({
			columns: [table.hotelId],
			foreignColumns: [hotels.id],
			name: "bills_hotel_id_fkey"
		}).onUpdate("cascade").onDelete("restrict"),
	pgPolicy("bills_read", { as: "permissive", for: "select", to: ["public"], using: sql`((hotel_id = ( SELECT hms.app_hotel_id() AS app_hotel_id)) AND ( SELECT hms.app_access_ok() AS app_access_ok))` }),
	pgPolicy("bills_add", { as: "permissive", for: "insert", to: ["public"] }),
	pgPolicy("bills_change", { as: "permissive", for: "update", to: ["public"] }),
	check("bills_gst_check", sql`(gst_check IS NULL) OR (gst_check = ANY (ARRAY['ok'::text, 'differs'::text]))`),
	check("bills_gst_removal", sql`gst_applied OR ((gst_removed_by IS NOT NULL) AND (gst_removed_at IS NOT NULL)) OR (gst_removed_reason = ''::text)`),
	check("bills_issued_has_number", sql`(status <> 'issued'::text) OR ((number IS NOT NULL) AND (series IS NOT NULL) AND (fy IS NOT NULL) AND (seq IS NOT NULL) AND (issued_at IS NOT NULL) AND (snapshot IS NOT NULL))`),
	check("bills_number_shape", sql`(number IS NULL) OR ((length(number) <= 16) AND (number ~ '^[A-Z]{1,3}-[0-9]{4}-[0-9]{6}$'::text))`),
	check("bills_status", sql`status = ANY (ARRAY['draft'::text, 'issued'::text, 'void'::text, 'cancelled'::text])`),
]);

export const creditNotes = pgTable("credit_notes", {
	id: uuid().primaryKey().notNull(),
	hotelId: uuid("hotel_id").notNull(),
	billId: uuid("bill_id").notNull(),
	number: text().notNull(),
	fy: text().notNull(),
	seq: integer().notNull(),
	reason: text().notNull(),
	basePaise: integer("base_paise").notNull(),
	cgstPaise: integer("cgst_paise").notNull(),
	sgstPaise: integer("sgst_paise").notNull(),
	totalPaise: integer("total_paise").notNull(),
	coversAll: boolean("covers_all").notNull(),
	snapshot: jsonb().notNull(),
	issuedBy: uuid("issued_by").notNull(),
	issuedByName: text("issued_by_name").notNull(),
	issuedAt: timestamp("issued_at", { precision: 6, withTimezone: true, mode: 'date' }).default(sql`CURRENT_TIMESTAMP`).notNull(),
}, (table) => [
	index("credit_notes_bill_id_idx").using("btree", table.billId.asc().nullsLast().op("uuid_ops")),
	uniqueIndex("credit_notes_hotel_id_fy_seq_key").using("btree", table.hotelId.asc().nullsLast().op("uuid_ops"), table.fy.asc().nullsLast().op("text_ops"), table.seq.asc().nullsLast().op("uuid_ops")),
	uniqueIndex("credit_notes_hotel_id_number_key").using("btree", table.hotelId.asc().nullsLast().op("uuid_ops"), table.number.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.hotelId, table.billId],
			foreignColumns: [bills.id, bills.hotelId],
			name: "credit_notes_bill_id_hotel_id_fkey"
		}).onUpdate("cascade").onDelete("restrict"),
	foreignKey({
			columns: [table.hotelId],
			foreignColumns: [hotels.id],
			name: "credit_notes_hotel_id_fkey"
		}).onUpdate("cascade").onDelete("restrict"),
	pgPolicy("credit_notes_read", { as: "permissive", for: "select", to: ["public"], using: sql`((hotel_id = ( SELECT hms.app_hotel_id() AS app_hotel_id)) AND ( SELECT hms.app_access_ok() AS app_access_ok))` }),
	pgPolicy("credit_notes_add", { as: "permissive", for: "insert", to: ["public"] }),
	check("credit_notes_amounts", sql`(base_paise >= 0) AND (cgst_paise >= 0) AND (sgst_paise >= 0) AND (total_paise > 0) AND (total_paise = ((base_paise + cgst_paise) + sgst_paise))`),
	check("credit_notes_number_shape", sql`(number ~ '^CN-[0-9]{4}-[0-9]{6}$'::text) AND (length(number) <= 16)`),
	check("credit_notes_reason", sql`length(btrim(reason)) > 0`),
]);

export const payments = pgTable("payments", {
	id: uuid().primaryKey().notNull(),
	hotelId: uuid("hotel_id").notNull(),
	bookingId: uuid("booking_id").notNull(),
	kind: text().notNull(),
	amountPaise: integer("amount_paise").notNull(),
	method: text().notNull(),
	paidOn: date("paid_on").notNull(),
	note: text().default('').notNull(),
	reason: text().default('').notNull(),
	reversesId: uuid("reverses_id"),
	recordedBy: uuid("recorded_by").notNull(),
	recordedByName: text("recorded_by_name").notNull(),
	deviceTime: timestamp("device_time", { precision: 6, withTimezone: true, mode: 'date' }),
	createdAt: timestamp("created_at", { precision: 6, withTimezone: true, mode: 'date' }).default(sql`CURRENT_TIMESTAMP`).notNull(),
}, (table) => [
	index("payments_booking_id_idx").using("btree", table.bookingId.asc().nullsLast().op("uuid_ops")),
	uniqueIndex("payments_reverses_id_key").using("btree", table.reversesId.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.hotelId, table.bookingId],
			foreignColumns: [bookings.id, bookings.hotelId],
			name: "payments_booking_id_hotel_id_fkey"
		}).onUpdate("cascade").onDelete("restrict"),
	foreignKey({
			columns: [table.hotelId],
			foreignColumns: [hotels.id],
			name: "payments_hotel_id_fkey"
		}).onUpdate("cascade").onDelete("restrict"),
	pgPolicy("payments_read", { as: "permissive", for: "select", to: ["public"], using: sql`((hotel_id = ( SELECT hms.app_hotel_id() AS app_hotel_id)) AND ( SELECT hms.app_access_ok() AS app_access_ok))` }),
	pgPolicy("payments_add", { as: "permissive", for: "insert", to: ["public"] }),
	check("payments_amount", sql`(amount_paise >= 1) AND (amount_paise <= 1000000000)`),
	check("payments_kind", sql`kind = ANY (ARRAY['payment'::text, 'refund'::text, 'reversal'::text])`),
	check("payments_method", sql`method = ANY (ARRAY['cash'::text, 'upi'::text, 'card'::text])`),
	check("payments_reversal", sql`(kind = 'reversal'::text) = (reverses_id IS NOT NULL)`),
]);

export const bookings = pgTable("bookings", {
	id: uuid().primaryKey().notNull(),
	hotelId: uuid("hotel_id").notNull(),
	status: text().default('booked').notNull(),
	guestName: text("guest_name").notNull(),
	guestPhone: text("guest_phone").notNull(),
	guestAddress: text("guest_address").default('').notNull(),
	checkIn: date("check_in").notNull(),
	checkOut: date("check_out").notNull(),
	createdAt: timestamp("created_at", { precision: 6, withTimezone: true, mode: 'date' }).default(sql`CURRENT_TIMESTAMP`).notNull(),
	updatedAt: timestamp("updated_at", { precision: 6, withTimezone: true, mode: 'date' }).default(sql`CURRENT_TIMESTAMP`).notNull(),
	charges: jsonb().default([]).notNull(),
	checkedInAt: timestamp("checked_in_at", { precision: 6, withTimezone: true, mode: 'date' }),
	checkedOutAt: timestamp("checked_out_at", { precision: 6, withTimezone: true, mode: 'date' }),
	cancelReason: text("cancel_reason").default('').notNull(),
}, (table) => [
	index("bookings_hotel_id_check_in_idx").using("btree", table.hotelId.asc().nullsLast().op("date_ops"), table.checkIn.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.hotelId],
			foreignColumns: [hotels.id],
			name: "bookings_hotel_id_fkey"
		}).onUpdate("cascade").onDelete("restrict"),
	pgPolicy("bookings_read", { as: "permissive", for: "select", to: ["public"], using: sql`((hotel_id = ( SELECT hms.app_hotel_id() AS app_hotel_id)) AND ( SELECT hms.app_access_ok() AS app_access_ok))` }),
	pgPolicy("bookings_add", { as: "permissive", for: "insert", to: ["public"] }),
	pgPolicy("bookings_change", { as: "permissive", for: "update", to: ["public"] }),
	check("bookings_dates", sql`(check_out > check_in) AND ((check_out - check_in) <= 366)`),
	check("bookings_status", sql`status = ANY (ARRAY['booked'::text, 'checked_in'::text, 'checked_out'::text, 'cancelled'::text, 'no_show'::text])`),
]);

export const roomStatus = pgTable("room_status", {
	roomId: uuid("room_id").primaryKey().notNull(),
	hotelId: uuid("hotel_id").notNull(),
	status: text().notNull(),
	note: text().default('').notNull(),
	repairFrom: date("repair_from"),
	repairTo: date("repair_to"),
	changedAt: timestamp("changed_at", { precision: 6, withTimezone: true, mode: 'date' }).notNull(),
	changedBy: uuid("changed_by").notNull(),
}, (table) => [
	uniqueIndex("room_status_room_id_hotel_id_key").using("btree", table.roomId.asc().nullsLast().op("uuid_ops"), table.hotelId.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.hotelId],
			foreignColumns: [hotels.id],
			name: "room_status_hotel_id_fkey"
		}).onUpdate("cascade").onDelete("restrict"),
	foreignKey({
			columns: [table.roomId, table.hotelId],
			foreignColumns: [rooms.id, rooms.hotelId],
			name: "room_status_room_id_hotel_id_fkey"
		}).onUpdate("cascade").onDelete("restrict"),
	pgPolicy("room_status_read", { as: "permissive", for: "select", to: ["public"], using: sql`((hotel_id = ( SELECT hms.app_hotel_id() AS app_hotel_id)) AND ( SELECT hms.app_access_ok() AS app_access_ok))` }),
	pgPolicy("room_status_add", { as: "permissive", for: "insert", to: ["public"] }),
	pgPolicy("room_status_change", { as: "permissive", for: "update", to: ["public"] }),
	check("room_status_repair", sql`((status = 'repair'::text) AND (repair_from IS NOT NULL) AND (repair_to IS NOT NULL) AND (repair_to > repair_from)) OR ((status <> 'repair'::text) AND (repair_from IS NULL) AND (repair_to IS NULL))`),
	check("room_status_status", sql`status = ANY (ARRAY['clean'::text, 'dirty'::text, 'repair'::text])`),
]);

export const expenses = pgTable("expenses", {
	id: uuid().primaryKey().notNull(),
	hotelId: uuid("hotel_id").notNull(),
	categoryId: uuid("category_id").notNull(),
	spentOn: date("spent_on").notNull(),
	amountPaise: integer("amount_paise").notNull(),
	note: text().default('').notNull(),
	hiddenAt: timestamp("hidden_at", { precision: 6, withTimezone: true, mode: 'date' }),
	createdBy: uuid("created_by").notNull(),
	createdAt: timestamp("created_at", { precision: 6, withTimezone: true, mode: 'date' }).default(sql`CURRENT_TIMESTAMP`).notNull(),
	updatedAt: timestamp("updated_at", { precision: 6, withTimezone: true, mode: 'date' }).default(sql`CURRENT_TIMESTAMP`).notNull(),
}, (table) => [
	index("expenses_hotel_id_spent_on_idx").using("btree", table.hotelId.asc().nullsLast().op("date_ops"), table.spentOn.asc().nullsLast().op("date_ops")),
	foreignKey({
			columns: [table.hotelId, table.categoryId],
			foreignColumns: [expenseCategories.id, expenseCategories.hotelId],
			name: "expenses_category_id_hotel_id_fkey"
		}).onUpdate("cascade").onDelete("restrict"),
	foreignKey({
			columns: [table.hotelId],
			foreignColumns: [hotels.id],
			name: "expenses_hotel_id_fkey"
		}).onUpdate("cascade").onDelete("restrict"),
	pgPolicy("expenses_add", { as: "permissive", for: "insert", to: ["public"], withCheck: sql`(hms.app_can_access(hotel_id) AND hms.app_has_permission('report.view'::text))`  }),
	pgPolicy("expenses_read", { as: "permissive", for: "select", to: ["public"] }),
	pgPolicy("expenses_change", { as: "permissive", for: "update", to: ["public"] }),
	check("expenses_amount", sql`(amount_paise > 0) AND (amount_paise <= '100000000000'::bigint)`),
	check("expenses_note", sql`length(note) <= 500`),
]);

export const expenseCategories = pgTable("expense_categories", {
	id: uuid().primaryKey().notNull(),
	hotelId: uuid("hotel_id").notNull(),
	name: text().notNull(),
	nameKey: text("name_key").notNull(),
	hiddenAt: timestamp("hidden_at", { precision: 6, withTimezone: true, mode: 'date' }),
	createdAt: timestamp("created_at", { precision: 6, withTimezone: true, mode: 'date' }).default(sql`CURRENT_TIMESTAMP`).notNull(),
}, (table) => [
	uniqueIndex("expense_categories_hotel_id_name_key_key").using("btree", table.hotelId.asc().nullsLast().op("uuid_ops"), table.nameKey.asc().nullsLast().op("text_ops")),
	foreignKey({
			columns: [table.hotelId],
			foreignColumns: [hotels.id],
			name: "expense_categories_hotel_id_fkey"
		}).onUpdate("cascade").onDelete("restrict"),
	pgPolicy("expense_categories_read", { as: "permissive", for: "select", to: ["public"], using: sql`(hms.app_can_access(hotel_id) AND hms.app_has_permission('report.view'::text))` }),
	pgPolicy("expense_categories_add", { as: "permissive", for: "insert", to: ["public"] }),
	pgPolicy("expense_categories_change", { as: "permissive", for: "update", to: ["public"] }),
	check("expense_categories_name", sql`(length(btrim(name)) >= 1) AND (length(btrim(name)) <= 60)`),
]);

export const idPhotos = pgTable("id_photos", {
	id: uuid().primaryKey().notNull(),
	hotelId: uuid("hotel_id").notNull(),
	guestId: uuid("guest_id").notNull(),
	slot: smallint().notNull(),
	storagePath: text("storage_path").notNull(),
	mime: text().notNull(),
	bytes: integer().notNull(),
	createdBy: uuid("created_by").notNull(),
	createdAt: timestamp("created_at", { precision: 6, withTimezone: true, mode: 'date' }).default(sql`CURRENT_TIMESTAMP`).notNull(),
	deletedAt: timestamp("deleted_at", { precision: 6, withTimezone: true, mode: 'date' }),
	eraseAttempts: integer("erase_attempts").default(0).notNull(),
	eraseError: text("erase_error"),
}, (table) => [
	uniqueIndex("id_photos_one_per_slot").using("btree", table.guestId.asc().nullsLast().op("int2_ops"), table.slot.asc().nullsLast().op("int2_ops")).where(sql`(deleted_at IS NULL)`),
	uniqueIndex("id_photos_storage_path_key").using("btree", table.storagePath.asc().nullsLast().op("text_ops")),
	foreignKey({
			columns: [table.hotelId, table.guestId],
			foreignColumns: [guests.id, guests.hotelId],
			name: "id_photos_guest_id_hotel_id_fkey"
		}).onUpdate("cascade").onDelete("restrict"),
	foreignKey({
			columns: [table.hotelId],
			foreignColumns: [hotels.id],
			name: "id_photos_hotel_id_fkey"
		}).onUpdate("cascade").onDelete("restrict"),
	pgPolicy("id_photos_read", { as: "permissive", for: "select", to: ["public"], using: sql`((hotel_id = ( SELECT hms.app_hotel_id() AS app_hotel_id)) AND ( SELECT hms.app_access_ok() AS app_access_ok) AND (hms.app_has_permission('guest.edit'::text) OR hms.app_has_permission('guest.view_id'::text)))` }),
	pgPolicy("id_photos_add", { as: "permissive", for: "insert", to: ["public"] }),
	check("id_photos_size", sql`(bytes >= 1) AND (bytes <= 10485760)`),
	check("id_photos_slot", sql`slot = ANY (ARRAY[1, 2])`),
]);

export const bookingSignatures = pgTable("booking_signatures", {
	id: uuid().primaryKey().notNull(),
	hotelId: uuid("hotel_id").notNull(),
	bookingId: uuid("booking_id").notNull(),
	storagePath: text("storage_path").notNull(),
	mime: text().notNull(),
	bytes: integer().notNull(),
	consentAt: timestamp("consent_at", { precision: 6, withTimezone: true, mode: 'date' }).notNull(),
	signedAt: timestamp("signed_at", { precision: 6, withTimezone: true, mode: 'date' }).notNull(),
	createdBy: uuid("created_by").notNull(),
	createdAt: timestamp("created_at", { precision: 6, withTimezone: true, mode: 'date' }).default(sql`CURRENT_TIMESTAMP`).notNull(),
	deletedAt: timestamp("deleted_at", { precision: 6, withTimezone: true, mode: 'date' }),
	eraseAttempts: integer("erase_attempts").default(0).notNull(),
	eraseError: text("erase_error"),
}, (table) => [
	index("booking_signatures_hotel_id_booking_id_idx").using("btree", table.hotelId.asc().nullsLast().op("uuid_ops"), table.bookingId.asc().nullsLast().op("uuid_ops")),
	uniqueIndex("booking_signatures_storage_path_key").using("btree", table.storagePath.asc().nullsLast().op("text_ops")),
	foreignKey({
			columns: [table.hotelId, table.bookingId],
			foreignColumns: [bookings.id, bookings.hotelId],
			name: "booking_signatures_booking_id_hotel_id_fkey"
		}).onUpdate("cascade").onDelete("restrict"),
	foreignKey({
			columns: [table.hotelId],
			foreignColumns: [hotels.id],
			name: "booking_signatures_hotel_id_fkey"
		}).onUpdate("cascade").onDelete("restrict"),
	pgPolicy("booking_signatures_read", { as: "permissive", for: "select", to: ["public"], using: sql`(hms.app_can_access(hotel_id) AND (hms.app_has_permission('guest.edit'::text) OR hms.app_has_permission('guest.view_id'::text) OR hms.app_has_permission('booking.edit'::text)))` }),
	pgPolicy("booking_signatures_add", { as: "permissive", for: "insert", to: ["public"] }),
	check("booking_signatures_size", sql`(bytes >= 1) AND (bytes <= 1048576)`),
]);

export const guests = pgTable("guests", {
	id: uuid().primaryKey().notNull(),
	hotelId: uuid("hotel_id").notNull(),
	name: text().notNull(),
	phone: text().notNull(),
	address: text().default('').notNull(),
	createdAt: timestamp("created_at", { precision: 6, withTimezone: true, mode: 'date' }).default(sql`CURRENT_TIMESTAMP`).notNull(),
	updatedAt: timestamp("updated_at", { precision: 6, withTimezone: true, mode: 'date' }).default(sql`CURRENT_TIMESTAMP`).notNull(),
	addressAbroad: text("address_abroad").default('').notNull(),
	arrivalPort: text("arrival_port").default('').notNull(),
	arrivedIndiaOn: text("arrived_india_on").default('').notNull(),
	dateOfBirth: text("date_of_birth").default('').notNull(),
	nationality: text().default('Indian').notNull(),
	nextDestination: text("next_destination").default('').notNull(),
	passportExpiry: text("passport_expiry").default('').notNull(),
	passportIssueDate: text("passport_issue_date").default('').notNull(),
	passportIssuePlace: text("passport_issue_place").default('').notNull(),
	passportNo: text("passport_no").default('').notNull(),
	purposeOfVisit: text("purpose_of_visit").default('').notNull(),
	visaExpiry: text("visa_expiry").default('').notNull(),
	visaIssueDate: text("visa_issue_date").default('').notNull(),
	visaIssuePlace: text("visa_issue_place").default('').notNull(),
	visaNo: text("visa_no").default('').notNull(),
	visaType: text("visa_type").default('').notNull(),
	idLast4: text("id_last4").default('').notNull(),
	idNumberEnc: text("id_number_enc").default('').notNull(),
	idType: text("id_type").default('').notNull(),
	idTypeOther: text("id_type_other").default('').notNull(),
}, (table) => [
	index("guests_hotel_id_name_idx").using("btree", table.hotelId.asc().nullsLast().op("text_ops"), table.name.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.hotelId],
			foreignColumns: [hotels.id],
			name: "guests_hotel_id_fkey"
		}).onUpdate("cascade").onDelete("restrict"),
	pgPolicy("guests_read", { as: "permissive", for: "select", to: ["public"], using: sql`((hotel_id = ( SELECT hms.app_hotel_id() AS app_hotel_id)) AND ( SELECT hms.app_access_ok() AS app_access_ok))` }),
	pgPolicy("guests_add", { as: "permissive", for: "insert", to: ["public"] }),
	pgPolicy("guests_change", { as: "permissive", for: "update", to: ["public"] }),
	check("guests_id_last4", sql`length(id_last4) <= 4`),
	check("guests_id_type", sql`id_type = ANY (ARRAY[''::text, 'aadhaar'::text, 'driving_licence'::text, 'passport'::text, 'other'::text])`),
	check("guests_id_type_other", sql`(id_type <> 'other'::text) OR (length(btrim(id_type_other)) > 0)`),
	check("guests_text", sql`((length(btrim(name)) >= 1) AND (length(btrim(name)) <= 120)) AND ((length(btrim(phone)) >= 1) AND (length(btrim(phone)) <= 30)) AND (length(address) <= 300)`),
]);

export const bookingGuests = pgTable("booking_guests", {
	bookingId: uuid("booking_id").notNull(),
	guestId: uuid("guest_id").notNull(),
	hotelId: uuid("hotel_id").notNull(),
	isMain: boolean("is_main").default(false).notNull(),
}, (table) => [
	uniqueIndex("booking_guests_one_main").using("btree", table.bookingId.asc().nullsLast().op("uuid_ops")).where(sql`is_main`),
	foreignKey({
			columns: [table.bookingId, table.hotelId],
			foreignColumns: [bookings.id, bookings.hotelId],
			name: "booking_guests_booking_id_hotel_id_fkey"
		}).onUpdate("cascade").onDelete("restrict"),
	foreignKey({
			columns: [table.guestId, table.hotelId],
			foreignColumns: [guests.id, guests.hotelId],
			name: "booking_guests_guest_id_hotel_id_fkey"
		}).onUpdate("cascade").onDelete("restrict"),
	primaryKey({ columns: [table.bookingId, table.guestId], name: "booking_guests_pkey"}),
	pgPolicy("booking_guests_remove", { as: "permissive", for: "delete", to: ["public"], using: sql`((hotel_id = ( SELECT hms.app_hotel_id() AS app_hotel_id)) AND ( SELECT hms.app_access_ok() AS app_access_ok) AND hms.app_has_permission('guest.edit'::text))` }),
	pgPolicy("booking_guests_read", { as: "permissive", for: "select", to: ["public"] }),
	pgPolicy("booking_guests_add", { as: "permissive", for: "insert", to: ["public"] }),
	pgPolicy("booking_guests_change", { as: "permissive", for: "update", to: ["public"] }),
]);

export const bookingNights = pgTable("booking_nights", {
	bookingId: uuid("booking_id").notNull(),
	night: date().notNull(),
	hotelId: uuid("hotel_id").notNull(),
	roomId: uuid("room_id").notNull(),
	active: boolean().default(true).notNull(),
	pricePaise: integer("price_paise").notNull(),
	listedPricePaise: integer("listed_price_paise").notNull(),
	pricesIncludeGst: boolean("prices_include_gst").notNull(),
	gstRegistered: boolean("gst_registered").notNull(),
	gstRateBp: integer("gst_rate_bp").notNull(),
	deductions: jsonb().default([]).notNull(),
}, (table) => [
	uniqueIndex("booking_nights_one_active_per_room").using("btree", table.roomId.asc().nullsLast().op("uuid_ops"), table.night.asc().nullsLast().op("uuid_ops")).where(sql`active`),
	index("booking_nights_room_id_night_idx").using("btree", table.roomId.asc().nullsLast().op("uuid_ops"), table.night.asc().nullsLast().op("date_ops")),
	foreignKey({
			columns: [table.bookingId, table.hotelId],
			foreignColumns: [bookings.id, bookings.hotelId],
			name: "booking_nights_booking_id_hotel_id_fkey"
		}).onUpdate("cascade").onDelete("restrict"),
	foreignKey({
			columns: [table.hotelId, table.roomId],
			foreignColumns: [rooms.id, rooms.hotelId],
			name: "booking_nights_room_id_hotel_id_fkey"
		}).onUpdate("cascade").onDelete("restrict"),
	primaryKey({ columns: [table.bookingId, table.night], name: "booking_nights_pkey"}),
	pgPolicy("booking_nights_read", { as: "permissive", for: "select", to: ["public"], using: sql`((hotel_id = ( SELECT hms.app_hotel_id() AS app_hotel_id)) AND ( SELECT hms.app_access_ok() AS app_access_ok))` }),
	pgPolicy("booking_nights_add", { as: "permissive", for: "insert", to: ["public"] }),
	pgPolicy("booking_nights_change", { as: "permissive", for: "update", to: ["public"] }),
	pgPolicy("booking_nights_remove", { as: "permissive", for: "delete", to: ["public"] }),
	check("booking_nights_money", sql`((price_paise >= 0) AND (price_paise <= 1000000000)) AND ((listed_price_paise >= 0) AND (listed_price_paise <= 1000000000)) AND ((gst_rate_bp >= 0) AND (gst_rate_bp <= 10000))`),
]);
