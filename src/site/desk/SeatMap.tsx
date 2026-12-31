"use client";

import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { HELD_BLUE, SEAT_COLOURS } from "../config.ts";
import { drawSeatBack, fitCanvas, scatter } from "../seats.ts";
import { n } from "./format.ts";

interface Props {
  total: number;
  /** Rows with an outcome so far: positions below this are counted. */
  counted: number;
  /** Positions (seq) of rows held back. */
  held: ReadonlyMap<number, number>;
  /** The batch that was rolled back when the plug was pulled, as [from, to). */
  rolledBack: [number, number] | null;
  onOpenRow: (rowNumber: number) => void;
  seed: number;
}

const PAD = 8;

function layout(width: number, total: number) {
  const inner = Math.max(100, width - PAD * 2);
  const target = 440;
  const size = Math.max(6, Math.min(26, Math.floor(Math.sqrt((inner * target) / Math.max(1, total)))));
  const cols = Math.max(1, Math.floor(inner / size));
  const rows = Math.ceil(total / cols);
  return { size, cols, rows, height: rows * size + PAD * 2, offsetX: PAD + Math.floor((inner - cols * size) / 2) };
}

/**
 * One seat per row of the current file. A white card is a counted row, a blue card a held-back row,
 * and a bare seat a row not read yet. Pressing a blue seat opens that row.
 */
