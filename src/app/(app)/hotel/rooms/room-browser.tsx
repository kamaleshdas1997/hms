"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { ArrowRight, BedDouble, Search } from "lucide-react";
import { Chip, Labeled, type ChipTone } from "@/components/ui";
import { rupees } from "@/shared/money";
import { roomEconomics } from "@/shared/rooms";

export interface RoomCard {
  id: string;
  number: string;
  typeId: string;
  typeName: string;
  pricePaise: number;
  gstRateBp: number;
  hidden: boolean;
  status: "clean" | "dirty" | "repair";
  note: string;
}

const STATUS: Record<RoomCard["status"], { label: string; tone: ChipTone }> = {
  clean: { label: "Clean", tone: "good" },
  dirty: { label: "Dirty", tone: "warning" },
  repair: { label: "Under repair", tone: "danger" },
};

/**
 * Every room as a card, with a search box and filters by type and by state. A person who may edit rooms gets a link on each
 * card; everyone else sees the same cards to read.
 */
export function RoomBrowser({ rooms, types, canEdit, gstRegistered }: {
  rooms: RoomCard[]; types: { id: string; name: string }[]; canEdit: boolean; gstRegistered: boolean;
}) {
  const [query, setQuery] = useState("");
  const [type, setType] = useState("all");
  const [state, setState] = useState("all");
  const [hidden, setHidden] = useState(false);
  const found = useMemo(() => {
    const q = query.trim().toUpperCase();
    return rooms.filter((r) =>
      (hidden || !r.hidden) && (!q || r.number.toUpperCase().includes(q) || r.typeName.toUpperCase().includes(q))
      && (type === "all" || r.typeId === type) && (state === "all" || r.status === state));
  }, [rooms, query, type, state, hidden]);
  const hiddenCount = rooms.filter((r) => r.hidden).length;

  return (
    <section aria-label="Rooms">
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <Labeled as="div" className="relative mb-0 min-w-52 flex-1">
          <label>
            <span>Find a room</span>
            <Search className="pointer-events-none absolute bottom-3 left-3 size-4 text-muted-foreground" aria-hidden="true" />
            <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Room number or type" className="pl-9" />
          </label>
        </Labeled>
        <Labeled as="div" className="mb-0 w-40">
          <label>
            <span>Type</span>
            <select value={type} onChange={(e) => setType(e.target.value)}>
              <option value="all">All types</option>
              {types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </label>
        </Labeled>
        <Labeled as="div" className="mb-0 w-40">
          <label>
            <span>State</span>
            <select value={state} onChange={(e) => setState(e.target.value)}>
              <option value="all">Any state</option>
              <option value="clean">Clean</option>
              <option value="dirty">Dirty</option>
              <option value="repair">Under repair</option>
            </select>
          </label>
        </Labeled>
        {hiddenCount > 0 && (
          <label className="mb-2 flex min-h-11 cursor-pointer items-center gap-2 text-sm font-medium">
            <input type="checkbox" checked={hidden} onChange={(e) => setHidden(e.target.checked)} />
            Show {hiddenCount} hidden
          </label>
        )}
      </div>
      <p role="status" className="mb-3 text-sm text-muted-foreground">{found.length} {found.length === 1 ? "room" : "rooms"}</p>
      {found.length === 0 ? (
        <p className="rounded-xl border border-dashed border-line p-8 text-center text-muted-foreground">No room matches. Change the search or the filters.</p>
      ) : (
        <ul className="m-0 grid list-none grid-cols-1 gap-3 p-0 sm:grid-cols-2 xl:grid-cols-3">
          {found.map((r) => {
            const price = roomEconomics({ pricePaise: r.pricePaise, gstRateBp: r.gstRateBp, deductions: [] }, { gstRegistered, pricesIncludeGst: false }).price;
            const s = STATUS[r.status];
            return (
              <li key={r.id} className="flex flex-col gap-3 rounded-xl border border-line bg-card p-5 shadow-sm transition-shadow hover:shadow-md">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-3">
                    <span aria-hidden="true" className="grid size-10 place-items-center rounded-lg bg-secondary"><BedDouble className="size-5" /></span>
                    <div>
                      <strong className="block text-lg leading-6">Room {r.number}</strong>
                      <span className="text-sm text-muted-foreground">{r.typeName}</span>
                    </div>
                  </div>
                  <div className="flex flex-wrap justify-end gap-1.5">
                    {r.hidden && <Chip tone="neutral">Hidden</Chip>}
                    <Chip tone={s.tone}>{s.label}</Chip>
                  </div>
                </div>
                <dl className="m-0 grid grid-cols-3 gap-2 border-t border-line pt-3 text-sm">
                  <div><dt className="text-xs text-muted-foreground">Price per night</dt><dd className="m-0 font-semibold">{rupees(r.pricePaise)}</dd></div>
                  <div><dt className="text-xs text-muted-foreground">GST</dt><dd className="m-0 font-semibold">{gstRegistered ? `${r.gstRateBp / 100}%` : "None"}</dd></div>
                  <div><dt className="text-xs text-muted-foreground">Guest pays</dt><dd className="m-0 font-semibold">{rupees(price.totalPaise)}</dd></div>
                </dl>
                {r.status !== "clean" && r.note && <p className="m-0 text-xs text-muted-foreground">{r.note}</p>}
                {canEdit && (
                  <Link href={`/hotel/rooms/${r.id}`} aria-label={`Open room ${r.number}`} className="mt-auto inline-flex items-center gap-1 text-sm font-medium">
                    Open <ArrowRight className="size-4" aria-hidden="true" />
                  </Link>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
