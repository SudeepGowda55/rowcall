"use client";

import { useEffect, useState, type FormEvent } from "react";
import { get, type AccountView, type ChangeView, type FormatView, type HealthView, type PageRequest, type PullView, type RunView } from "./api.ts";
import { aed, httpText, n, plural, STATUS_LABEL, time } from "./format.ts";

const LENDERS = ["alder", "birch", "cedar"] as const;
type Slug = (typeof LENDERS)[number];

/** Per-lender health, from aggregations over the workspace's runs. */
export function Health({ lenders }: { lenders: HealthView[] | null }) {
  return (
    <section className="panel" aria-labelledby="health-h">
      <h2 id="health-h" className="panel-h">
        Lender health
      </h2>
      {!lenders ? (
        <p className="muted">Reading the lenders…</p>
      ) : (
        <ul className="health-list">
          {lenders.map((l) => (
            <li key={l.lender} className="health-item">
              <div className="health-head">
                <span className="health-name">{l.name}</span>
                <span className="fine">{l.lastFile ? `${arrival(l)} · ${time(l.lastFile.at)}` : `no file yet · usually by ${String(l.usualHourUtc + 2).padStart(2, "0")}:00 UTC`}</span>
              </div>
              {l.lastFile ? (
                <p className="health-file">
                  Last file <span className="mono">{l.lastFile.name}</span>: {STATUS_LABEL[l.lastFile.status as RunView["status"]] ?? l.lastFile.status}
                </p>
              ) : null}
              <dl className="health-stats">
                <div>
                  <dt>Held back</dt>
                  <dd className="num">{l.heldBackShare === null ? "–" : `${(l.heldBackShare * 100).toFixed(1)}%`}</dd>
                </div>
                <div>
                  <dt>Format changes</dt>
                  <dd className="num">
                    {n(l.formatChangesNoticed)}
                    {l.riskyChangesStopped > 0 ? <span className="fine"> ({n(l.riskyChangesStopped)} risky)</span> : null}
                  </dd>
                </div>
                <div>
                  <dt>Rows a second</dt>
                  <dd className="num">{l.rowsPerSecond === null ? "–" : n(l.rowsPerSecond)}</dd>
                </div>
                <div>
                  <dt>Waited for a person</dt>
                  <dd className="num">{l.personWaitSeconds === 0 ? "–" : `${n(l.personWaitSeconds)} s`}</dd>
                </div>
              </dl>
            </li>
          ))}
        </ul>
      )}
      <p className="fine">Arrival is judged against each lender&apos;s usual hour with two hours&apos; grace. The usual hours are part of the synthetic setup.</p>
    </section>
  );
}

function arrival(l: HealthView): string {
  return l.arrival === "on time" ? "on time" : l.arrival === "late" ? "later than its usual hour" : l.arrival;
}

function LenderTabs({ value, onChange, label }: { value: Slug; onChange: (s: Slug) => void; label: string }) {
  return (
    <div className="seg" role="radiogroup" aria-label={label}>
      {LENDERS.map((l) => (
        <label key={l} className="seg-opt">
          <input type="radio" name={label} value={l} checked={value === l} onChange={() => onChange(l)} />
          <span>{l[0]!.toUpperCase() + l.slice(1)}</span>
        </label>
      ))}
    </div>
  );
}

/** Every format version a lender has: never edited, a new version for every accepted change. */
export function Formats({ lender, onLender, refreshKey, runs }: { lender: Slug; onLender: (s: Slug) => void; refreshKey: number; runs: RunView[] }) {
  const [formats, setFormats] = useState<FormatView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    get<{ formats: FormatView[] }>(`/api/lenders/${lender}/formats`).then((r) => {
      if (!live) return;
      if (r.ok) {
        setFormats(r.data.formats);
        setError(null);
      } else setError(r.message);
    });
    return () => {
      live = false;
    };
  }, [lender, refreshKey]);
  const fileOf = (runId: string) => runs.find((r) => r.id === runId)?.fileName ?? "an earlier file";
  return (
    <section className="panel" aria-labelledby="formats-h">
      <h2 id="formats-h" className="panel-h">
        Format versions
      </h2>
      <LenderTabs value={lender} onChange={onLender} label="Lender for format versions" />
      {error ? <p className="form-error">{error}</p> : null}
      {formats === null && !error ? <p className="muted">Reading…</p> : null}
      {formats?.length === 0 ? <p className="muted">No format yet. The first file a lender sends sets its format.</p> : null}
      <ol className="versions" reversed>
        {formats?.map((f) => (
          <li key={f.version}>
            <details>
              <summary>
                <span className="num">v{f.version}</span> {f.reason} <span className="fine">· from {fileOf(f.createdByRunId)}</span>
              </summary>
              <p className="fine">
                Dates {f.reading.dateOrder === "DMY" ? "day first" : "month first"} · amounts in {f.reading.amountUnit === "aed" ? "dirhams" : "fils"} · payments{" "}
                {f.reading.paymentSign === 1 ? "positive" : "negative"}
              </p>
              <ul className="format-cols">
                {f.columns.map((c) => (
                  <li key={c.position}>
                    <span className="mono">{c.header}</span> → {c.field ?? "kept aside"}
                  </li>
                ))}
              </ul>
            </details>
          </li>
        ))}
      </ol>
    </section>
  );
}

