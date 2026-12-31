"use client";

import { useState, type FormEvent } from "react";
import type { RunView } from "./api.ts";

type Field = NonNullable<RunView["columns"][number]["field"]>;

/** Columns the engine was not sure about: its top guesses, three masked sample values, and a choice. */
export function ColumnsPanel({ run, busy, onSubmit }: { run: RunView; busy: boolean; onSubmit: (answers: Array<{ position: number; field: Field | null }>) => void }) {
  const unclear = run.columns.filter((c) => c.decision === "person");
  const [choice, setChoice] = useState<Record<number, string>>(() =>
    Object.fromEntries(unclear.map((c) => [c.position, c.candidates[0]?.field ?? "aside"])),
  );
  const submit = (e: FormEvent) => {
    e.preventDefault();
    onSubmit(unclear.map((c) => ({ position: c.position, field: choice[c.position] === "aside" ? null : (choice[c.position] as Field) })));
  };
  return (
    <section className="panel panel-attention" aria-labelledby="columns-h">
      <h2 id="columns-h" className="panel-h">
        {unclear.length === 1 ? "One column needs a person" : `${unclear.length} columns need a person`}
      </h2>
      <p>Nothing is loaded until you say what {unclear.length === 1 ? "this column holds" : "these columns hold"}. Your answer is saved as a new format version for the lender.</p>
      <form onSubmit={submit} className="columns-form">
        {unclear.map((c) => (
          <fieldset key={c.position} className="column-q">
            <legend>
              <span className="mono">&ldquo;{c.header}&rdquo;</span> in column {c.position + 1}
            </legend>
            <p className="fine">{c.because}</p>
            <p className="samples">
              Sample values:{" "}
              {c.samples.map((s, i) => (
                <code key={i} className="cell">
                  {s || "(empty)"}
                </code>
              ))}
            </p>
            <div className="choices">
              {c.candidates.map((cand) => (
                <label key={cand.field} className="choice">
                  <input
                    type="radio"
                    name={`col-${c.position}`}
                    value={cand.field}
                    checked={choice[c.position] === cand.field}
                    onChange={() => setChoice((x) => ({ ...x, [c.position]: cand.field }))}
                  />
                  <span>
                    {cand.label} <span className="score num">{Math.round(cand.score * 100)}% match</span>
                  </span>
                </label>
              ))}
              <label className="choice">
                <input type="radio" name={`col-${c.position}`} value="aside" checked={choice[c.position] === "aside"} onChange={() => setChoice((x) => ({ ...x, [c.position]: "aside" }))} />
                <span>Keep it aside; do not load this column</span>
              </label>
            </div>
          </fieldset>
        ))}
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? "Saving…" : "Use these columns and load"}
        </button>
      </form>
      <ColumnTable run={run} />
    </section>
  );
}

/** How every column of the file was matched, for anyone who wants to check. */
export function ColumnTable({ run }: { run: RunView }) {
  return (
    <details className="details">
      <summary>How each column was matched ({run.columns.length})</summary>
      <div className="table-scroll" data-lenis-prevent>
        <table className="table">
          <thead>
            <tr>
              <th scope="col">Header in the file</th>
              <th scope="col">Loaded as</th>
              <th scope="col">Why</th>
            </tr>
          </thead>
          <tbody>
            {run.columns.map((c) => (
              <tr key={c.position}>
                <td className="mono">{c.header || "(no header)"}</td>
                <td>{c.decision === "person" ? "Waiting for a person" : (c.fieldLabel ?? "Kept aside")}</td>
                <td className="fine">{c.because}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

const ACTION_TEXT = {
  accept: { label: "Accept as the new format", help: "Load this file as it is and remember this way of writing it for next time." },
  convert: { label: "Convert to the old format", help: "Read this file the old way (for example, divide by 100) and keep the lender's format as it was." },
  reject: { label: "Reject this file", help: "Load nothing from it. The lender has to send a corrected file." },
} as const;

/** A run stopped by a risky change: what changed in one sentence, old against new, and the three actions. */
export function ChangePanel({ run, busy, onDecide }: { run: RunView; busy: string | null; onDecide: (action: "accept" | "convert" | "reject") => void }) {
  const risky = run.changes.filter((c) => c.risky);
  const safe = run.changes.filter((c) => !c.risky);
  return (
    <section className="panel panel-stop" aria-labelledby="change-h">
      <h2 id="change-h" className="panel-h">
        Stopped before loading anything
      </h2>
      {risky.map((ch, i) => (
        <div key={i} className="change">
          <p className="change-sentence">{ch.sentence}</p>
          {ch.examples.length > 0 ? (
            <div className="table-scroll" data-lenis-prevent>
              <table className="table compare">
                <thead>
                  <tr>
                    <th scope="col">What</th>
                    <th scope="col">Last accepted file{run.comparedWithVersion ? ` (format version ${run.comparedWithVersion})` : ""}</th>
                    <th scope="col">This file</th>
                  </tr>
                </thead>
                <tbody>
                  {ch.examples.map((ex, j) => (
                    <tr key={j}>
                      <th scope="row">{ex.label}</th>
                      <td className="mono">{ex.before || "–"}</td>
                      <td className="mono is-new">{ex.after || "–"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </div>
      ))}
      <div className="actions-3" role="group" aria-label="What to do with this file">
        {(["accept", "convert", "reject"] as const).map((a) => {
          const allowed = run.actions[a];
          return (
            <div key={a} className="action-3">
              <button type="button" className={`btn ${a === "reject" ? "" : a === "convert" ? "btn-primary" : ""}`} disabled={!allowed || busy !== null} onClick={() => onDecide(a)} aria-describedby={`act-${a}`}>
                {busy === a ? "Working…" : ACTION_TEXT[a].label}
              </button>
              <p id={`act-${a}`} className="fine">
                {allowed ? ACTION_TEXT[a].help : a === "convert" ? "Not offered: this change cannot be converted back." : "Not offered: this file cannot be loaded as it is."}
              </p>
            </div>
          );
        })}
      </div>
      {safe.length > 0 ? <SafeChanges changes={safe} /> : null}
    </section>
  );
}

export function SafeChanges({ changes }: { changes: RunView["changes"] }) {
  return (
    <div className="safe">
      <h3 className="sub-h">Also noticed, safe to carry on (recorded)</h3>
      <ul>
        {changes.map((c, i) => (
          <li key={i}>{c.sentence}</li>
        ))}
      </ul>
    </div>
  );
}