export function SeatMap({ total, counted, held, rolledBack, onOpenRow, seed }: Props) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const seatsLayer = useRef<HTMLCanvasElement | null>(null);
  const [width, setWidth] = useState(0);
  const [focusSeq, setFocusSeq] = useState<number | null>(null);
  const [hoverHeld, setHoverHeld] = useState(false);
  const heldSeqs = useMemo(() => [...held.keys()].filter((s) => s < counted).sort((a, b) => a - b), [held, counted]);
  const geo = useMemo(() => (width > 0 ? layout(width, total) : null), [width, total]);

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  // The bare seats are drawn once per layout; cards are drawn over them on every change.
  useEffect(() => {
    if (!geo) return;
    const layer = document.createElement("canvas");
    const ctx = fitCanvas(layer, width, geo.height, 2);
    if (!ctx) return;
    ctx.fillStyle = "#1e1636";
    ctx.fillRect(0, 0, width, geo.height);
    const colours = scatter(geo.cols, geo.rows, seed);
    for (let i = 0; i < total; i++) {
      const x = geo.offsetX + (i % geo.cols) * geo.size;
      const y = PAD + Math.floor(i / geo.cols) * geo.size;
      const g = Math.max(1, Math.round(geo.size * 0.12));
      drawSeatBack(ctx, x + g, y + g, geo.size - g * 2, geo.size - g * 2, SEAT_COLOURS[colours[i]!]!);
    }
    seatsLayer.current = layer;
  }, [geo, width, total, seed]);

  useEffect(() => {
    const c = canvas.current;
    const layer = seatsLayer.current;
    if (!c || !geo || !layer) return;
    const ctx = fitCanvas(c, width, geo.height, 2);
    if (!ctx) return;
    ctx.drawImage(layer, 0, 0, width, geo.height);
    const s = geo.size;
    const inset = Math.max(1, Math.round(s * 0.08));
    for (let i = 0; i < Math.min(counted, total); i++) {
      const x = geo.offsetX + (i % geo.cols) * s;
      const y = PAD + Math.floor(i / geo.cols) * s;
      if (held.has(i)) continue;
      ctx.fillStyle = "rgba(8,3,22,0.45)";
      ctx.fillRect(x + inset + 1, y + inset + 1, s - inset * 2, s - inset * 2);
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(x + inset, y + inset, s - inset * 2, s - inset * 2);
    }
    // Held-back cards go on top, a little larger than a seat and ringed in white, so a few stand out among thousands.
    for (const seq of held.keys()) {
      if (seq >= Math.min(counted, total)) continue;
      const x = geo.offsetX + (seq % geo.cols) * s;
      const y = PAD + Math.floor(seq / geo.cols) * s;
      const grow = s < 12 ? 2 : 0;
      ctx.fillStyle = HELD_BLUE;
      ctx.fillRect(x - grow, y - grow, s + grow * 2, s + grow * 2);
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 1;
      ctx.strokeRect(x - grow + 0.5, y - grow + 0.5, s + grow * 2 - 1, s + grow * 2 - 1);
    }
    if (rolledBack) {
      ctx.strokeStyle = "#ff3d8b";
      ctx.lineWidth = 2;
      for (let i = rolledBack[0]; i < Math.min(rolledBack[1], total); i++) {
        const x = geo.offsetX + (i % geo.cols) * s;
        const y = PAD + Math.floor(i / geo.cols) * s;
        ctx.strokeRect(x + 1, y + 1, s - 2, s - 2);
      }
    }
    if (focusSeq !== null) {
      const x = geo.offsetX + (focusSeq % geo.cols) * s;
      const y = PAD + Math.floor(focusSeq / geo.cols) * s;
      ctx.strokeStyle = "#ffc21a";
      ctx.lineWidth = 3;
      ctx.strokeRect(x - 2, y - 2, s + 4, s + 4);
    }
  }, [geo, width, total, counted, held, rolledBack, focusSeq]);

  const seqAt = (e: MouseEvent<HTMLCanvasElement>): number | null => {
    if (!geo) return null;
    const box = e.currentTarget.getBoundingClientRect();
    const col = Math.floor((e.clientX - box.left - geo.offsetX) / geo.size);
    const row = Math.floor((e.clientY - box.top - PAD) / geo.size);
    if (col < 0 || col >= geo.cols || row < 0) return null;
    const seq = row * geo.cols + col;
    return seq < total ? seq : null;
  };

  const onClick = (e: MouseEvent<HTMLCanvasElement>) => {
    const seq = seqAt(e);
    if (seq !== null && seq < counted && held.has(seq)) {
      setFocusSeq(seq);
      onOpenRow(held.get(seq)!);
    }
  };

  const onKey = (e: KeyboardEvent<HTMLCanvasElement>) => {
    if (heldSeqs.length === 0) return;
    const at = focusSeq === null ? -1 : heldSeqs.indexOf(focusSeq);
    if (e.key === "ArrowRight" || e.key === "ArrowDown") {
      e.preventDefault();
      setFocusSeq(heldSeqs[(at + 1) % heldSeqs.length]!);
    } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
      e.preventDefault();
      setFocusSeq(heldSeqs[(at - 1 + heldSeqs.length) % heldSeqs.length]!);
    } else if ((e.key === "Enter" || e.key === " ") && focusSeq !== null) {
      e.preventDefault();
      onOpenRow(held.get(focusSeq)!);
    }
  };

  const heldCount = heldSeqs.length;
  const label =
    `Seat map of the current file: ${n(total)} seats, one per row. ${n(Math.min(counted, total))} counted, ` +
    `${n(heldCount)} held back, ${n(Math.max(0, total - counted))} not read yet.` +
    (heldCount > 0 ? " Use the arrow keys to move between held-back rows and Enter to open one." : "");

  return (
    <div className="seatmap">
      <div ref={wrap} className="seatmap-canvas">
        <canvas
          ref={canvas}
          tabIndex={0}
          aria-label={label}
          style={{ height: geo?.height ?? 120, cursor: hoverHeld ? "pointer" : "default" }}
          onClick={onClick}
          onKeyDown={onKey}
          onBlur={() => setFocusSeq(null)}
          onMouseMove={(e) => {
            const seq = seqAt(e);
            setHoverHeld(seq !== null && seq < counted && held.has(seq));
          }}
          onMouseLeave={() => setHoverHeld(false)}
        />
      </div>
      <ul className="seatmap-legend">
        <li>
          <span className="key key-white" aria-hidden="true" /> White card: counted
        </li>
        <li>
          <span className="key key-blue" aria-hidden="true" /> Blue card: held back (press to open)
        </li>
        <li>
          <span className="key key-bare" aria-hidden="true" /> Bare seat: not read yet
        </li>
        {rolledBack ? (
          <li>
            <span className="key key-rolled" aria-hidden="true" /> Pink outline: the batch that was rolled back
          </li>
        ) : null}
      </ul>
    </div>
  );
}
