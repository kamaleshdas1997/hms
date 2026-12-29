"use client";

import { useActionState, useState } from "react";
import { saveManagerPermissionsAction } from "@/app/actions";
import { useSavedToast } from "@/components/use-saved-toast";
import { FormError, SubmitButton } from "@/components/form";
import { MANAGER_PERMISSIONS, type Permission } from "@/shared/permissions";
import { Button, Card, Notice, Switch } from "@/components/ui";

const AREAS = [...new Set(MANAGER_PERMISSIONS.map((p) => p.area))];

export function PermissionsForm({ saved }: { saved: Permission[] }) {
  const [state, action] = useActionState(saveManagerPermissionsAction, {});
  useSavedToast(state.done);
  /** Switches the owner moved since the last save. */
  const [changes, setChanges] = useState<Partial<Record<Permission, boolean>>>({});
  const [askingReset, setAskingReset] = useState(false);
  const [shownSave, setShownSave] = useState(state.done);
  if (state.done !== shownSave) {
    setShownSave(state.done);
    if (state.done) {
      setChanges({});
      setAskingReset(false);
    }
  }

  const isOn = (code: Permission) => changes[code] ?? saved.includes(code);
  const changed = MANAGER_PERMISSIONS.some((p) => isOn(p.code) !== saved.includes(p.code));

  return (
    <>
      <FormError message={state.error} />
      <form action={action}>
        {MANAGER_PERMISSIONS.filter((p) => isOn(p.code)).map((p) => (
          <input key={p.code} type="hidden" name="permission" value={p.code} />
        ))}
        {AREAS.map((area) => (
          <Card as="fieldset" key={area}>
            <legend>{area}</legend>
            {MANAGER_PERMISSIONS.filter((p) => p.area === area).map((p) => (
              <div key={p.code}>
                <Switch>
                  <span>Manager can {p.can}</span>
                  <input
                    type="checkbox"
                    role="switch"
                    checked={isOn(p.code)}
                    onChange={(e) => setChanges({ ...changes, [p.code]: e.target.checked })}
                  />
                </Switch>
                {p.warning && isOn(p.code) && !saved.includes(p.code) && (
                  <Notice tone="warning" role="alert">{p.warning}</Notice>
                )}
              </div>
            ))}
          </Card>
        ))}
        <SubmitButton>Save changes</SubmitButton>
      </form>
      <div className="mt-3">
      {askingReset ? (
        <Card as="form" action={action}>
          <p>This replaces your choices with the set a new hotel starts with.</p>
          <input type="hidden" name="intent" value="reset" />
          <SubmitButton variant="danger">Yes, reset</SubmitButton>{" "}
          <Button variant="secondary" type="button" onClick={() => setAskingReset(false)}>
            Keep my choices
          </Button>
        </Card>
      ) : (
        <Button variant="secondary" onClick={() => setAskingReset(true)}>
          Reset to default
        </Button>
      )}
      </div>
    </>
  );
}
