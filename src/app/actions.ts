"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { changePassword, logIn, logOut, selectHotel } from "@/server/auth";
import { setDefaults } from "@/server/default-permissions";
import { updateProfile } from "@/server/hotel-profile";
import { parsePercentBp, parseRupees } from "@/shared/money";
import { addDeduction, copyDeductions, createRooms, createRoomType, refreshRooms, removeDeduction, updateRoom, updateRoomType } from "@/server/rooms";
import { setRetentionDays } from "@/server/retention";
import { updateAppSettings } from "@/server/app-settings";
import { disconnect as disconnectDrive, setStorageProvider } from "@/server/hotel-storage";
import { removeDevice } from "@/server/devices";
import { confirmSetup, disableMfa, resetMfaFor, startSetup, useRecoveryCode, verifyLoginCode } from "@/server/mfa";
import { createInvoice, markInvoicePaid, setHotelPlan, updatePlan, voidInvoice } from "@/server/plans";
import { reviewHeld } from "@/server/review";
import { requestPasswordReset, resetPassword } from "@/server/password-reset";
import {
  endSupport,
  onboardHotel,
  provisionHotel,
  reactivateHotel,
  startSupport,
  suspendHotel,
  updateHotelDetails,
  type OnboardedHotel,
} from "@/server/hotels";
import { resetManagerPermissions, setManagerPermissions } from "@/server/manager-permissions";
import {
  formResult,
  getSupabase,
  homeFor,
  requireActor,
  requireLogin,
  text,
  type FormState,
} from "@/server/request";
import { addManager, removeManager, type AddedManager } from "@/server/staff";

export async function logInAction(_: FormState<"code_needed">, form: FormData): Promise<FormState<"code_needed">> {
  const supabase = await getSupabase();
  const result = await formResult(() =>
    logIn(supabase, text(form, "email"), text(form, "password")),
  );
  if (result.error) return { error: result.error };
  if (result.done === "code_needed") return { done: "code_needed" };
  redirect("/");
}

/** The second step of logging in: the code from the authenticator app, or a recovery code. */
export async function mfaLoginAction(_: FormState, form: FormData): Promise<FormState> {
  const supabase = await getSupabase();
  const recovery = text(form, "kind") === "recovery";
  const result = await formResult(() => (recovery ? useRecoveryCode(supabase, text(form, "code")) : verifyLoginCode(supabase, text(form, "code"))));
  if (result.error) return { error: result.error };
  redirect("/");
}

export async function startMfaAction(): Promise<FormState<{ factorId: string; qrCode: string; secret: string }>> {
  const actor = await requireLogin();
  const supabase = await getSupabase();
  return formResult(() => startSetup(supabase, actor));
}

export async function confirmMfaAction(_: FormState<string[]>, form: FormData): Promise<FormState<string[]>> {
  const actor = await requireLogin();
  const supabase = await getSupabase();
  const result = await formResult(async () => (await confirmSetup(supabase, actor, text(form, "factorId"), text(form, "code"))).recoveryCodes);
  revalidatePath("/account/security");
  return result;
}

export async function disableMfaAction(_: FormState<number>, form: FormData): Promise<FormState<number>> {
  const actor = await requireLogin();
  const supabase = await getSupabase();
  const result = await formResult(async () => {
    await disableMfa(supabase, actor, text(form, "password"), text(form, "code"));
    return Date.now();
  });
  revalidatePath("/account/security");
  return result;
}

export async function setRetentionAction(_: FormState<number>, form: FormData): Promise<FormState<number>> {
  const actor = await requireActor();
  const raw = text(form, "days").trim();
  const result = await formResult(async () => {
    await setRetentionDays(actor, raw === "" ? null : Number(raw));
    return Date.now();
  });
  revalidatePath("/admin/hotels");
  return result;
}

/** The app owner changes the name, mail, GST number, address, phone and logo of the app. */
export async function saveAppSettingsAction(_: FormState<number>, form: FormData): Promise<FormState<number>> {
  const actor = await requireActor();
  const result = await formResult(async () => {
    const file = form.get("logo");
    const logo = form.get("removeLogo") ? "remove" : file instanceof File && file.size > 0 ? { bytes: new Uint8Array(await file.arrayBuffer()) } : undefined;
    await updateAppSettings(actor, { name: text(form, "name"), email: text(form, "email"), gstin: text(form, "gstin"), phone: text(form, "phone"), address: text(form, "address") }, logo);
    return Date.now();
  });
  revalidatePath("/", "layout");
  return result;
}

