"use client";

import { useMemo, useState } from "react";
import { roomAction } from "@/app/actions";
import { ActionForm } from "@/components/action-form";
import { Field, SubmitButton } from "@/components/form";
import { GstRateField } from "./gst-rate-field";
import { parseRupees, usualGstRateBp } from "@/shared/money";
import { parseRoomNumbers, type RoomTypeRecord } from "@/shared/rooms";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/shadcn/tabs";
import { Button, Labeled, Notice, Switch, TableScroll } from "@/components/ui";

interface Props {
  types: RoomTypeRecord[];
  existing: string[];
}

/** The type, price and GST fields. The type fills in its usual price, and the price fills in the usual GST rate until the owner types one. */
function useRoomFields({ types }: Props) {
  const [typeId, setTypeId] = useState(types[0]?.id ?? "");
  const [price, setPrice] = useState(() => (types[0]?.defaultPricePaise ? String(types[0].defaultPricePaise / 100) : ""));
  const [typedRate, setRate] = useState<string | null>(null); // null: follow the usual rate for the price
  const paise = parseRupees(price);
  const gstRate = typedRate ?? (paise === null ? "" : String(usualGstRateBp(paise) / 100));
  return {
    typeId, price, gstRate,
    pickType: (id: string) => {
      setTypeId(id);
      const usual = types.find((t) => t.id === id)?.defaultPricePaise;
      if (usual != null) setPrice(String(usual / 100));
    },
    setPrice,
    setRate,
  };
}

function Fields({ props, f }: { props: Props; f: ReturnType<typeof useRoomFields> }) {
  return (
    <>
      <Labeled as="div">
        <label>
          <span>Room type</span>
          <select name="roomTypeId" value={f.typeId} onChange={(e) => f.pickType(e.target.value)} required>
            {props.types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </label>
      </Labeled>
      <Field label="Price per night (₹)" name="price" value={f.price} onChange={(e) => f.setPrice(e.target.value)} inputMode="decimal" hint="Before GST. GST is added on top." />
      <GstRateField value={f.gstRate} onChange={(e) => f.setRate(e.target.value)} />
    </>
  );
}

export function AddRoomForms(props: Props) {
  return (
    <Tabs defaultValue="one">
      <TabsList className="mb-4 w-full">
        <TabsTrigger value="one">One room</TabsTrigger>
        <TabsTrigger value="many">Several rooms</TabsTrigger>
      </TabsList>
      <TabsContent value="one"><AddOne {...props} /></TabsContent>
      <TabsContent value="many"><Bulk {...props} /></TabsContent>
    </Tabs>
  );
}

function AddOne(props: Props) {
  const f = useRoomFields(props);
  return (
    <ActionForm action={roomAction} label="Add a room">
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
  const [custom, setCustom] = useState(false);
  const [list, setList] = useState("");
  const [rows, setRows] = useState<{ number: string; price: string }[] | null>(null);

  const make = () => {
    if (custom) {
      setRows(parseRoomNumbers(list).slice(0, 500).map((number) => ({ number, price: f.price })));
      return;
    }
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
    <ActionForm action={roomAction} label="Add several rooms">
      <input type="hidden" name="do" value="bulk" />
      <input type="hidden" name="rows" value={JSON.stringify(rows ?? [])} />
      <Fields props={props} f={f} />
      <Switch>
        <span>Type my own room numbers</span>
        <input type="checkbox" checked={custom} onChange={(e) => { setCustom(e.target.checked); setRows(null); }} />
      </Switch>
      {custom ? (
        <Labeled as="div">
          <label>
            <span>Room numbers</span>
            <textarea name="numbers" rows={3} value={list} onChange={(e) => setList(e.target.value)} placeholder="101, 102, 201A, G-1" />
          </label>
          <small>Separate them with commas or new lines. You can paste a list.</small>
        </Labeled>
      ) : (
        <>
          <Field label="How many rooms" name="count" type="number" min={1} max={500} value={count} onChange={(e) => setCount(e.target.value)} />
          <Field label="First room number" name="start" value={start} onChange={(e) => setStart(e.target.value)} hint="Like 101. The rest count up from it." />
        </>
      )}
      <Button variant="secondary" type="button" onClick={make}>Preview rooms</Button>
      {rows && (
        <>
          <TableScroll tabIndex={0}>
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
          </TableScroll>
          {bad && <Notice tone="error" role="alert">Fix the rooms marked above. Nothing is saved until they are fixed.</Notice>}
          <SubmitButton>{`Add ${rows.length} rooms`}</SubmitButton>
        </>
      )}
    </ActionForm>
  );
}
