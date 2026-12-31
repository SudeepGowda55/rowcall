"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { formatFils } from "@/engine/values/money.ts";
import type { RowView, RunView } from "./api.ts";
import { n } from "./format.ts";

const PERSONAL = new Set(["borrowerName", "phone", "nationalId"]);

type FixResult = { ok: true } | { ok: false; message: string };

/** The rows held back from the current file, each with its reason, the raw cell and a fix form. */
export function HeldRows({
  run,
  rows,
  openRow,
  onOpen,
  onFix,
}: {
  run: RunView;
  rows: RowView[];
  openRow: number | null;
  onOpen: (rowNumber: number | null) => void;
  onFix: (rowNumber: number, values: Record<string, string>) => Promise<FixResult>;
}) {
  const canFix = run.status === "closed" || run.status === "does_not_add_up";
  const held = rows.filter((r) => r.outcome === "held");
  const fixed = rows.filter((r) => r.outcome !== "held");
  return (
    <section className="panel" aria-labelledby="held-h">
      <h2 id="held-h" className="panel-h">
        Held back {held.length > 0 ? <span className="count num">{n(held.length)}</span> : null}
      </h2>
      {rows.length === 0 ? (
        <p className="muted">No rows held back from this file{counting(run) ? " so far" : ""}.</p>
      ) : (
        <>
          <p className="fine">
            {canFix ? "Open a row to fix it. Only that row goes through again, and the totals are checked again." : "Rows can be fixed once the file has finished loading."}
          </p>
          <div className="table-scroll held-scroll" data-lenis-prevent>
            <table className="table held-table">
              <thead>
                <tr>
                  <th scope="col">Row</th>
                  <th scope="col">Account</th>
                  <th scope="col">Why it was held back</th>
                  <th scope="col">
                    <span className="sr-only">Action</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {held.map((r) => (
                  <HeldRow key={r.rowNumber} row={r} run={run} canFix={canFix} open={openRow === r.rowNumber} onOpen={onOpen} onFix={onFix} />
                ))}
              </tbody>
            </table>
          </div>
          {fixed.length > 0 ? (
            <p className="fine fixed-note">
              Fixed by a person: {fixed.map((r) => `row ${r.rowNumber}`).join(", ")}.
            </p>
          ) : null}
        </>
      )}
    </section>
  );
}

const counting = (run: RunView) => run.status === "loading" || run.status === "staging" || run.status === "ready";

function HeldRow({ row, run, canFix, open, onOpen, onFix }: { row: RowView; run: RunView; canFix: boolean; open: boolean; onOpen: (r: number | null) => void; onFix: (rowNumber: number, values: Record<string, string>) => Promise<FixResult> }) {
  const ref = useRef<HTMLTableRowElement>(null);
  useEffect(() => {
    if (open) ref.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [open]);
  const raw = row.problems.find((p) => p.rawCell !== "")?.rawCell;
  return (
    <>
      <tr ref={ref} className={open ? "is-open" : undefined}>
        <td className="num">{row.rowNumber}</td>
        <td className="mono">{row.accountRef ?? "(none)"}</td>
        <td>
          {row.reason}
          {raw !== undefined ? (
            <>
              {" "}
              <code className="cell">{raw}</code>
            </>
          ) : null}
        </td>
        <td>
          <button type="button" className="btn btn-small" aria-expanded={open} aria-controls={`fix-${row.rowNumber}`} disabled={!canFix} onClick={() => onOpen(open ? null : row.rowNumber)}>
            {open ? "Close" : "Fix"}
          </button>
        </td>
      </tr>
      {open ? (
        <tr className="fix-row">
          <td colSpan={4}>
            <FixForm row={row} run={run} onFix={onFix} onClose={() => onOpen(null)} />
          </td>
        </tr>
      ) : null}
    </>
  );
}

function FixForm({ row, run, onFix, onClose }: { row: RowView; run: RunView; onFix: (rowNumber: number, values: Record<string, string>) => Promise<FixResult>; onClose: () => void }) {
  const mapped = run.columns.filter((c) => c.field !== null);
  const problemFields = [...new Set(row.problems.map((p) => p.field).filter((f): f is NonNullable<typeof f> => f !== null))];
  const [extra, setExtra] = useState<string>(problemFields.length === 0 ? (mapped.find((c) => c.field === "accountRef")?.field ?? mapped[0]?.field ?? "accountRef") : "");
  const fields = problemFields.length > 0 ? problemFields : [extra];
  // Non-personal raw cells are filled in to edit. A row held for a conflicting duplicate has no bad cell, so it
  // starts with its account reference, which can be sent as it is or changed.
  const [values, setValues] = useState<Record<string, string>>(() => ({
    ...(problemFields.length === 0 && row.accountRef ? { accountRef: row.accountRef } : {}),
    ...Object.fromEntries(row.problems.filter((p) => p.field && !PERSONAL.has(p.field)).map((p) => [p.field!, p.rawCell])),
  }));
  const [state, setState] = useState<{ busy: boolean; message: string | null }>({ busy: false, message: null });
  const firstInput = useRef<HTMLInputElement>(null);
  useEffect(() => firstInput.current?.focus(), []);

  const m = run.reconcile?.money;
  const hint =
    m && m.difference > 0 && m.heldWithoutAmount === 1 && row.outstanding === null && problemFields.includes("outstandingBalance")
      ? `The file's own total is ${formatFils(m.difference)} more than the rows that were read, and this is the only row without a readable amount.`
      : null;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const send = Object.fromEntries(fields.filter((f) => f).map((f) => [f, values[f] ?? ""]));
    setState({ busy: true, message: null });
    const r = await onFix(row.rowNumber, send);
    if (r.ok) onClose();
    else setState({ busy: false, message: r.message });
  };

  const label = (f: string) => mapped.find((c) => c.field === f)?.fieldLabel ?? f;
  return (
    <form id={`fix-${row.rowNumber}`} className="fix-form" onSubmit={submit} aria-label={`Fix row ${row.rowNumber}`}>
      {problemFields.length === 0 ? (
        <label className="field">
          <span>Value to correct</span>
          <select value={extra} onChange={(e) => setExtra(e.target.value)}>
            {mapped.map((c) => (
              <option key={c.field} value={c.field!}>
                {c.fieldLabel}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      {fields.map((f, i) => (
        <label key={f} className="field">
          <span>
            {label(f)}
            {PERSONAL.has(f) ? <span className="fine"> (personal data is masked, so type the full value)</span> : null}
          </span>
          <input
            ref={i === 0 ? firstInput : undefined}
            className="mono"
            value={values[f] ?? ""}
            onChange={(e) => setValues((v) => ({ ...v, [f]: e.target.value }))}
            placeholder={f === "phone" ? "+971 50 000 1234" : f === "dueDate" ? "21/06/2026" : undefined}
            maxLength={200}
            autoComplete="off"
            required
          />
        </label>
      ))}
      {hint ? <p className="fine hint">{hint}</p> : null}
      {state.message ? (
        <p className="form-error" role="alert">
          {state.message}
        </p>
      ) : null}
      <div className="fix-actions">
        <button type="submit" className="btn btn-primary btn-small" disabled={state.busy}>
          {state.busy ? "Sending…" : "Send this row again"}
        </button>
        <button type="button" className="btn btn-small" onClick={onClose}>
          Cancel
        </button>
      </div>
    </form>
  );
}
