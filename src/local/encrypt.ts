import type { DBCore, DBCoreTable, Middleware } from "dexie";
import { openJson, sealJson } from "./crypto";

interface Sealed {
  $enc?: string;
  [field: string]: unknown;
}

/**
 * Keeps what the device stores unreadable without the key. Dexie middleware: every row is saved with
 * only its key and indexed fields in the clear (the database needs them to find rows, and they are ids
 * and dates) and everything else sealed in `$enc`. Rows come back whole.
 * Dexie's `modify()` and `update()` read through cursors, which this does not open: use `get` and `put`.
 * It uses a synchronous cipher on purpose: asynchronous crypto would close the database transaction.
 */
export function encryption(key: Uint8Array): Middleware<DBCore> {
  return {
    stack: "dbcore",
    name: "hms-encryption",
    create(down) {
      return {
        ...down,
        table(name: string): DBCoreTable {
          const table = down.table(name);
          const plain = new Set<string>();
          for (const path of [table.schema.primaryKey.keyPath, ...table.schema.indexes.map((i) => i.keyPath)]) {
            for (const part of Array.isArray(path) ? path : [path]) if (typeof part === "string") plain.add(part);
          }
          const hide = (row: Record<string, unknown>): Sealed => {
            const out: Sealed = {};
            for (const field of plain) if (field in row) out[field] = row[field];
            out.$enc = sealJson(key, row);
            return out;
          };
          const show = (row: Sealed | undefined) => {
            if (!row || typeof row.$enc !== "string") return row;
            const whole = openJson<Record<string, unknown>>(key, row.$enc);
            for (const field of plain) if (field in row) whole[field] = row[field]; // keys the database made
            return whole;
          };
          return {
            ...table,
            async mutate(request) {
              if (request.type === "add" || request.type === "put") {
                return table.mutate({ ...request, values: request.values.map(hide) });
              }
              return table.mutate(request);
            },
            async get(request) {
              return show(await table.get(request));
            },
            async getMany(request) {
              return (await table.getMany(request)).map(show);
            },
            async query(request) {
              const response = await table.query(request);
              if (request.values !== false) response.result = response.result.map(show);
              return response;
            },
          };
        },
      };
    },
  };
}
