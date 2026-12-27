"use client";

import { roomAction } from "@/app/actions";
import { ActionForm } from "@/components/action-form";
import { Field, SubmitButton } from "@/components/form";
import { describeDeduction, type RoomRecord, type RoomTypeRecord } from "@/shared/rooms";

export function RoomEditor({
  room, types, brackets, pricesIncludeGst, others,
}: {
  room: RoomRecord;
  types: RoomTypeRecord[];
  brackets: { id: string; name: string }[];
  pricesIncludeGst: boolean;
  others: { id: string; number: string }[];
}) {
  return (
    <>
      <h2>Details</h2>
      <ActionForm action={roomAction} label="Room details" className="card">
        <input type="hidden" name="do" value="save" />
        <input type="hidden" name="id" value={room.id} />
        <Field label="Room number" name="number" defaultValue={room.number} maxLength={12} />
        <div className="field">
          <label>
            <span>Room type</span>
            <select name="roomTypeId" defaultValue={room.roomTypeId}>
              {types.filter((t) => !t.hidden || t.id === room.roomTypeId).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </label>
        </div>
        <Field label="Price per night (₹)" name="price" defaultValue={String(room.pricePaise / 100)} inputMode="decimal"
          hint={pricesIncludeGst ? "This price already includes GST." : "This price is before GST. GST is added on top."} />
        <div className="field">
          <label>
            <span>GST bracket</span>
            <select name="gstBracketId" defaultValue={room.gstBracketId}>
              {brackets.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          </label>
        </div>
        <Field label="Check-in time (empty: the hotel&apos;s)" name="checkInTime" type="time" defaultValue={room.checkInTime ?? ""} required={false} />
        <Field label="Checkout time (empty: the hotel&apos;s)" name="checkOutTime" type="time" defaultValue={room.checkOutTime ?? ""} required={false} />
        <SubmitButton>Save room</SubmitButton>
      </ActionForm>
      <ActionForm action={roomAction} label={room.hidden ? "Show room" : "Hide room"} saved={false}>
        <input type="hidden" name="do" value={room.hidden ? "show" : "hide"} />
        <input type="hidden" name="id" value={room.id} />
        <SubmitButton className="secondary">{room.hidden ? "Show this room" : "Hide this room"}</SubmitButton>
        <small> Hiding keeps past bookings.</small>
      </ActionForm>

      <h2>Deductions</h2>
      <p>Named amounts taken off the price before GST, such as a booking site&apos;s commission.</p>
      <ul className="list">
        {room.deductions.map((d) => (
          <li key={d.id}>
            <div><strong>{d.name}</strong><span>{describeDeduction(d)}</span></div>
            <ActionForm action={roomAction} label={`Remove ${d.name}`} saved={false}>
              <input type="hidden" name="do" value="remove-deduction" />
              <input type="hidden" name="id" value={room.id} />
              <input type="hidden" name="deductionId" value={d.id} />
              <SubmitButton className="secondary">{`Remove ${d.name}`}</SubmitButton>
            </ActionForm>
          </li>
        ))}
      </ul>
      <ActionForm action={roomAction} label="Add a deduction" className="card">
        <input type="hidden" name="do" value="add-deduction" />
        <input type="hidden" name="id" value={room.id} />
        <Field label="Name of the deduction" name="name" maxLength={40} placeholder="Booking site commission" />
        <div className="field">
          <label>
            <span>Kind</span>
            <select name="kind" defaultValue="percent">
              <option value="percent">A percentage of the price</option>
              <option value="fixed">A fixed amount (₹)</option>
            </select>
          </label>
        </div>
        <Field label="Percentage, or amount in ₹" name="value" inputMode="decimal" />
        <SubmitButton>Add deduction</SubmitButton>
      </ActionForm>
      {room.deductions.length > 0 && others.length > 0 && (
        <>
          <h3>Copy these deductions to other rooms</h3>
          <ActionForm action={roomAction} label="Copy deductions" className="card">
            <input type="hidden" name="do" value="copy-deductions" />
            <input type="hidden" name="id" value={room.id} />
            <fieldset className="plain">
              {others.map((o) => (
                <label key={o.id} className="switch">
                  <span>Room {o.number}</span>
                  <input type="checkbox" name="to" value={o.id} />
                </label>
              ))}
            </fieldset>
            <SubmitButton>Copy deductions</SubmitButton>
          </ActionForm>
        </>
      )}
    </>
  );
}
