"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { SAMPLE_PACING } from "@/samples/pacing.ts";
import { get, post, upload, type AdvanceView, type HealthView, type PageRequest, type PullView, type RowView, type RunView } from "./api.ts";
import { BASE_SAMPLE, CASES, MAIN_CASE, POLL_MS, PULL_FLAKY, type DeskCase } from "./cases.ts";
import { ChangePanel, ColumnsPanel, ColumnTable, SafeChanges } from "./Decisions.tsx";
import { ACTIVE, counted, FINISHED, lenderName, n, plural, STATUS_LABEL, time } from "./format.ts";
import { HeldRows } from "./HeldRows.tsx";
import { Files, Formats, Health, History, PullLog } from "./Insight.tsx";
import { SeatMap } from "./SeatMap.tsx";
import { Totals } from "./Totals.tsx";

type Slug = "alder" | "birch" | "cedar";
type Phase = "idle" | "sending" | "loading" | "plugging" | "unplugged" | "waiting" | "pulling" | "blocked";
type Ended = "done" | "unplugged" | "stopped" | "blocked" | "error";
type Driver = { runId: string; plug: boolean; stop: boolean };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function Desk() {
  const [workspace, setWorkspace] = useState<{ expiresAt: string } | null>(null);
  const [health, setHealth] = useState<HealthView[] | null>(null);
  const [startError, setStartError] = useState<string | null>(null);
  const [runs, setRuns] = useState<RunView[]>([]);
  const [run, setRunView] = useState<RunView | null>(null);
  const [phase, setPhaseState] = useState<Phase>("idle");
  const [wait, setWait] = useState<{ kind: "lease" | "rate"; until: number } | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [unplugged, setUnplugged] = useState<{ at: number; batch: [number, number] } | null>(null);
  const [rows, setRows] = useState<RowView[]>([]);
  const [openRow, setOpenRow] = useState<number | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [blocked, setBlocked] = useState<string | null>(null);
  const [pull, setPull] = useState<{ pull: PullView; log: PageRequest[]; calls: number; runId: string | null } | null>(null);
  const [announce, setAnnounce] = useState("");
  const [refreshKey, setRefreshKey] = useState(0);
  const [viewLender, setViewLender] = useState<Slug>("alder");
  const [wantedAccount, setWantedAccount] = useState<string | null>(null);

  const runRef = useRef<RunView | null>(null);
  const phaseRef = useRef<Phase>("idle");
  const driver = useRef<Driver | null>(null);
  const heldCursor = useRef<{ runId: string; after: number; fetched: number; busy: boolean }>({ runId: "", after: 0, fetched: 0, busy: false });

  const setPhase = (p: Phase) => {
    phaseRef.current = p;
    setPhaseState(p);
  };
  const say = (text: string) => setAnnounce(text);

  const refresh = useCallback(async () => {
    const [h, r] = await Promise.all([get<{ lenders: HealthView[] }>("/api/lenders"), get<{ runs: RunView[] }>("/api/runs")]);
    if (h.ok) setHealth(h.data.lenders);
    if (r.ok) setRuns(r.data.runs);
    setRefreshKey((k) => k + 1);
    return r.ok ? r.data.runs : null;
  }, []);

  /** Reads the held-back rows of a run, from where the last read stopped. */
  const fetchHeld = useCallback(async (runId: string) => {
    const cur = heldCursor.current;
    if (cur.runId !== runId || cur.busy) return;
    cur.busy = true;
    try {
      // Another pass if more rows were held back while a read was out.
      for (let pass = 0; pass < 50; pass++) {
        const r = await get<{ rows: RowView[]; next: number | null }>(`/api/runs/${runId}/rows?outcome=held&limit=200&after=${cur.after}`);
        if (!r.ok || heldCursor.current !== cur) return;
        if (r.data.rows.length > 0) {
          cur.after = r.data.rows.at(-1)!.rowNumber;
          cur.fetched += r.data.rows.length;
          setRows((list) => [...list, ...r.data.rows.filter((x) => !list.some((y) => y.rowNumber === x.rowNumber))]);
        }
        const latest = runRef.current;
        if (r.data.next === null && !(latest?.id === runId && latest.counts.held > cur.fetched)) return;
        if (r.data.next === null) await sleep(POLL_MS);
      }
    } finally {
      cur.busy = false;
    }
  }, []);

  /** Shows a run. Older readings of the same run (a poll that was overtaken) are ignored. */
  const showRun = useCallback(
    (v: RunView, options: { fresh?: boolean } = {}) => {
      const cur = runRef.current;
      if (cur && cur.id === v.id && !options.fresh && new Date(v.updatedAt) < new Date(cur.updatedAt)) return;
      if (!cur || cur.id !== v.id || options.fresh) {
        heldCursor.current = { runId: v.id, after: 0, fetched: 0, busy: false };
        setRows([]);
        setOpenRow(null);
        if (!cur || cur.id !== v.id) setUnplugged(null);
      }
      runRef.current = v;
      setRunView(v);
      setRuns((list) => (list.some((r) => r.id === v.id) ? list.map((r) => (r.id === v.id ? v : r)) : [v, ...list]));
      const everHeld = v.counts.held;
      if (everHeld > heldCursor.current.fetched || (FINISHED.has(v.status) && heldCursor.current.fetched === 0 && everHeld > 0)) void fetchHeld(v.id);
    },
    [fetchHeld],
  );

  // First request alone: it makes the workspace and sets its cookie; everything else waits for it (see api.ts).
  useEffect(() => {
    let live = true;
    (async () => {
      const h = await get<{ workspace: { expiresAt: string }; lenders: HealthView[] }>("/api/lenders");
      if (!live) return;
      if (!h.ok) {
        setStartError(h.status === 429 ? `${h.message} The desk needs a workspace to work in.` : h.message);
        return;
      }
      setWorkspace(h.data.workspace);
      setHealth(h.data.lenders);
      const r = await get<{ runs: RunView[] }>("/api/runs");
      if (!live || !r.ok) return;
      setRuns(r.data.runs);
      if (r.data.runs[0] && !runRef.current) showRun(r.data.runs[0]);
    })();
    return () => {
      live = false;
      if (driver.current) driver.current.stop = true;
    };
  }, [showRun]);

  // A clock for countdowns, only while one is showing.
  useEffect(() => {
    if (!wait) return;
    const t = window.setInterval(() => setNow(Date.now()), 200);
    return () => window.clearInterval(t);
  }, [wait]);

  async function waitFor(ms: number, kind: "lease" | "rate", me: Driver | null) {
    const until = Date.now() + Math.max(250, ms);
    setNow(Date.now());
    setWait({ kind, until });
    while (Date.now() < until && !(me?.stop ?? false)) await sleep(200);
    setWait(null);
  }

  /**
   * Loads a run by calling advance until it is done. Each call works for a fixed budget and returns; meanwhile
   * the run is read every POLL_MS so the count on screen is the database's, not a timer.
   */
  async function drive(runId: string, resumed = false): Promise<Ended> {
    if (driver.current && !driver.current.stop) {
      if (driver.current.runId === runId) return "error";
      driver.current.stop = true;
    }
    const me: Driver = { runId, plug: false, stop: false };
    driver.current = me;
    setPhase("loading");
    setBlocked(null);
    setError(null);
    say(resumed ? "Picking up where it stopped." : "Counting rows.");
    let polling = false;
    const poll = window.setInterval(async () => {
      if (polling || me.stop || me.plug) return;
      polling = true;
      const r = await get<{ run: RunView }>(`/api/runs/${runId}`);
      polling = false;
      if (r.ok && driver.current === me && !me.stop && !me.plug) showRun(r.data.run);
    }, POLL_MS);
    try {
      if (resumed) {
        // Read the run first: if the stopped worker's lease is still running, count it down here rather than
        // asking the server to advance and being told it is busy.
        const fresh = await get<{ run: RunView }>(`/api/runs/${runId}`);
        if (fresh.ok) {
          showRun(fresh.data.run);
          if (fresh.data.run.lease.held) {
            setPhase("waiting");
            say(`The stopped worker still holds this file for ${Math.ceil(fresh.data.run.lease.expiresInMs / 1000)} seconds. Row Call will carry on by itself when that runs out.`);
            await waitFor(fresh.data.run.lease.expiresInMs + 250, "lease", me);
            if (me.stop) return "stopped";
            setPhase("loading");
          }
        }
      }
      while (!me.stop) {
        const plug = me.plug;
        const r = await post<{ advance: AdvanceView; run: RunView }>(`/api/runs/${runId}/advance`, { budgetMs: SAMPLE_PACING.advanceBudgetMs, pullPlug: plug });
        if (me.stop) return "stopped";
        if (r.ok) {
          const { advance, run: v } = r.data;
          showRun(v);
          if (advance.batchesThisCall > 0) setUnplugged(null);
          if (plug && advance.stoppedMidBatch) {
            const to = Math.min(v.checkpoint + v.batchSize, v.totalRows);
            setUnplugged({ at: v.checkpoint, batch: [v.checkpoint, to] });
            setPhase("unplugged");
            say(`Plug pulled at row ${n(v.checkpoint)} of ${n(v.totalRows)}. The unfinished batch was rolled back, so nothing from it was kept.`);
            return "unplugged";
          }
          if (advance.done) {
            setPhase("idle");
            say(v.sentence);
            void refresh();
            return "done";
          }
          continue;
        }
        const body = r.data as { advance?: AdvanceView; run?: RunView } | null;
        if (r.status === 409 && body?.advance?.busy && body.run) {
          showRun(body.run);
          const reason = body.advance.busy.reason;
          if (reason.startsWith("another file")) {
            setBlocked(reason);
            setPhase("blocked");
            say(`Waiting: ${reason}.`);
            return "blocked";
          }
          // The plug was pulled: that worker walked away without handing its lease back, like a crashed one.
          setPhase("waiting");
          say(`The stopped worker still holds this file for ${Math.ceil(body.run.lease.expiresInMs / 1000)} seconds. Row Call will carry on by itself when that runs out.`);
          await waitFor(Math.max(body.run.lease.expiresInMs, body.advance.busy.retryAfterMs, 300) + 150, "lease", me);
          if (!me.stop) setPhase("loading");
          continue;
        }
        if (r.status === 429) {
          setPhase("waiting");
          say("Too many requests for now; trying again shortly.");
          await waitFor((r.retryAfterS ?? 5) * 1000, "rate", me);
          if (!me.stop) setPhase("loading");
          continue;
        }
        setError(r.message);
        setPhase("idle");
        say(`Stopped: ${r.message}`);
        return "error";
      }
      return "stopped";
    } finally {
      window.clearInterval(poll);
      if (driver.current === me) driver.current = null;
    }
  }

  function stopDriving() {
    if (driver.current) driver.current.stop = true;
    driver.current = null;
    setWait(null);
  }

  async function act<T>(key: string, fn: () => Promise<T>): Promise<T | undefined> {
    if (busy) return undefined;
    setBusy(key);
    try {
      return await fn();
    } finally {
      setBusy(null);
    }
  }

  /** Sends a prepared sample (or an upload) and starts loading it if it is ready. */
  async function send(lender: Slug, source: { sample: string } | { file: File }, awaitLoad = false): Promise<{ run: RunView; sameFile: boolean; ended?: Ended } | null> {
    stopDriving();
    setPhase("sending");
    setError(null);
    const r =
      "sample" in source
        ? await post<{ run: RunView; sameFile: boolean }>(`/api/lenders/${lender}/samples`, { sample: source.sample })
        : await upload<{ run: RunView; sameFile: boolean }>(`/api/lenders/${lender}/files`, source.file);
    if (!r.ok) {
      setPhase("idle");
      setError(r.status === 429 ? `${r.message} Files you already sent stay here.` : r.message);
      say(r.message);
      return null;
    }
    setPull(null);
    showRun(r.data.run, { fresh: true });
    setViewLender(lender);
    if (r.data.sameFile) {
      setPhase("idle");
      return { ...r.data };
    }
    say(`${r.data.run.fileName}: ${r.data.run.sentence}`);
    if (r.data.run.status === "ready") {
      const p = drive(r.data.run.id);
      if (awaitLoad) return { ...r.data, ended: await p };
      return r.data;
    }
    setPhase("idle");
    void refresh();
    return r.data;
  }

  /** Makes sure the lender has an accepted earlier file to compare with, loading its usual first file if not. */
  async function ensureBase(lender: Slug): Promise<boolean> {
    const latest = (await refresh()) ?? runs;
    const has = latest.some((r) => r.lender.slug === lender && r.formatVersion !== null && r.status !== "rejected");
    if (has) return true;
    setNotice(`${lenderName(lender)} has no earlier file to compare with, so its usual first file goes in first.`);
    const first = await send(lender, { sample: BASE_SAMPLE }, true);
    if (!first) return false;
    if (first.sameFile) return true;
    return first.ended === "done";
  }

  async function startCase(c: DeskCase) {
    await act(c.id, async () => {
      setNotice(null);
      setViewLender(c.lender);
      if (c.needsBase && !(await ensureBase(c.lender))) return;
      if (c.pull) {
        await startPull(c.lender);
        return;
      }
      const res = await send(c.lender, { sample: c.sample! });
      if (!res) return;
      if (res.sameFile) {
        setNotice(
          c.twice
            ? `${lenderName(c.lender)}'s first file was sent again. Row Call recognised it by its content (a SHA-256 fingerprint), so nothing was loaded twice and no account changed. This is the run from the first time.`
            : `This exact file was already sent for ${lenderName(c.lender)}, so sending it again changed nothing. Here is the run from the first time.`,
        );
        say("Same file as before: nothing changed.");
      } else if (c.needsBase) {
        setNotice((x) => (x?.includes("usual first file") ? `${x} Then this case's file followed.` : null));
      }
    });
  }

  async function startPull(lender: Slug) {
    stopDriving();
    setPhase("pulling");
    const started = await post<{ pull: PullView }>(`/api/lenders/${lender}/pulls`, {});
    if (!started.ok) {
      setPhase("idle");
      setError(started.message);
      return;
    }
    let state = { pull: started.data.pull, log: [] as PageRequest[], calls: 0, runId: null as string | null };
    setPull(state);
    say("Pulling pages from the lender's API.");
    for (let guard = 0; guard < 120; guard++) {
      const r = await post<{ pull: PullView; requests: PageRequest[]; run: RunView | null }>(`/api/pulls/${state.pull.id}/advance`, { budgetMs: SAMPLE_PACING.advanceBudgetMs, flaky: PULL_FLAKY });
      if (!r.ok) {
        if (r.status === 429) {
          await waitFor((r.retryAfterS ?? 5) * 1000, "rate", null);
          continue;
        }
        setPhase("idle");
        setError(r.message);
        return;
      }
      state = { pull: r.data.pull, log: [...state.log, ...r.data.requests], calls: state.calls + 1, runId: r.data.run?.id ?? null };
      setPull(state);
      if (r.data.run) {
        showRun(r.data.run, { fresh: true });
        setPull(state);
        say(`All pages are in. ${r.data.run.sentence}`);
        if (r.data.run.status === "ready") await drive(r.data.run.id);
        else setPhase("idle");
        return;
      }
    }
    setPhase("idle");
  }

  const plugPull = () => {
    if (!driver.current || phaseRef.current !== "loading") return;
    driver.current.plug = true;
    setPhase("plugging");
    say("Pulling the plug.");
  };

  const resume = () => {
    const v = runRef.current;
    if (!v) return;
    void drive(v.id, true);
  };

  async function settle(answers: Array<{ position: number; field: string | null }>) {
    const v = runRef.current;
    if (!v) return;
    await act("columns", async () => {
      const r = await post<{ run: RunView }>(`/api/runs/${v.id}/columns`, { columns: answers });
      if (!r.ok) {
        setError(r.message);
        return;
      }
      showRun(r.data.run);
      say(`Columns settled. ${r.data.run.sentence}`);
      if (r.data.run.status === "ready") void drive(r.data.run.id);
      else void refresh();
    });
  }

  async function decide(action: "accept" | "convert" | "reject") {
    const v = runRef.current;
    if (!v) return;
    await act(action, async () => {
      const r = await post<{ run: RunView }>(`/api/runs/${v.id}/decision`, { action });
      if (!r.ok) {
        setError(r.message);
        return;
      }
      showRun(r.data.run);
      say(r.data.run.sentence);
      if (r.data.run.status === "ready") void drive(r.data.run.id);
      else void refresh();
    });
  }

  async function fix(rowNumber: number, values: Record<string, string>) {
    const v = runRef.current;
    if (!v) return { ok: false as const, message: "No file is open." };
    const r = await post<{ row: RowView; run: RunView }>(`/api/runs/${v.id}/rows/${rowNumber}/fix`, { values });
    if (!r.ok) {
      const row = (r.data as { row?: RowView } | null)?.row;
      if (row) setRows((list) => list.map((x) => (x.rowNumber === rowNumber ? row : x)));
      return { ok: false as const, message: r.message };
    }
    setRows((list) => list.map((x) => (x.rowNumber === rowNumber ? r.data.row : x)));
    showRun(r.data.run);
    say(`Row ${rowNumber} went through. ${r.data.run.sentence}`);
    if (r.data.row.accountRef) setWantedAccount(r.data.row.accountRef);
    void refresh();
    return { ok: true as const };
  }

  const openRun = (v: RunView) => {
    if (v.id === runRef.current?.id) return;
    stopDriving();
    setPhase("idle");
    setNotice(null);
    setError(null);
    setPull((p) => (p && p.runId === v.id ? p : null));
    showRun(v, { fresh: true });
    setViewLender(v.lender.slug as Slug);
    void get<{ run: RunView }>(`/api/runs/${v.id}`).then((r) => r.ok && showRun(r.data.run));
  };

  /** Seat position to file row number, for the rows still held back. */
  const heldMap = useMemo(() => new Map(rows.filter((r) => r.outcome === "held").map((r) => [r.seq, r.rowNumber] as const)), [rows]);

  const driving = phase === "loading" || phase === "plugging" || phase === "waiting";
  const canResume = !!run && run.actions.advance && !driving && phase !== "sending" && phase !== "pulling";
  const countedRows = run ? Math.min(counted(run), run.totalRows) : 0;
  const pct = run && run.totalRows > 0 ? (countedRows / run.totalRows) * 100 : 0;
  const waitLeft = wait ? Math.max(0, Math.ceil((wait.until - now) / 1000)) : 0;
  const statusLabel = !run
    ? "No file yet"
    : phase === "unplugged"
      ? "Plug pulled"
      : phase === "plugging"
        ? "Pulling the plug"
        : phase === "waiting" && wait?.kind === "lease"
          ? "Waiting for the old lease"
          : STATUS_LABEL[run.status];

  const [ownLender, setOwnLender] = useState<Slug>("birch");
  const [ownSample, setOwnSample] = useState("first-file");
  const [samples, setSamples] = useState<Array<{ id: string; title: string; description: string }>>([]);
  useEffect(() => {
    void get<{ samples: Array<{ id: string; title: string; description: string }> }>("/api/samples").then((r) => r.ok && setSamples(r.data.samples));
  }, []);
  const fileInput = useRef<HTMLInputElement>(null);
  const sendOwn = (e: FormEvent) => {
    e.preventDefault();
    void act("own", async () => {
      setNotice(null);
      const res = await send(ownLender, { sample: ownSample });
      if (res?.sameFile) setNotice(`This exact file was already sent for ${lenderName(ownLender)}, so nothing changed. Here is the run from the first time.`);
    });
  };
  const sendUpload = (e: FormEvent) => {
    e.preventDefault();
    const file = fileInput.current?.files?.[0];
    if (!file) {
      setError("Choose a CSV, Excel or JSON file first.");
      return;
    }
    if (file.size > 4 * 1024 * 1024) {
      setError("That file is larger than 4 MB, the most Row Call reads.");
      return;
    }
    void act("upload", async () => {
      setNotice(null);
      const res = await send(ownLender, { file });
      if (res?.sameFile) setNotice("This exact file was already sent, so nothing changed. Here is the run from the first time.");
    });
  };

  return (
    <div className="desk">
      <p className="sr-only" role="status" aria-live="polite">
        {announce}
      </p>

      {startError ? (
        <div className="banner banner-error" role="alert">
          {startError}
        </div>
      ) : null}

      <div className="desk-grid">
        <div className="desk-main">
          <section className="panel run-panel" aria-labelledby="run-h">
            <div className="run-controls">
              <div className="run-start">
                <button type="button" className="btn btn-primary btn-big" onClick={() => void startCase(MAIN_CASE)} disabled={busy !== null || driving || phase === "sending" || !workspace}>
                  {phase === "sending" && busy === MAIN_CASE.id ? "Sending…" : "Load the big file"}
                </button>
                <button type="button" className="btn btn-plug btn-big" onClick={plugPull} disabled={phase !== "loading"} aria-describedby="plug-help">
                  {phase === "plugging" ? "Pulling the plug…" : "Pull the plug"}
                </button>
                {canResume ? (
                  <button type="button" className="btn btn-big" onClick={resume}>
                    {run && run.checkpoint === 0 && run.status === "ready" && !unplugged ? "Start loading" : "Pick up where it stopped"}
                  </button>
                ) : null}
              </div>
              <p id="plug-help" className="fine">
                {MAIN_CASE.blurb} Pulling the plug kills the worker in the middle of writing a batch, like a crash.
              </p>
            </div>

            <div className="run-head">
              <h2 id="run-h" className="run-title">
                {run ? <span className="mono">{run.fileName}</span> : "No file loaded yet"}
              </h2>
              <span className={`pill pill-${phase === "unplugged" ? "plug" : (run?.status ?? "none")}`}>{statusLabel}</span>
            </div>
            {run ? (
              <>
                <p className="run-sub">
                  {run.lender.name} · {plural(run.totalRows, "row")} · {run.source.kind.toUpperCase()}
                  {run.formatVersion ? ` · format version ${run.formatVersion}` : ""} · sent {time(run.createdAt)}
                </p>
                <div className="progress" role="progressbar" aria-label="Rows counted" aria-valuemin={0} aria-valuemax={run.totalRows} aria-valuenow={countedRows} aria-valuetext={`${n(countedRows)} of ${n(run.totalRows)} rows counted`}>
                  <div className="progress-bar" style={{ width: `${pct}%` }} />
                </div>
                <p className="counter">
                  <span className="num big">{n(countedRows)}</span> of <span className="num">{n(run.totalRows)}</span> rows counted
                  {run.status === "staging" ? <span className="fine"> · reading rows in: {n(run.stagedRows)} staged</span> : null}
                  {run.counts.held > 0 ? <span className="fine"> · {n(run.counts.held)} held back</span> : null}
                </p>
                {/* While loading, the counter above says it; the sentence matters once the run has an outcome. */}
                {!ACTIVE.has(run.status) ? <p className="run-sentence">{run.sentence}</p> : null}
              </>
            ) : (
              <p className="muted">Press &ldquo;Load the big file&rdquo; and the rows start counting at once. Pull the plug whenever you like.</p>
            )}

            {unplugged && run ? (
              <div className="callout callout-plug">
                <p>
                  <strong>The plug was pulled at row {n(unplugged.at)} of {n(run.totalRows)}.</strong> The batch being written, rows {n(unplugged.batch[0] + 1)} to {n(unplugged.batch[1])}, was
                  rolled back with its transaction, so nothing from it was kept: no account writes, no row outcomes, and the checkpoint did not move.
                </p>
                {phase === "unplugged" ? <p className="fine">The stopped worker did not hand back its lease, the way a crashed one would not. Pick up where it stopped whenever you are ready.</p> : null}
              </div>
            ) : null}
            {wait?.kind === "lease" ? (
              <div className="callout callout-wait">
                <p>
                  The stopped worker still holds this file for <span className="num">{waitLeft}</span> {waitLeft === 1 ? "second" : "seconds"}. When its lease runs out, Row Call takes it over with a new
                  fencing token and carries on by itself.
                </p>
              </div>
            ) : null}
            {wait?.kind === "rate" ? (
              <div className="callout callout-wait">
                <p>
                  Too many requests from this address for now. Trying again in <span className="num">{waitLeft}</span> s.
                </p>
              </div>
            ) : null}
            {blocked && run ? (
              <div className="callout callout-wait">
                <p>Only one file per lender loads at a time, and {blocked}.</p>
                <button
                  type="button"
                  className="btn btn-small"
                  onClick={() => {
                    const other = runs.find((x) => x.lender.slug === run.lender.slug && ACTIVE.has(x.status) && x.id !== run.id);
                    if (other) openRun(other);
                  }}
                >
                  Open that file
                </button>
              </div>
            ) : null}
            {notice ? <p className="callout callout-note">{notice}</p> : null}
            {error ? (
              <p className="callout callout-error" role="alert">
                {error}
              </p>
            ) : null}

            {run && run.totalRows > 0 ? <SeatMap total={run.totalRows} counted={countedRows} held={heldMap} rolledBack={unplugged?.batch ?? null} onOpenRow={(rn) => setOpenRow(rn)} seed={run.totalRows} /> : null}
          </section>

          {pull ? <PullLog pull={pull.pull} log={pull.log} calls={pull.calls} /> : null}
          {run?.status === "waiting_for_person" ? <ColumnsPanel key={run.id} run={run} busy={busy === "columns"} onSubmit={(a) => void settle(a)} /> : null}
          {run?.status === "stopped" ? <ChangePanel run={run} busy={busy} onDecide={(a) => void decide(a)} /> : null}
          {run && run.status !== "stopped" && run.changes.length > 0 ? (
            <section className="panel">
              <SafeChanges changes={run.changes} />
              {run.decision ? <p className="fine">Decided by a person: {run.decision.action === "accept" ? "accepted as the new format" : run.decision.action === "convert" ? "converted to the old format" : "rejected"}.</p> : null}
            </section>
          ) : null}
          {run && run.status !== "waiting_for_person" && run.status !== "rejected" ? (
            <HeldRows run={run} rows={rows} openRow={openRow} onOpen={setOpenRow} onFix={fix} />
          ) : null}
          {run && run.status !== "waiting_for_person" ? (
            <section className="panel">
              <ColumnTable run={run} />
            </section>
          ) : null}

          <section className="panel" aria-labelledby="cases-h">
            <h2 id="cases-h" className="panel-h">
              More cases, one click each
            </h2>
            <ul className="cases">
              {CASES.map((c) => (
                <li key={c.id}>
                  <button type="button" className="case" onClick={() => void startCase(c)} disabled={busy !== null || driving || phase === "pulling" || !workspace} aria-describedby={`case-${c.id}`}>
                    <span className="case-title">{busy === c.id ? "Working…" : c.title}</span>
                    <span className="case-lender">{lenderName(c.lender)}</span>
                  </button>
                  <p id={`case-${c.id}`} className="fine">
                    {c.blurb}
                  </p>
                </li>
              ))}
            </ul>
          </section>

          <section className="panel" aria-labelledby="own-h">
            <h2 id="own-h" className="panel-h">
              Pick any file
            </h2>
            <p className="fine">
              Uploads are kept for 24 hours in your own private workspace{workspace ? ` (until ${time(workspace.expiresAt)} tomorrow)` : ""}, then deleted. Please do not upload real customer data.
            </p>
            <label className="field">
              <span>Lender</span>
              <select value={ownLender} onChange={(e) => setOwnLender(e.target.value as Slug)}>
                <option value="alder">Lender Alder</option>
                <option value="birch">Lender Birch</option>
                <option value="cedar">Lender Cedar</option>
              </select>
            </label>
            <form className="own-row" onSubmit={sendOwn}>
              <label className="field">
                <span>Prepared synthetic file</span>
                <select value={ownSample} onChange={(e) => setOwnSample(e.target.value)}>
                  {samples.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.title}: {s.description}
                    </option>
                  ))}
                </select>
              </label>
              <button type="submit" className="btn" disabled={busy !== null || driving || !workspace}>
                Send it
              </button>
            </form>
            <form className="own-row" onSubmit={sendUpload}>
              <label className="field">
                <span>Or your own file (CSV, Excel or JSON, up to 4 MB)</span>
                <input ref={fileInput} type="file" accept=".csv,.txt,.xlsx,.json,text/csv,application/json,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" />
              </label>
              <button type="submit" className="btn" disabled={busy !== null || driving || !workspace}>
                Upload
              </button>
            </form>
          </section>
        </div>

        <aside className="desk-side" aria-label="Totals and lender details">
          <Totals run={run} />
          <Health lenders={health} />
          <Formats lender={viewLender} onLender={setViewLender} refreshKey={refreshKey} runs={runs} />
          <History lender={viewLender} onLender={setViewLender} refreshKey={refreshKey} runs={runs} wanted={wantedAccount} />
          <Files runs={runs} current={run?.id ?? null} onOpen={openRun} />
        </aside>
      </div>
    </div>
  );
}
