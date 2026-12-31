"use client";

import { gsap } from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { useEffect, useRef } from "react";
import { SEAT_COLOURS } from "../config.ts";
import { prefersReducedMotion } from "../motion.ts";
import { drawSeatBack, fitCanvas, scatter } from "../seats.ts";

gsap.registerPlugin(ScrollTrigger);

export interface CrashImport {
  plan: string;
  rows: number;
  kills: number;
  same: boolean;
}

/**
 * The proof page's scroll-linked moment: one seat per crash-test import. Scrolling through raises each
 * import's card in order, white if it matched the uninterrupted import document by document, while the
 * counters beside it count up the same imports.
 */
export function CrashStrip({ imports }: { imports: CrashImport[] }) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const shown = useRef<HTMLSpanElement>(null);
  const rows = useRef<HTMLSpanElement>(null);
  const kills = useRef<HTMLSpanElement>(null);
  const diff = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const el = canvas.current;
    const box = wrap.current;
    if (!el || !box) return;
    const cum = imports.reduce<Array<{ rows: number; kills: number; diff: number }>>((acc, x) => {
      const prev = acc.at(-1) ?? { rows: 0, kills: 0, diff: 0 };
      acc.push({ rows: prev.rows + x.rows, kills: prev.kills + x.kills, diff: prev.diff + (x.same ? 0 : 1) });
      return acc;
    }, []);
    let width = 0;
    let layout = { cols: 1, size: 10 };
    let colours: Uint8Array = new Uint8Array(0);
    let raised = -1;

    const draw = (count: number) => {
      const ctx = fitCanvas(el, width, Math.ceil(imports.length / layout.cols) * layout.size + 8, 2);
      if (!ctx) return;
      ctx.fillStyle = "#1e1636";
      ctx.fillRect(0, 0, width, el.height);
      const s = layout.size;
      imports.forEach((imp, i) => {
        const x = 4 + (i % layout.cols) * s;
        const y = 4 + Math.floor(i / layout.cols) * s;
        drawSeatBack(ctx, x + 2, y + 3, s - 4, s - 5, SEAT_COLOURS[colours[i]!]!);
        if (i < count) {
          ctx.fillStyle = "rgba(8,3,22,0.45)";
          ctx.fillRect(x + 3, y + 2, s - 4, s - 4);
          ctx.fillStyle = imp.same ? "#ffffff" : "#ff7a1a";
          ctx.fillRect(x + 2, y + 1, s - 4, s - 4);
        }
      });
    };
    const resize = () => {
      width = box.clientWidth;
      const size = Math.max(22, Math.min(40, Math.floor(width / 24)));
      const cols = Math.max(1, Math.floor((width - 8) / size));
      layout = { cols, size };
      colours = scatter(cols, Math.ceil(imports.length / cols), 120);
      el.style.height = `${Math.ceil(imports.length / cols) * size + 8}px`;
      draw(Math.max(0, raised));
    };
    const set = (count: number) => {
      if (count === raised) return;
      raised = count;
      draw(count);
      const c = count > 0 ? cum[count - 1]! : { rows: 0, kills: 0, diff: 0 };
      if (shown.current) shown.current.textContent = count.toLocaleString("en-US");
      if (rows.current) rows.current.textContent = c.rows.toLocaleString("en-US");
      if (kills.current) kills.current.textContent = c.kills.toLocaleString("en-US");
      if (diff.current) diff.current.textContent = c.diff.toLocaleString("en-US");
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(box);
    if (prefersReducedMotion()) {
      set(imports.length);
      return () => ro.disconnect();
    }
    set(0);
    const st = ScrollTrigger.create({
      trigger: box,
      start: "top 85%",
      end: "bottom 35%",
      scrub: true,
      onUpdate: (self) => set(Math.round(self.progress * imports.length)),
    });
    return () => {
      st.kill();
      ro.disconnect();
    };
  }, [imports]);

  return (
    <div className="crash-strip">
      <div ref={wrap} className="crash-canvas">
        <canvas
          ref={canvas}
          role="img"
          aria-label={`One seat per crash-test import, ${imports.length} in all. ${imports.filter((i) => i.same).length} matched the uninterrupted import document by document.`}
        />
      </div>
      <dl className="crash-counters" aria-hidden="true">
        <div>
          <dt>Imports compared</dt>
          <dd className="num" ref={shown}>
            {imports.length}
          </dd>
        </div>
        <div>
          <dt>Rows in them</dt>
          <dd className="num" ref={rows}>
            0
          </dd>
        </div>
        <div>
          <dt>Workers killed</dt>
          <dd className="num" ref={kills}>
            0
          </dd>
        </div>
        <div>
          <dt>Imports with any difference</dt>
          <dd className="num" ref={diff}>
            0
          </dd>
        </div>
      </dl>
    </div>
  );
}
