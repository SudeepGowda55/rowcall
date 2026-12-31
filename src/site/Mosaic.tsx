"use client";

import { useEffect, useRef } from "react";
import { drawRows, fitCanvas, PITCH_Y } from "./seats.ts";

/**
 * The stand's seat backs seen head-on, full bleed behind the page. Drawn once on a fixed canvas (and again
 * only when the width changes), so scrolling costs nothing.
 */
export function Mosaic({ seed = 7 }: { seed?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    let drawnWidth = 0;
    let drawnHeight = 0;
    const draw = () => {
      const width = window.innerWidth;
      // Phones change the height as the address bar hides; draw for the tallest height seen.
      const height = Math.max(window.innerHeight, drawnHeight);
      if (width === drawnWidth && height === drawnHeight) return;
      const ctx = fitCanvas(canvas, width, height, 2);
      if (!ctx) return;
      drawRows(ctx, width, { firstRow: 0, rows: Math.ceil(height / PITCH_Y), seed });
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      drawnWidth = width;
      drawnHeight = height;
      canvas.dataset.ready = "1";
    };
    draw();
    let t = 0;
    const onResize = () => {
      window.clearTimeout(t);
      t = window.setTimeout(draw, 150);
    };
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      window.clearTimeout(t);
    };
  }, [seed]);

  return <canvas ref={ref} className="mosaic" aria-hidden="true" />;
}

/** A band of the same mosaic at the top of a page, scrolling with it (the desk uses this). */
export function MosaicBand({ rows = 4, seed = 3 }: { rows?: number; seed?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    let drawnWidth = 0;
    const draw = () => {
      const width = canvas.parentElement?.clientWidth ?? window.innerWidth;
      if (width === drawnWidth) return;
      const ctx = fitCanvas(canvas, width, rows * PITCH_Y, 2);
      if (!ctx) return;
      drawRows(ctx, width, { firstRow: 0, rows, seed });
      canvas.style.width = `${width}px`;
      drawnWidth = width;
    };
    draw();
    const ro = new ResizeObserver(draw);
    if (canvas.parentElement) ro.observe(canvas.parentElement);
    return () => ro.disconnect();
  }, [rows, seed]);

  return <canvas ref={ref} className="mosaic-band" aria-hidden="true" style={{ height: rows * PITCH_Y }} />;
}
