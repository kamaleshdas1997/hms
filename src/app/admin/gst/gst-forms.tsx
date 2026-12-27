"use client";

import { useActionState } from "react";
import { gstAction } from "@/app/actions";
import { Field, FormError, SubmitButton } from "@/components/form";
import type { GstBracket, SuggestionRule } from "@/shared/money";

const percent = (bp: number) => `${bp / 100}%`;

function Act({ children, label, className }: { children: React.ReactNode; label: string; className?: string }) {
  const [state, action] = useActionState(gstAction, {});
  return (
    <form action={action} aria-label={label} className={className}>
      <FormError message={state.error} />
      {children}
    </form>
  );
}

export function GstForms({ brackets, rule }: { brackets: GstBracket[]; rule: SuggestionRule }) {
  const open = brackets.filter((b) => !b.retired);
  return (
    <>
      <ul className="list">
        {brackets.map((b) => (
          <li key={b.id}>
            <div>
              <strong>{b.name}{b.retired && " (retired)"}</strong>
              {b.rates.map((r) => (
                <span key={r.effectiveFrom}>{percent(r.rateBp)} from {r.effectiveFrom}</span>
              ))}
            </div>
            <Act label={`Change rate of ${b.name}`}>
              <input type="hidden" name="do" value="add-rate" />
              <input type="hidden" name="bracketId" value={b.id} />
              {!b.retired && (
                <>
                  <Field label={`New rate for ${b.name} (%)`} name="rate" type="number" step="0.01" min="0" max="100" />
                  <Field label={`Starts on (${b.name})`} name="from" type="date" />
                  <SubmitButton className="secondary">Add rate</SubmitButton>
                </>
              )}
            </Act>
            <Act label={`${b.retired ? "Restore" : "Retire"} ${b.name}`}>
              <input type="hidden" name="do" value={b.retired ? "restore" : "retire"} />
              <input type="hidden" name="bracketId" value={b.id} />
              <SubmitButton className="secondary">{b.retired ? `Restore ${b.name}` : `Retire ${b.name}`}</SubmitButton>
            </Act>
          </li>
        ))}
      </ul>
      <h2>Add a bracket</h2>
      <Act label="Add a bracket" className="card">
        <input type="hidden" name="do" value="add-bracket" />
        <Field label="Name" name="name" placeholder="12%" maxLength={40} />
        <Field label="Rate (%)" name="rate" type="number" step="0.01" min="0" max="100" />
        <Field label="Starts on" name="from" type="date" />
        <SubmitButton>Add bracket</SubmitButton>
      </Act>
      <h2>Which bracket to suggest</h2>
      <p>For a room&apos;s price per night. The owner can still choose another bracket for a room.</p>
      <Act label="Suggestion rule" className="card">
        <input type="hidden" name="do" value="rule" />
        <Field label="Price limit per night (₹)" name="threshold" type="number" step="0.01" min="0" defaultValue={rule.thresholdPaise / 100} />
        <div className="field">
          <label>
            <span>Up to the limit, suggest</span>
            <select name="below" defaultValue={rule.belowBracketId}>
              {open.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          </label>
        </div>
        <div className="field">
          <label>
            <span>Above the limit, suggest</span>
            <select name="above" defaultValue={rule.aboveBracketId}>
              {open.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          </label>
        </div>
        <SubmitButton>Save rule</SubmitButton>
      </Act>
    </>
  );
}
