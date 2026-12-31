"use client";

import { useEffect, useRef } from "react";
import { HELD_BLUE, SEAT_COLOURS } from "../config.ts";
import { prefersReducedMotion } from "../motion.ts";
import { fitCanvas, rng } from "../seats.ts";

/**
 * The engine as one moving diagram. Raw rows (in the messy seat colours) come out of the file, have their
 * columns matched and compared with the last format, and are staged. A worker takes them a batch at a
 * time into one transaction, where each row is checked and becomes a counted row (white) or a held-back
 * row (blue). Now and then the plug is pulled: the open batch rolls back to staging, the old lease runs
 * out, and a new worker with a higher fencing token carries on. At the end the totals are reconciled.
 */

const FILE_ROWS = 40;
const BATCH = 4;
const HELD_EVERY = [6, 17, 29];

type Where = "file" | "moving" | "staged" | "batch" | "accounts" | "held";
interface Token {
  i: number;
  x: number;
  y: number;
  tx: number;
  ty: number;
  colour: string;
  held: boolean;
  where: Where;
  checked: boolean;
}

interface Station {
  key: string;
  label: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

function layout(width: number, height: number, narrow: boolean): Record<string, Station> {
  const names: Array<[string, string]> = [
    ["read", "Read the file"],
    ["match", "Match columns"],
    ["change", "Notice change"],
    ["stage", "Stage raw rows"],
    ["batch", "Batch in one transaction"],
    ["accounts", "Accounts"],
    ["held", "Held back"],
  ];
  const out: Record<string, Station> = {};
  if (!narrow) {
    const xs = [0.075, 0.205, 0.335, 0.5, 0.7, 0.9, 0.9];
    const ys = [0.46, 0.46, 0.46, 0.46, 0.46, 0.24, 0.72];
    const unit = Math.min(1, width / 960);
    names.forEach(([key, label], i) => {
      const w = (key === "stage" ? 170 : key === "batch" ? 196 : key === "accounts" || key === "held" ? 160 : 118) * unit;
      const h = key === "stage" ? 150 : key === "batch" ? 92 : key === "accounts" ? 120 : key === "held" ? 84 : 64;
      out[key] = { key, label, x: xs[i]! * width, y: ys[i]! * height, w, h };
    });
  } else {
    const ys = [0.06, 0.16, 0.26, 0.43, 0.62, 0.84, 0.84];
    const xs = [0.5, 0.5, 0.5, 0.5, 0.5, 0.27, 0.73];
    names.forEach(([key, label], i) => {
      const w = key === "stage" || key === "batch" ? Math.min(230, width * 0.72) : key === "accounts" || key === "held" ? width * 0.42 : 160;
      const h = key === "stage" ? 140 : key === "batch" ? 84 : key === "accounts" || key === "held" ? 120 : 44;
      out[key] = { key, label, x: xs[i]! * width, y: ys[i]! * height, w, h };
    });
  }
  return out;
}

export function Pipeline() {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const caption = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    const box = wrap.current;
    const el = canvas.current;
    if (!box || !el) return;
    const reduced = prefersReducedMotion();
    let width = 0;
    let height = 0;
    let narrow = false;
    let st = layout(1, 1, false);
    let ctx: CanvasRenderingContext2D | null = null;
    const r = rng(8);

    let tokens: Token[] = [];
    let spawned = 0;
    let spawnT = 0;
    let checkpoint = 0;
    let fence = 1;
    let batchT = 0;
    let phase: "load" | "plug" | "lease" | "reconcile" = "load";
    let phaseT = 0;
    let plugAt = 14 + Math.floor(r() * 10);
    let plugged = false;
    let fileNo = 1;
    let note = "";

    const resize = () => {
      width = box.clientWidth;
      narrow = width < 640;
      height = narrow ? 780 : 360;
      ctx = fitCanvas(el, width, height, 2);
      el.style.height = `${height}px`;
      st = layout(width, height, narrow);
      // Re-aim everything at its station in the new layout.
      for (const t of tokens) aim(t);
      for (const t of tokens) {
        t.x = t.tx;
        t.y = t.ty;
      }
    };

    const slot = (s: Station, n: number, cols: number) => {
      const size = 14;
      const c = n % cols;
      const row = Math.floor(n / cols);
      return { x: s.x - s.w / 2 + 12 + c * (size + 4) + size / 2, y: s.y - s.h / 2 + 30 + row * (size + 4) + size / 2 };
    };

    function aim(t: Token) {
      if (t.where === "staged") {
        const queue = tokens.filter((x) => x.where === "staged");
        const s = st.stage!;
        const p = slot(s, queue.indexOf(t), Math.floor((s.w - 16) / 18));
        t.tx = p.x;
        t.ty = p.y;
      } else if (t.where === "batch") {
        const inBatch = tokens.filter((x) => x.where === "batch");
        const s = st.batch!;
        const p = slot(s, inBatch.indexOf(t), BATCH);
        t.tx = p.x + (s.w - 16 - BATCH * 18) / 2;
        t.ty = p.y + 6;
      } else if (t.where === "accounts" || t.where === "held") {
        const list = tokens.filter((x) => x.where === t.where);
        const s = st[t.where]!;
        const p = slot(s, list.indexOf(t), Math.floor((s.w - 16) / 18));
        t.tx = p.x;
        t.ty = p.y;
      }
    }
    const reaim = () => tokens.forEach(aim);

    function reset() {
      tokens = [];
      spawned = 0;
      checkpoint = 0;
      phase = "load";
      plugged = false;
      plugAt = 12 + Math.floor(r() * 12);
      fileNo += 1;
    }

    function step(dt: number) {
      phaseT += dt;
      // Rows leave the file one after another, pass the matching and the format check, and are staged.
      spawnT += dt;
      if (spawned < FILE_ROWS && spawnT > 0.09) {
        spawnT = 0;
        const s = st.read!;
        tokens.push({ i: spawned, x: s.x, y: s.y, tx: s.x, ty: s.y, colour: SEAT_COLOURS[Math.floor(r() * 4)]!, held: HELD_EVERY.includes(spawned), where: "moving", checked: false });
        spawned++;
      }
      for (const t of tokens) {
        if (t.where === "moving") {
          const order = ["read", "match", "change", "stage"];
          const next = order.find((k) => (narrow ? st[k]!.y > t.y + 1 : st[k]!.x > t.x + 1));
          if (!next || next === "stage") {
            t.where = "staged";
            reaim();
          } else {
            t.tx = st[next]!.x;
            t.ty = st[next]!.y;
          }
        }
      }

      if (phase === "load") {
        const staged = tokens.filter((t) => t.where === "staged" && Math.hypot(t.x - t.tx, t.y - t.ty) < 4);
        const inBatch = tokens.filter((t) => t.where === "batch");
        batchT += dt;
        if (inBatch.length === 0 && staged.length >= Math.min(BATCH, FILE_ROWS - checkpoint) && staged.length > 0 && batchT > 0.35) {
          for (const t of staged.sort((a, b) => a.i - b.i).slice(0, BATCH)) t.where = "batch";
          batchT = 0;
          reaim();
        } else if (inBatch.length > 0 && batchT > 0.5) {
          for (const t of inBatch) t.checked = true;
          if (!plugged && checkpoint >= plugAt) {
            plugged = true;
            phase = "plug";
            phaseT = 0;
            note = `Plug pulled during the batch after row ${checkpoint}. It rolls back.`;
          } else if (batchT > 0.95) {
            // Commit: accounts, outcomes and the checkpoint move together.
            for (const t of inBatch) t.where = t.held ? "held" : "accounts";
            checkpoint += inBatch.length;
            batchT = 0;
            reaim();
            note = `Batch committed. Checkpoint at row ${checkpoint}.`;
            if (checkpoint >= FILE_ROWS) {
              phase = "reconcile";
              phaseT = 0;
            }
          }
        }
      } else if (phase === "plug" && phaseT > 0.9) {
        for (const t of tokens.filter((x) => x.where === "batch")) {
          t.where = "staged";
          t.checked = false;
        }
        reaim();
        phase = "lease";
        phaseT = 0;
      } else if (phase === "lease") {
        const left = Math.max(0, 2.4 - phaseT);
        note = `Nothing from that batch was kept. The old worker's lease runs out in ${left.toFixed(1)} s.`;
        if (left === 0) {
          fence += 1;
          phase = "load";
          batchT = 0;
          note = `A new worker takes over with fencing token ${fence} and starts at row ${checkpoint + 1}.`;
        }
      } else if (phase === "reconcile") {
        const held = tokens.filter((t) => t.where === "held").length;
        note = `${FILE_ROWS} rows in the file = ${FILE_ROWS - held} loaded + ${held} held back. It adds up.`;
        if (phaseT > 3.2) reset();
      }

      const k = 1 - Math.exp(-dt * 9);
      for (const t of tokens) {
        t.x += (t.tx - t.x) * k;
        t.y += (t.ty - t.y) * k;
      }
    }

    function drawStation(c: CanvasRenderingContext2D, s: Station, tone: string, extra?: string) {
      c.fillStyle = "#ffffff";
      c.strokeStyle = tone;
      c.lineWidth = 2;
      c.beginPath();
      c.roundRect(s.x - s.w / 2, s.y - s.h / 2, s.w, s.h, 4);
      c.fill();
      c.stroke();
      c.fillStyle = "#1a1033";
      c.font = "600 12.5px system-ui, sans-serif";
      c.textAlign = "left";
      c.fillText(s.label, s.x - s.w / 2 + 10, s.y - s.h / 2 + 18);
      if (extra) {
        c.fillStyle = "#4a4266";
        c.font = "12px system-ui, sans-serif";
        c.fillText(extra, s.x - s.w / 2 + 10, s.y + s.h / 2 - 9);
      }
    }

    function draw() {
      const c = ctx;
      if (!c) return;
      c.clearRect(0, 0, width, height);
      c.fillStyle = "#f6f5f9";
      c.fillRect(0, 0, width, height);
      // The path rows travel along.
      c.strokeStyle = "rgba(26,16,51,0.25)";
      c.lineWidth = 2;
      c.setLineDash([5, 6]);
      c.beginPath();
      const seq = ["read", "match", "change", "stage", "batch"];
      seq.forEach((k, i) => (i === 0 ? c.moveTo(st[k]!.x, st[k]!.y) : c.lineTo(st[k]!.x, st[k]!.y)));
      c.moveTo(st.batch!.x, st.batch!.y);
      c.lineTo(st.accounts!.x, st.accounts!.y);
      c.moveTo(st.batch!.x, st.batch!.y);
      c.lineTo(st.held!.x, st.held!.y);
      c.stroke();
      c.setLineDash([]);

      const held = tokens.filter((t) => t.where === "held").length;
      const counted = tokens.filter((t) => t.where === "accounts").length;
      drawStation(c, st.read!, "#1a1033", `file ${fileNo}: ${FILE_ROWS} rows`);
      drawStation(c, st.match!, "#1a1033");
      drawStation(c, st.change!, "#1a1033");
      drawStation(c, st.stage!, "#1a1033", `checkpoint: row ${checkpoint}`);
      const tone = phase === "plug" ? "#ff3d8b" : phase === "lease" ? "#ffc21a" : "#1a1033";
      drawStation(c, st.batch!, tone, phase === "lease" ? "waiting for the lease" : `worker, fencing token ${fence}`);
      drawStation(c, st.accounts!, "#0fbf8f", `${counted} counted`);
      drawStation(c, st.held!, HELD_BLUE, `${held} held back`);
      if (phase === "plug") {
        const s = st.batch!;
        c.fillStyle = "rgba(255,61,139,0.14)";
        c.fillRect(s.x - s.w / 2, s.y - s.h / 2, s.w, s.h);
      }

      for (const t of tokens) {
        const size = 14;
        const fill = t.where === "accounts" || (t.checked && !t.held) ? "#ffffff" : t.where === "held" || (t.checked && t.held) ? HELD_BLUE : t.colour;
        c.fillStyle = "rgba(8,3,22,0.3)";
        c.fillRect(t.x - size / 2 + 1.5, t.y - size / 2 + 1.5, size, size);
        c.fillStyle = fill;
        c.fillRect(t.x - size / 2, t.y - size / 2, size, size);
        c.strokeStyle = "#1a1033";
        c.lineWidth = 1;
        c.strokeRect(t.x - size / 2 + 0.5, t.y - size / 2 + 0.5, size - 1, size - 1);
      }
      if (caption.current && caption.current.textContent !== note) caption.current.textContent = note;
    }

    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(box);

    if (reduced) {
      // A still frame part-way through: some rows counted, some held back, a batch open, the rest staged.
      for (let i = 0; i < 600; i++) step(1 / 30);
      for (const t of tokens) {
        t.x = t.tx;
        t.y = t.ty;
      }
      draw();
      return () => ro.disconnect();
    }

    let raf = 0;
    let last = performance.now();
    let visible = true;
    const io = new IntersectionObserver(([e]) => {
      visible = !!e?.isIntersecting;
    });
    io.observe(box);
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      if (!visible) return;
      step(dt);
      draw();
    };
    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      io.disconnect();
      ro.disconnect();
    };
  }, []);

  return (
    <figure className="pipeline">
      <div ref={wrap} className="pipeline-canvas">
        <canvas
          ref={canvas}
          role="img"
          aria-label="Diagram: rows leave the file, have their columns matched and compared with the last format, and are staged. A worker takes four at a time into one transaction, where each becomes a counted row or a held-back row. When the plug is pulled the open batch rolls back to staging, and after the old lease runs out a new worker with a higher fencing token carries on. At the end the rows are reconciled."
        />
      </div>
      <figcaption>
        <span className="pipeline-key">
          <span className="sw sw-raw" aria-hidden="true" /> raw row <span className="sw sw-white" aria-hidden="true" /> counted <span className="sw sw-blue" aria-hidden="true" /> held back
        </span>
        <span ref={caption} className="pipeline-note" aria-hidden="true" />
      </figcaption>
    </figure>
  );
}