const FIELD_LABELS: Record<string, string> = {
  accountRef: "Account reference",
  borrowerName: "Borrower name",
  phone: "Phone",
  nationalId: "National ID",
  product: "Product",
  openingBalance: "Opening balance",
  chargesAdded: "Charges added",
  paymentsReceived: "Payments received",
  outstandingBalance: "Outstanding balance",
  dueDate: "Due date",
  daysPastDue: "Days past due",
  status: "Status",
};
const MONEY = new Set(["openingBalance", "chargesAdded", "paymentsReceived", "outstandingBalance"]);
const show = (field: string, v: unknown) => (v === null || v === undefined ? "–" : MONEY.has(field) && typeof v === "number" ? aed(v) : String(v));

/** One account's history: every change with its before and after, and the run (file) that made it. */
export function History({ lender, onLender, refreshKey, runs, wanted }: { lender: Slug; onLender: (s: Slug) => void; refreshKey: number; runs: RunView[]; wanted: string | null }) {
  const [ref, setRef] = useState("");
  const [suggest, setSuggest] = useState<string[]>([]);
  const [result, setResult] = useState<{ account: AccountView; changes: ChangeView[] } | null>(null);
  const [state, setState] = useState<{ busy: boolean; message: string | null }>({ busy: false, message: null });

  useEffect(() => {
    let live = true;
    get<{ total: number; accounts: AccountView[] }>(`/api/lenders/${lender}/accounts?limit=8`).then((r) => {
      if (live && r.ok) setSuggest(r.data.accounts.map((a) => a.accountRef));
    });
    return () => {
      live = false;
    };
  }, [lender, refreshKey]);

  const look = async (value: string) => {
    const q = value.trim();
    if (!q) return;
    setState({ busy: true, message: null });
    const r = await get<{ account: AccountView; changes: ChangeView[] }>(`/api/lenders/${lender}/accounts?ref=${encodeURIComponent(q)}`);
    if (r.ok) {
      setResult(r.data);
      setState({ busy: false, message: null });
    } else {
      setResult(null);
      setState({ busy: false, message: r.status === 404 ? `No account ${q} has been loaded for ${lender[0]!.toUpperCase() + lender.slice(1)}.` : r.message });
    }
  };

  useEffect(() => {
    if (wanted) {
      setRef(wanted);
      void look(wanted);
    }
    // Only when a new account is asked for from elsewhere on the desk.
  }, [wanted]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void look(ref);
  };
  const fileOf = (runId: string) => runs.find((r) => r.id === runId)?.fileName ?? "an earlier file";

  return (
    <section className="panel" aria-labelledby="history-h">
      <h2 id="history-h" className="panel-h">
        Account history
      </h2>
      <LenderTabs value={lender} onChange={(l) => { onLender(l); setResult(null); }} label="Lender for account history" />
      <form className="history-form" onSubmit={submit}>
        <label className="field">
          <span>Account reference</span>
          <input className="mono" list="account-suggest" value={ref} onChange={(e) => setRef(e.target.value)} placeholder={suggest[0] ?? "Load a file first"} maxLength={60} autoComplete="off" />
          <datalist id="account-suggest">
            {suggest.map((s) => (
              <option key={s} value={s} />
            ))}
          </datalist>
        </label>
        <button type="submit" className="btn btn-small" disabled={state.busy || !ref.trim()}>
          {state.busy ? "Looking…" : "Show history"}
        </button>
      </form>
      {suggest.length > 0 && !result ? (
        <p className="fine">
          Try{" "}
          {suggest.slice(0, 3).map((s, i) => (
            <span key={s}>
              {i > 0 ? ", " : ""}
              <button type="button" className="linkish mono" onClick={() => { setRef(s); void look(s); }}>
                {s}
              </button>
            </span>
          ))}
          .
        </p>
      ) : null}
      {state.message ? <p className="form-error">{state.message}</p> : null}
      {result ? (
        <div className="history" aria-live="polite">
          <p>
            <span className="mono">{result.account.accountRef}</span> · version {result.account.version} · outstanding{" "}
            <span className="num">{result.account.outstandingBalance ? aed(result.account.outstandingBalance.fils) : "–"}</span> · {result.account.borrowerName ?? "–"} ·{" "}
            {result.account.phone ?? "–"}
          </p>
          <ol className="changes">
            {result.changes.map((c, i) => {
              const after = c.after ?? {};
              const before = c.before;
              const fields = Object.keys(after).filter((f) => !before || JSON.stringify(before[f]) !== JSON.stringify(after[f]));
              return (
                <li key={i}>
                  <p className="change-head">
                    {c.kind === "added" ? "Added" : "Updated"} by <span className="mono">{fileOf(c.runId)}</span>, row {c.rowNumber} · {time(c.at)}
                  </p>
                  <table className="table compare">
                    <thead>
                      <tr>
                        <th scope="col">Field</th>
                        <th scope="col">Before</th>
                        <th scope="col">After</th>
                      </tr>
                    </thead>
                    <tbody>
                      {fields.map((f) => (
                        <tr key={f}>
                          <th scope="row">{FIELD_LABELS[f] ?? f}</th>
                          <td className="mono">{before ? show(f, before[f]) : "–"}</td>
                          <td className="mono is-new">{show(f, after[f])}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </li>
              );
            })}
          </ol>
        </div>
      ) : null}
    </section>
  );
}

/** The files in this workspace, newest first. Opening one shows it on the desk. */
export function Files({ runs, current, onOpen }: { runs: RunView[]; current: string | null; onOpen: (run: RunView) => void }) {
  return (
    <section className="panel" aria-labelledby="files-h">
      <h2 id="files-h" className="panel-h">
        Files in your workspace
      </h2>
      {runs.length === 0 ? (
        <p className="muted">None yet. Every file you send stays here for 24 hours.</p>
      ) : (
        <ul className="files">
          {runs.map((r) => (
            <li key={r.id}>
              <button type="button" className="file-btn" aria-current={r.id === current ? "true" : undefined} onClick={() => onOpen(r)}>
                <span className="mono">{r.fileName}</span>
                <span className="fine">
                  {r.lender.name} · {n(r.totalRows)} rows · {STATUS_LABEL[r.status]}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** What the paged API pull is doing: every page request this desk made, and what the lender answered. */
export function PullLog({ pull, log, calls }: { pull: PullView; log: PageRequest[]; calls: number }) {
  const failures = log.filter((l) => l.status !== 200).length;
  return (
    <section className="panel" aria-labelledby="pull-h">
      <h2 id="pull-h" className="panel-h">
        Pulling from the lender&apos;s API
      </h2>
      <p>
        {pull.status === "done"
          ? `All ${pull.totalPages} pages are in after ${plural(failures, "failed request")}, over ${plural(calls, "call")}. They were joined into one file and checked like any other.`
          : `Page ${Math.min(pull.nextPage, pull.totalPages ?? pull.nextPage)}${pull.totalPages ? ` of ${pull.totalPages}` : ""} next. ${failures > 0 ? `${plural(failures, "request")} failed so far and ${failures === 1 ? "was" : "were"} retried.` : ""}`}
      </p>
      {pull.pausedBecause && pull.status !== "done" ? <p className="fine">Paused because it {pull.pausedBecause}; the next call picks up from page {pull.nextPage}.</p> : null}
      <ol className="pull-log" data-lenis-prevent aria-label="Page requests">
        {log.map((l, i) => (
          <li key={i} className={l.status === 200 ? "ok" : "fail"}>
            <span className="num">Page {l.page}</span> <span className="num">{httpText(l.status)}</span>
            {l.status === 429 ? <span className="fine"> · asked to wait {l.retryAfter} s, and did</span> : l.status === 500 ? <span className="fine"> · retried with backoff</span> : null}
          </li>
        ))}
      </ol>
      <p className="fine">The pretend lender API fails about half its requests on purpose, with real 429 and 500 responses.</p>
    </section>
  );
}
