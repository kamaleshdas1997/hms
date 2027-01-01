import { expect, it } from "vitest";
import { recordAudit } from "@/server/audit";
import { withDb } from "@/server/db";
import { auditLog } from "@/server/schema";
import { setManagerPermissions } from "@/server/manager-permissions";
import { removeManager } from "@/server/staff";
import { admin, createHotel, createSuperUser, logInAs } from "./helpers";

it("records hotel changes with who, where, before and after", async () => {
  const hotel = await createHotel(await createSuperUser());
  const owner = await hotel.owner();
  await setManagerPermissions(owner, ["booking.edit"]);
  await setManagerPermissions(owner, ["booking.edit"]); // no change, so no entry
  await removeManager(owner, hotel.managerId);

  const { rows } = await admin.query(
    "select action, actor_user_id, before, after from audit_log where hotel_id = $1 order by created_at",
    [hotel.id],
  );
  expect(rows.map((r) => r.action)).toEqual([
    "hotel.onboarded", "manager.added", "manager_permissions.changed", "manager.removed",
  ]);
  expect(rows[2].actor_user_id).toBe(owner.userId);
  expect(rows[2].before.permissions).toContain("bill.create");
  expect(rows[2].after.permissions).toEqual(["booking.edit"]);
});

it("records logins, failed logins and password changes", async () => {
  const hotel = await createHotel(await createSuperUser());
  const owner = await hotel.owner();
  await expect(logInAs(owner.email, "wrong-password-1")).rejects.toThrow();
  const { rows } = await admin.query(
    "select action from audit_log where entity_type = 'user' and entity_id = $1 order by created_at",
    [owner.userId],
  );
  expect(rows.map((r) => r.action)).toEqual(["login.succeeded", "password.changed", "login.failed"]);
});

it("hides secrets and cannot be changed by the app", async () => {
  const { userId } = await createSuperUser();
  await withDb({ userId }, (db) =>
    recordAudit(db, {
      actorId: userId,
      action: "test",
      entityType: "test",
      after: { name: "kept", nested: { newPassword: "leaked", resetToken: "leaked" } },
    }),
  );
  const { rows } = await admin.query("select after from audit_log where actor_user_id = $1 and action = 'test'", [userId]);
  expect(rows[0].after).toEqual({ name: "kept", nested: { newPassword: "[hidden]", resetToken: "[hidden]" } });
  await expect(withDb({ userId }, (db) => db.update(auditLog).set({ action: "x" }))).rejects.toThrow("permission denied");
});
