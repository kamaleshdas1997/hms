"use client";

import { roomTypeAction } from "@/app/actions";
import { ActionForm } from "@/components/action-form";
import { Field, SubmitButton } from "@/components/form";
import type { RoomTypeRecord } from "@/shared/rooms";
import { List } from "@/components/ui";

const rupees = (paise: number | null) => (paise === null ? "" : String(paise / 100));

export function RoomTypeForms({ types }: { types: RoomTypeRecord[] }) {
  return (
    <>
      <List>
        {types.map((t) => (
          <li key={t.id}>
            <ActionForm action={roomTypeAction} label={`Edit ${t.name}`}>
              <input type="hidden" name="do" value="save" />
              <input type="hidden" name="id" value={t.id} />
              <Field label={`Name of ${t.name}`} name="name" defaultValue={t.name} maxLength={60} />
              <Field label={`Usual price of ${t.name} (₹ per night)`} name="price" defaultValue={rupees(t.defaultPricePaise)} required={false} inputMode="decimal" />
              <SubmitButton variant="secondary">Save {t.name}</SubmitButton>
              {t.hidden && <strong> Hidden</strong>}
            </ActionForm>
            <ActionForm action={roomTypeAction} label={`${t.hidden ? "Show" : "Hide"} ${t.name}`} saved={false}>
              <input type="hidden" name="do" value={t.hidden ? "show" : "hide"} />
              <input type="hidden" name="id" value={t.id} />
              <SubmitButton variant="secondary">{t.hidden ? `Show ${t.name}` : `Hide ${t.name}`}</SubmitButton>
            </ActionForm>
          </li>
        ))}
      </List>
      <h2>Add a room type</h2>
      <ActionForm action={roomTypeAction} label="Add a room type" card>
        <input type="hidden" name="do" value="add" />
        <Field label="Name" name="name" maxLength={60} placeholder="Double" />
        <Field label="Usual price (₹ per night)" name="price" required={false} inputMode="decimal" />
        <SubmitButton>Add room type</SubmitButton>
      </ActionForm>
    </>
  );
}