/** The app owner chooses where one hotel keeps its ID photos and signatures. */
export async function setStorageAction(_: FormState<number>, form: FormData): Promise<FormState<number>> {
  const actor = await requireActor();
  const result = await formResult(async () => {
    await setStorageProvider(actor, text(form, "hotelId"), text(form, "provider"));
    return Date.now();
  });
  revalidatePath("/admin/hotels");
  return result;
}

/** The hotel's owner forgets the Google Drive connection. */
export async function disconnectDriveAction(): Promise<FormState<number>> {
  const actor = await requireActor();
  const result = await formResult(async () => {
    await disconnectDrive(actor);
    return Date.now();
  });
  revalidatePath("/hotel/settings");
  return result;
}

export async function resetMfaAction(_: FormState<number>, form: FormData): Promise<FormState<number>> {
  const actor = await requireActor();
  const result = await formResult(async () => {
    await resetMfaFor(actor, text(form, "userId"));
    return Date.now();
  });
  revalidatePath("/hotel/managers");
  revalidatePath("/admin/hotels");
  return result;
}

export async function requestPasswordResetAction(
  _: FormState<true>,
  form: FormData,
): Promise<FormState<true>> {
  return formResult(async () => {
    await requestPasswordReset(text(form, "email"));
    return true as const;
  });
}

export async function resetPasswordAction(_: FormState, form: FormData): Promise<FormState> {
  const next = text(form, "next");
  if (next !== text(form, "repeat")) return { error: "The two new passwords do not match." };
  const supabase = await getSupabase();
  const result = await formResult(() => resetPassword(supabase, text(form, "token"), next));
  if (result.error) return { error: result.error };
  redirect("/login?reset=1");
}

export async function logOutAction(): Promise<void> {
  await logOut(await getSupabase());
  redirect("/login");
}

export async function changePasswordAction(_: FormState, form: FormData): Promise<FormState> {
  const actor = await requireLogin();
  const supabase = await getSupabase();
  const next = text(form, "next");
  if (next !== text(form, "repeat")) return { error: "The two new passwords do not match." };
  const result = await formResult(() =>
    changePassword(supabase, actor, text(form, "current"), next),
  );
  if (result.error) return { error: result.error };
  redirect(homeFor({ ...actor, mustChangePassword: false }));
}

export async function selectHotelAction(form: FormData): Promise<void> {
  await selectHotel(await requireActor(), text(form, "hotelId"));
  revalidatePath("/", "layout"); // the menu, in a layout that stays on screen, belongs to the hotel
  redirect("/hotel");
}

export async function onboardHotelAction(
  _: FormState<OnboardedHotel>,
  form: FormData,
): Promise<FormState<OnboardedHotel>> {
  const actor = await requireActor();
  return formResult(() =>
    onboardHotel(actor, {
      hotelName: text(form, "hotelName"),
      planCode: text(form, "planCode"),
      schemaName: text(form, "schemaName"),
      owner:
        text(form, "ownerKind") === "existing"
          ? { kind: "existing", userId: text(form, "ownerId") }
          : { kind: "new", name: text(form, "ownerName"), email: text(form, "ownerEmail") },
    }),
  );
}

export async function addManagerAction(
  _: FormState<AddedManager>,
  form: FormData,
): Promise<FormState<AddedManager>> {
  const actor = await requireActor();
  const result = await formResult(() =>
    addManager(actor, { name: text(form, "name"), email: text(form, "email") }),
  );
  revalidatePath("/hotel/managers");
  return result;
}

export async function removeManagerAction(_: FormState, form: FormData): Promise<FormState> {
  const actor = await requireActor();
  const { error } = await formResult(() => removeManager(actor, text(form, "userId")));
  revalidatePath("/hotel/managers");
  return { error };
}

export async function saveManagerPermissionsAction(
  _: FormState<number>,
  form: FormData,
): Promise<FormState<number>> {
  const actor = await requireActor();
  const wanted = form.getAll("permission").map(String);
  const result = await formResult(async () => {
    if (text(form, "intent") === "reset") await resetManagerPermissions(actor);
    else await setManagerPermissions(actor, wanted);
    return Date.now();
  });
  revalidatePath("/hotel/permissions");
  return result;
}

export async function suspendHotelAction(_: FormState, form: FormData): Promise<FormState> {
  const actor = await requireActor();
  const { error } = await formResult(() => suspendHotel(actor, text(form, "hotelId"), text(form, "reason")));
  revalidatePath("/admin/hotels");
  return { error };
}

