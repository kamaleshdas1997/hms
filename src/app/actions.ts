"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { changePassword, logIn, logOut, selectHotel } from "@/server/auth";
import { setDefaults } from "@/server/default-permissions";
import { addBracket, addRate, setRetired, setRule } from "@/server/gst";
import { updateProfile } from "@/server/hotel-profile";
import { removeDevice } from "@/server/devices";
import { reviewHeld } from "@/server/review";
import { requestPasswordReset, resetPassword } from "@/server/password-reset";
import {
  endSupport,
  onboardHotel,
  reactivateHotel,
  startSupport,
  suspendHotel,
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

export async function logInAction(_: FormState, form: FormData): Promise<FormState> {
  const supabase = await getSupabase();
  const result = await formResult(() =>
    logIn(supabase, text(form, "email"), text(form, "password")),
  );
  if (result.error) return { error: result.error };
  redirect("/");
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

export async function startSupportAction(_: FormState, form: FormData): Promise<FormState> {
  const actor = await requireActor();
  const { error } = await formResult(() => startSupport(actor, text(form, "hotelId"), text(form, "reason")));
  if (error) return { error };
  redirect("/hotel");
}

export async function endSupportAction(): Promise<void> {
  await endSupport(await requireActor());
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
      pricesIncludeGst: text(form, "pricesIncludeGst") === "yes",
    });
    return Date.now();
  });
  revalidatePath("/hotel/settings");
  return result;
}

const percentToBp = (value: string) => Math.round(Number(value) * 100);
const rupeesToPaise = (value: string) => Math.round(Number(value) * 100);

export async function gstAction(_: FormState<number>, form: FormData): Promise<FormState<number>> {
  const actor = await requireActor();
  const result = await formResult(async () => {
    switch (text(form, "do")) {
      case "add-bracket":
        await addBracket(actor, { name: text(form, "name"), rateBp: percentToBp(text(form, "rate")), effectiveFrom: text(form, "from") });
        break;
      case "add-rate":
        await addRate(actor, { bracketId: text(form, "bracketId"), rateBp: percentToBp(text(form, "rate")), effectiveFrom: text(form, "from") });
        break;
      case "retire":
        await setRetired(actor, text(form, "bracketId"), true);
        break;
      case "restore":
        await setRetired(actor, text(form, "bracketId"), false);
        break;
      case "rule":
        await setRule(actor, { thresholdPaise: rupeesToPaise(text(form, "threshold")), belowBracketId: text(form, "below"), aboveBracketId: text(form, "above") });
        break;
    }
    return Date.now();
  });
  revalidatePath("/admin/gst");
  return result;
}
