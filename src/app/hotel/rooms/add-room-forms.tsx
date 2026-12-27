"use client";

import { useMemo, useState } from "react";
import { roomAction } from "@/app/actions";
import { ActionForm } from "@/components/action-form";
import { Field, SubmitButton } from "@/components/form";
import { parseRupees, suggestBracket, type SuggestionRule } from "@/shared/money";
import type { RoomTypeRecord } from "@/shared/rooms";

interface Props {
  types: RoomTypeRecord[];
  brackets: { id: string; name: string }[];
  rule: SuggestionRule;
  pricesIncludeGst: boolean;
  existing: string[];
}

const priceHint = (includes: boolean) => (includes ? "This price already includes GST." : "This price is before GST. GST is added on top.");

/** The type, price and bracket fields. The type fills in its usual price, and the price suggests a bracket. */
function useRoomFields({ types, rule, brackets }: Props) {
  const [typeId, setTypeId] = useState(types[0]?.id ?? "");
  const [price, setPrice] = useState(() => (types[0]?.defaultPricePaise ? String(types[0].defaultPricePaise / 100) : ""));
  const [bracket, setBracket] = useState<string | null>(null); // null: follow the suggestion
  const paise = parseRupees(price);
  const suggested = paise === null ? brackets[0]?.id ?? "" : suggestBracket(paise, rule);
  const chosen = bracket ?? suggested;
  return {
    typeId, price, chosen, suggested,
    pickType: (id: string) => {
      setTypeId(id);
      const usual = types.find((t) => t.id === id)?.defaultPricePaise;
      if (usual != null) setPrice(String(usual / 100));
    },
    setPrice,
    pickBracket: setBracket,
  };
}

function Fields({ props, f }: { props: Props; f: ReturnType<typeof useRoomFields> }) {
  return (
    <>
      <div className="field">
        <label>
          <span>Room type</span>
          <select name="roomTypeId" value={f.typeId} onChange={(e) => f.pickType(e.target.value)} required>
            {props.types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </label>
      </div>
      <Field label="Price per night (₹)" name="price" value={f.price} onChange={(e) => f.setPrice(e.target.value)} inputMode="decimal" hint={priceHint(props.pricesIncludeGst)} />
      <div className="field">
        <label>
          <span>GST bracket</span>
          <select name="gstBracketId" value={f.chosen} onChange={(e) => f.pickBracket(e.target.value)} required>
            {props.brackets.map((b) => (
              <option key={b.id} value={b.id}>{b.name}{b.id === f.suggested ? " (suggested)" : ""}</option>
            ))}
          </select>
        </label>
      </div>
    </>
  );
}

export function AddRoomForms(props: Props) {
  if (!props.types.length) return <p>Add a room type first (Room types in the menu), then rooms.</p>;
  return (
    <>
      <h2>Add a room</h2>
      <AddOne {...props} />
      <h2>Add several rooms at once</h2>
      <Bulk {...props} />
    </>
  );
}

function AddOne(props: Props) {
  const f = useRoomFields(props);
  return (
    <ActionForm action={roomAction} label="Add a room" className="card">
      <input type="hidden" name="do" value="add" />
      <Field label="Room number" name="number" maxLength={12} />
      <Fields props={props} f={f} />
      <Field label="Check-in time (leave empty for the hotel's)" name="checkInTime" type="time" required={false} />
      <Field label="Checkout time (leave empty for the hotel's)" name="checkOutTime" type="time" required={false} />
      <SubmitButton>Add room</SubmitButton>
    </ActionForm>
  );
}

function Bulk(props: Props) {
  const f = useRoomFields(props);
  const [count, setCount] = useState("10");
  const [start, setStart] = useState("101");
  const [rows, setRows] = useState<{ number: string; price: string }[] | null>(null);

  const make = () => {
    const n = Math.max(0, Math.min(500, Number.parseInt(count, 10) || 0));
    const first = Number.parseInt(start, 10);
    const prefix = start.replace(/\d+$/, "");
    const digits = (/\d+$/.exec(start)?.[0] ?? "").length;
    setRows(Array.from({ length: n }, (_, i) => ({
      number: Number.isNaN(first) ? `${start}${i + 1}` : `${prefix}${String(first + i).padStart(digits, "0")}`,
      price: f.price,
    })));
  };

  // Duplicate numbers, in the list or already in the hotel, are pointed out before anything is saved.
  const problems = useMemo(() => {
    const taken = new Set(props.existing.map((n) => n.trim().toUpperCase()));
    const seen = new Map<string, number>();
    (rows ?? []).forEach((r) => seen.set(r.number.trim().toUpperCase(), (seen.get(r.number.trim().toUpperCase()) ?? 0) + 1));
    return (rows ?? []).map((r) => {
      const key = r.number.trim().toUpperCase();
      if (!key) return "Enter a number";
      if (taken.has(key)) return "Already exists";
      if ((seen.get(key) ?? 0) > 1) return "Used twice here";
      if (parseRupees(r.price) === null) return "Enter a price";
      return "";
    });
  }, [rows, props.existing]);
  const bad = problems.some(Boolean);

  return (
    <ActionForm action={roomAction} label="Add several rooms" className="card">
      <input type="hidden" name="do" value="bulk" />
      <input type="hidden" name="rows" value={JSON.stringify(rows ?? [])} />
      <Fields props={props} f={f} />
      <Field label="How many rooms" name="count" type="number" min={1} max={500} value={count} onChange={(e) => setCount(e.target.value)} />
      <Field label="First room number" name="start" value={start} onChange={(e) => setStart(e.target.value)} hint="Like 101. The rest count up from it." />
      <button type="button" className="secondary" onClick={make}>Preview rooms</button>
      {rows && (
        <>
          <div className="table-scroll" tabIndex={0}>
          <table aria-label="Preview of the rooms">
            <thead><tr><th>Room number</th><th>Price per night (₹)</th><th /></tr></thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i}>
                  <td><input aria-label={`Number of row ${i + 1}`} value={r.number} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, number: e.target.value } : x)))} /></td>
                  <td><input aria-label={`Price of row ${i + 1}`} value={r.price} inputMode="decimal" onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, price: e.target.value } : x)))} /></td>
                  <td>{problems[i] && <strong role="alert">{problems[i]}</strong>}</td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
          {bad && <p className="notice error" role="alert">Fix the rooms marked above. Nothing is saved until they are fixed.</p>}
          <SubmitButton>{`Add ${rows.length} rooms`}</SubmitButton>
        </>
      )}
    </ActionForm>
  );
}