export async function reactivateHotelAction(_: FormState, form: FormData): Promise<FormState> {
  const actor = await requireActor();
  const { error } = await formResult(() => reactivateHotel(actor, text(form, "hotelId"), text(form, "reason")));
  revalidatePath("/admin/hotels");
  return { error };
}

export async function provisionHotelAction(_: FormState, form: FormData): Promise<FormState> {
  const actor = await requireActor();
  const { error } = await formResult(() => provisionHotel(actor, text(form, "hotelId")));
  revalidatePath("/admin/hotels");
  return { error };
}

export async function startSupportAction(_: FormState, form: FormData): Promise<FormState> {
  const actor = await requireActor();
  const { error } = await formResult(() => startSupport(actor, text(form, "hotelId"), text(form, "reason")));
  if (error) return { error };
  revalidatePath("/", "layout"); // the support banner is in the layout
  redirect("/hotel");
}

export async function endSupportAction(): Promise<void> {
  await endSupport(await requireActor());
  revalidatePath("/", "layout");
  redirect("/admin/hotels");
}

export async function saveDefaultsAction(_: FormState<number>, form: FormData): Promise<FormState<number>> {
  const actor = await requireActor();
  const role = text(form, "role") === "owner" ? "owner" : "manager";
  const result = await formResult(async () => {
    await setDefaults(actor, role, form.getAll("permission").map(String));
    return Date.now();
  });
  revalidatePath("/admin/permissions");
  return result;
}

export async function removeDeviceAction(_: FormState, form: FormData): Promise<FormState> {
  const actor = await requireActor();
  const { error } = await formResult(() => removeDevice(actor, text(form, "deviceId")));
  revalidatePath("/hotel/devices");
  return { error };
}

export async function reviewHeldAction(_: FormState, form: FormData): Promise<FormState> {
  const actor = await requireActor();
  const decision = text(form, "decision") === "approved" ? "approved" : "discarded";
  const { error } = await formResult(() => reviewHeld(actor, text(form, "changeId"), decision));
  revalidatePath("/hotel/review");
  return { error };
}

export async function saveProfileAction(_: FormState<number>, form: FormData): Promise<FormState<number>> {
  const actor = await requireActor();
  const result = await formResult(async () => {
    await updateProfile(actor, {
      name: text(form, "name"), address: text(form, "address"), state: text(form, "state"),
      gstRegistered: form.get("gstRegistered") === "on", gstin: text(form, "gstin"), website: text(form, "website"),
      contactEmail: text(form, "contactEmail"), currency: text(form, "currency"), timeZone: text(form, "timeZone"),
      checkInTime: text(form, "checkInTime"), checkOutTime: text(form, "checkOutTime"),
      pricesIncludeGst: false, // room prices are always before GST; the room carries the GST rate
    });
    return Date.now();
  });
  revalidatePath("/hotel/settings");
  return result;
}

/** The app owner corrects a hotel's details from the Hotels page. */
export async function adminHotelDetailsAction(_: FormState<number>, form: FormData): Promise<FormState<number>> {
  const actor = await requireActor();
  const result = await formResult(async () => {
    await updateHotelDetails(actor, text(form, "hotelId"), {
      name: text(form, "name"), address: text(form, "address"), state: text(form, "state"),
      gstRegistered: form.get("gstRegistered") === "on", gstin: text(form, "gstin"), website: text(form, "website"),
      contactEmail: text(form, "contactEmail"), currency: text(form, "currency"), timeZone: text(form, "timeZone"),
      checkInTime: text(form, "checkInTime"), checkOutTime: text(form, "checkOutTime"),
      pricesIncludeGst: false,
    });
    return Date.now();
  });
  revalidatePath("/admin/hotels");
  return result;
}

const percentToBp = (value: string) => parsePercentBp(value) ?? -1; // -1 is refused with a clear message
const rupeesToPaise = (value: string) => parseRupees(value) ?? -1;

// ---------------------------------------------------------------------------------- plans and invoices

const whole = (value: string) => (value.trim() === "" ? null : Number(value));

