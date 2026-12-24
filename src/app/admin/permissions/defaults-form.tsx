"use client";

import { useActionState } from "react";
import { saveDefaultsAction } from "@/app/actions";
import { FormError, SubmitButton } from "@/components/form";
import { MANAGER_PERMISSIONS, PERMISSIONS, type HotelRole, type Permission } from "@/shared/permissions";

export function DefaultsForm({ role, saved }: { role: HotelRole; saved: Permission[] }) {
  const [state, action] = useActionState(saveDefaultsAction, {});
  const list = role === "owner" ? PERMISSIONS : MANAGER_PERMISSIONS;
  const areas = [...new Set(list.map((p) => p.area))];
  const title = role === "owner" ? "Owner" : "Manager";
  return (
    <form action={action} className="card" aria-label={`${title} defaults`}>
      <h2>{title}</h2>
      {role === "owner" && (
        <p>Owners must keep adding managers and seeing reports. Those two cannot be switched off.</p>
      )}
      <FormError message={state.error} />
      <input type="hidden" name="role" value={role} />
      {areas.map((area) => (
        <fieldset key={area} className="plain">
          <legend>{area}</legend>
          {list
            .filter((p) => p.area === area)
            .map((p) => {
              const locked = role === "owner" && (p.code === "staff.manage" || p.code === "report.view");
              return (
                <label key={p.code} className="switch">
                  <span>
                    {title} can {p.can}
                  </span>
                  <input
                    type="checkbox"
                    role="switch"
                    name="permission"
                    value={p.code}
                    defaultChecked={saved.includes(p.code)}
                    disabled={locked}
                  />
                  {locked && <input type="hidden" name="permission" value={p.code} />}
                </label>
              );
            })}
        </fieldset>
      ))}
      <SubmitButton>Save {title.toLowerCase()} defaults</SubmitButton>
      {state.done && <p className="notice" role="status">Saved.</p>}
    </form>
  );
}
