"use client";

import type { RunView } from "./api.ts";
import { aed, counted, n } from "./format.ts";

type Term = { sign: "=" | "+" | "−" | ""; value: string; label: string; muted?: boolean };

function Tape({ terms, verdict, ok, caption }: { terms: Term[]; verdict: string; ok: boolean | null; caption: string }) {
  return (
    <figure className="tape">
      <figcaption className="tape-caption">{caption}</figcaption>
      <table className="tape-table">
        <tbody>
          {terms.map((t, i) => (
            <tr key={i} className={t.muted ? "tape-muted" : undefined}>
              <td className="tape-sign" aria-hidden="true">
                {t.sign}
              </td>
              <td className="tape-value num">
                {t.sign === "−" ? <span className="sr-only">minus </span> : t.sign === "+" ? <span className="sr-only">plus </span> : t.sign === "=" ? <span className="sr-only">equals </span> : null}
                {t.value}
              </td>
              <th scope="row" className="tape-label">
                {t.label}
              </th>
            </tr>
          ))}
        </tbody>
      </table>
      <p className={`tape-verdict ${ok === true ? "is-ok" : ok === false ? "is-off" : "is-wait"}`}>
        <span className="tape-mark" aria-hidden="true">
          {ok === true ? "✓" : ok === false ? "✗" : "…"}
        </span>
        {verdict}
      </p>
    </figure>
  );
}

/** Rows and money as equations that visibly balance, or show by how much they do not. */
export function Totals({ run }: { run: RunView | null }) {
  if (!run) {
    return (
      <section className="panel totals" aria-labelledby="totals-h">
        <h2 id="totals-h" className="panel-h">
          Totals
        </h2>
        <p className="muted">Load a file and its rows and money appear here as two sums that have to agree.</p>
      </section>
    );
  }

  const r = run.reconcile;
  const c = run.counts;
  const notRead = Math.max(0, run.totalRows - counted(run));
  const rows = r?.rows;
  const rowTerms: Term[] = [
    { sign: "", value: n(run.totalRows), label: "rows in the file" },
    { sign: "=", value: n(rows?.added ?? c.added), label: "added" },
    { sign: "+", value: n(rows?.updated ?? c.updated), label: "updated" },
    { sign: "+", value: n(rows?.unchanged ?? c.unchanged), label: "unchanged" },
    { sign: "+", value: n(rows?.heldBack ?? c.held), label: "held back" },
    { sign: "+", value: n(rows?.duplicates ?? c.duplicate), label: "exact duplicates" },
  ];
  if (!r) rowTerms.push({ sign: "+", value: n(notRead), label: "not read yet", muted: notRead === 0 });
  const rowDiff = r ? r.rows.difference : 0;
  const rowOk = r ? rowDiff === 0 && r.rows.staged === r.rows.inFile : null;
  const rowVerdict = r
    ? rowOk
      ? "Balances: every row is accounted for."
      : `Off by ${n(Math.abs(rowDiff))} ${Math.abs(rowDiff) === 1 ? "row" : "rows"}.`
    : run.status === "rejected"
      ? "Rejected, so no row was loaded."
      : notRead === 0 && counted(run) > 0
        ? "Every row is counted; the final check is next."
        : "Balances so far, counting the rows not read yet.";

  let money: { terms: Term[]; verdict: string; ok: boolean | null };
  if (r) {
    const m = r.money;
    const terms: Term[] = [
      { sign: "", value: aed(m.fileTotal), label: m.source === "trailer" ? "the file's totals row" : m.source === "declared" ? "total the API stated" : "the file's rows added up" },
      { sign: "=", value: aed(m.loaded), label: "loaded" },
      { sign: "+", value: aed(m.heldBack), label: "held back" },
      { sign: "+", value: aed(m.duplicates), label: "exact duplicates" },
    ];
    // The check is file total = loaded + held + duplicates - corrections, so a correction that lowered the
    // total shows as an addition here, keeping every value on the tape positive.
    if (m.correctedRows > 0) {
      terms.push({
        sign: m.corrections > 0 ? "−" : "+",
        value: aed(Math.abs(m.corrections)),
        label: `${m.corrections > 0 ? "raised" : "lowered"} by a person's correction (${n(m.correctedRows)} ${m.correctedRows === 1 ? "row" : "rows"})`,
      });
    }
    const ok = m.difference === 0 && run.fileTotal !== null;
    money = {
      terms,
      ok,
      verdict: ok
        ? "Matches to the fils."
        : `Off by ${aed(Math.abs(m.difference))}: ${m.difference > 0 ? "short" : "over"}${m.heldWithoutAmount > 0 ? `; ${n(m.heldWithoutAmount)} held-back ${m.heldWithoutAmount === 1 ? "row has" : "rows have"} no readable amount` : ""}.`,
    };
  } else if (run.fileTotal) {
    money = {
      terms: [
        { sign: "", value: aed(run.fileTotal.fils), label: run.fileTotal.source === "trailer" ? "the file's totals row" : run.fileTotal.source === "declared" ? "total the API stated" : "the file's rows added up" },
        { sign: "=", value: "…", label: "loaded" },
        { sign: "+", value: "…", label: "held back" },
        { sign: "+", value: "…", label: "exact duplicates" },
      ],
      ok: null,
      verdict: "Checked by a MongoDB aggregation over every row's outcome once the last row is counted.",
    };
  } else {
    money = {
      terms: [{ sign: "", value: "…", label: "the file's own total" }],
      ok: null,
      verdict: run.status === "rejected" ? "Rejected, so no money was loaded." : "The file's own total is read once its rows are staged.",
    };
  }

  return (
    <section className="panel totals" aria-labelledby="totals-h">
      <h2 id="totals-h" className="panel-h">
        Totals
      </h2>
      <Tape caption="Rows" terms={rowTerms} verdict={rowVerdict} ok={rowOk} />
      <Tape caption="Money (outstanding balance)" terms={money.terms} verdict={money.verdict} ok={money.ok} />
      {r ? <p className="fine">From MongoDB aggregations over the stored row outcomes, not the loader&apos;s own running counts.</p> : null}
    </section>
  );
}