export async function plansAction(_: FormState<number>, form: FormData): Promise<FormState<number>> {
  const actor = await requireActor();
  const result = await formResult(async () => {
    switch (text(form, "do")) {
      case "plan": {
        const price = text(form, "price");
        await updatePlan(actor, {
          code: text(form, "code"), name: text(form, "name"), pricePaise: price.trim() === "" ? null : parseRupees(price) ?? -1,
          trialDays: whole(text(form, "trialDays")), roomLimit: whole(text(form, "roomLimit")), staffLimit: whole(text(form, "staffLimit")), reportMonths: whole(text(form, "reportMonths")),
          features: form.getAll("features").map(String), graceDays: whole(text(form, "graceDays")) ?? 7,
        });
        break;
      }
      case "hotel-plan": {
        const price = text(form, "price");
        await setHotelPlan(actor, {
          hotelId: text(form, "hotelId"), planCode: text(form, "planCode"), startsOn: text(form, "startsOn"), endsOn: text(form, "endsOn") || null,
          overrides: { pricePaise: price.trim() === "" ? null : parseRupees(price) ?? -1, roomLimit: whole(text(form, "roomLimit")), staffLimit: whole(text(form, "staffLimit")), reportMonths: whole(text(form, "reportMonths")) },
          note: text(form, "note"),
        });
        break;
      }
      case "invoice-new": {
        const amount = text(form, "amount");
        await createInvoice(actor, {
          id: crypto.randomUUID(), hotelId: text(form, "hotelId"), periodStart: text(form, "periodStart"), periodEnd: text(form, "periodEnd"),
          ...(amount.trim() === "" ? {} : { amountPaise: parseRupees(amount) ?? -1 }),
        });
        break;
      }
      case "invoice-paid":
        await markInvoicePaid(actor, { id: text(form, "id"), paidOn: text(form, "paidOn"), note: text(form, "note") });
        break;
      case "invoice-void":
        await voidInvoice(actor, text(form, "id"));
        break;
    }
    return Date.now();
  });
  revalidatePath("/admin/plans");
  revalidatePath("/admin/hotels");
  return result;
}

// ---------------------------------------------------------------------------------- rooms

const optionalRupees = (value: string) => (value.trim() === "" ? null : rupeesToPaise(value));

export async function roomTypeAction(_: FormState<number>, form: FormData): Promise<FormState<number>> {
  const actor = await requireActor();
  const result = await formResult(async () => {
    const id = text(form, "id");
    switch (text(form, "do")) {
      case "add":
        await createRoomType(actor, { name: text(form, "name"), defaultPricePaise: optionalRupees(text(form, "price")) });
        break;
      case "save":
        await updateRoomType(actor, id, { name: text(form, "name"), defaultPricePaise: optionalRupees(text(form, "price")) });
        break;
      case "hide":
        await updateRoomType(actor, id, { hidden: true });
        break;
      case "show":
        await updateRoomType(actor, id, { hidden: false });
        break;
    }
    return Date.now();
  });
  revalidatePath("/hotel/room-types");
  revalidatePath("/hotel/rooms");
  return result;
}

/** The Refresh button of the room list: see refreshRooms. */
export async function refreshRoomsAction() {
  const actor = await requireActor();
  const result = await formResult(() => refreshRooms(actor));
  revalidatePath("/hotel/rooms");
  return result;
}

export async function roomAction(_: FormState<number>, form: FormData): Promise<FormState<number>> {
  const actor = await requireActor();
  const result = await formResult(async () => {
    const id = text(form, "id");
    const fields = () => ({
      number: text(form, "number"), roomTypeId: text(form, "roomTypeId"), pricePaise: rupeesToPaise(text(form, "price")),
      gstRateBp: percentToBp(text(form, "gstRate")), checkInTime: null, checkOutTime: null, // every room uses the hotel's check-in and checkout times
    });
    switch (text(form, "do")) {
      case "add":
        await createRooms(actor, [fields()]);
        break;
      case "save":
        await updateRoom(actor, id, fields());
        break;
      case "hide":
        await updateRoom(actor, id, { hidden: true });
        break;
      case "show":
        await updateRoom(actor, id, { hidden: false });
        break;
      case "bulk": {
        const rows = JSON.parse(text(form, "rows")) as { number: string; price: string }[];
        await createRooms(actor, rows.map((r) => ({
          number: r.number, roomTypeId: text(form, "roomTypeId"), pricePaise: rupeesToPaise(r.price), gstRateBp: percentToBp(text(form, "gstRate")),
        })));
        break;
      }
      case "add-deduction": {
        const kind = text(form, "kind");
        const value = kind === "percent" ? parsePercentBp(text(form, "value")) : parseRupees(text(form, "value"));
        await addDeduction(actor, id, { name: text(form, "name"), kind, value: value ?? -1 });
        break;
      }
      case "remove-deduction":
        await removeDeduction(actor, text(form, "deductionId"));
        break;
      case "copy-deductions":
        await copyDeductions(actor, id, form.getAll("to").map(String));
        break;
    }
    return Date.now();
  });
  revalidatePath("/hotel/rooms", "layout");
  return result;
}
