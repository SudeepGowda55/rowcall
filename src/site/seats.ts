import { SEAT_COLOURS } from "./config.ts";

/** Seat pitch of the mosaic in CSS pixels. The pointer band and the page change use the same rows. */
export const PITCH_X = 40;
export const PITCH_Y = 46;

/** Small seeded generator (mulberry32), so the stand looks the same on every visit. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * A seeded scatter of the four seat colours, row by row, with no two equal neighbours in a row
 * (and none equal to the seat straight below, so no vertical stripes form either).
 */
export function scatter(cols: number, rows: number, seed: number): Uint8Array {
  const r = rng(seed);
  const out = new Uint8Array(cols * rows);
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const left = x > 0 ? out[y * cols + x - 1] : -1;
      const below = y > 0 ? out[(y - 1) * cols + x] : -1;
      let c = Math.floor(r() * 4);
      for (let k = 0; k < 4 && (c === left || c === below); k++) c = (c + 1) % 4;
      out[y * cols + x] = c;
    }
  }
  return out;
}

function shade(hex: string, amount: number): string {
  const n = parseInt(hex.slice(1), 16);
  const mix = (v: number) => Math.round(amount >= 0 ? v + (255 - v) * amount : v * (1 + amount));
  return `rgb(${mix((n >> 16) & 255)},${mix((n >> 8) & 255)},${mix(n & 255)})`;
}

function seatPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) {
  const top = Math.min(w * 0.42, h * 0.5);
  const foot = Math.min(3, w * 0.1);
  ctx.beginPath();
  ctx.moveTo(x, y + h - foot);
  ctx.lineTo(x, y + top);
  ctx.bezierCurveTo(x, y + top * 0.18, x + w * 0.2, y, x + w / 2, y);
  ctx.bezierCurveTo(x + w * 0.8, y, x + w, y + top * 0.18, x + w, y + top);
  ctx.lineTo(x + w, y + h - foot);
  ctx.quadraticCurveTo(x + w, y + h, x + w - foot, y + h);
  ctx.lineTo(x + foot, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - foot);
  ctx.closePath();
}

/** One moulded plastic seat back, seen head-on: rounded top, soft highlight, darker curved edges. */
export function drawSeatBack(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, colour: string) {
  seatPath(ctx, x, y, w, h);
  const vertical = ctx.createLinearGradient(0, y, 0, y + h);
  vertical.addColorStop(0, shade(colour, 0.28));
  vertical.addColorStop(0.32, colour);
  vertical.addColorStop(1, shade(colour, -0.38));
  ctx.fillStyle = vertical;
  ctx.fill();

  // The back curves away at both sides, so its edges catch less light.
  const across = ctx.createLinearGradient(x, 0, x + w, 0);
  across.addColorStop(0, "rgba(26,16,51,0.30)");
  across.addColorStop(0.22, "rgba(26,16,51,0)");
  across.addColorStop(0.7, "rgba(26,16,51,0)");
  across.addColorStop(1, "rgba(26,16,51,0.38)");
  ctx.fillStyle = across;
  ctx.fill();

  // Gloss: a soft highlight near the top left, and a thin lit rim along the top edge.
  const gloss = ctx.createRadialGradient(x + w * 0.36, y + h * 0.2, 0, x + w * 0.36, y + h * 0.2, w * 0.5);
  gloss.addColorStop(0, "rgba(255,255,255,0.62)");
  gloss.addColorStop(0.45, "rgba(255,255,255,0.14)");
  gloss.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = gloss;
  ctx.fill();
  ctx.save();
  ctx.clip();
  ctx.strokeStyle = "rgba(255,255,255,0.35)";
  ctx.lineWidth = Math.max(1, w * 0.05);
  ctx.beginPath();
  ctx.moveTo(x + w * 0.16, y + h * 0.16);
  ctx.quadraticCurveTo(x + w / 2, y - h * 0.02, x + w * 0.84, y + h * 0.16);
  ctx.stroke();
  ctx.restore();
  ctx.strokeStyle = "rgba(26,16,51,0.45)";
  ctx.lineWidth = 1;
  seatPath(ctx, x + 0.5, y + 0.5, w - 1, h - 1);
  ctx.stroke();
}

/** A card held up at a seat: white for a counted row, ultramarine for one held back. */
export function drawCard(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, fill: string) {
  const r = Math.min(1.5, w * 0.12);
  ctx.fillStyle = "rgba(10,4,30,0.35)";
  ctx.fillRect(x + 1, y + 1.5, w, h);
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fillStyle = fill;
  ctx.fill();
}

/**
 * Rows of seat backs between start and end row, on a concrete step with a shadow under each row.
 * Used for the full-bleed background, the desk's band and the page change strips.
 */
export function drawRows(
  ctx: CanvasRenderingContext2D,
  width: number,
  options: { firstRow: number; rows: number; seed: number; offsetX?: number },
) {
  const cols = Math.ceil(width / PITCH_X) + 2;
  const colours = scatter(cols, options.firstRow + options.rows, options.seed);
  for (let ry = 0; ry < options.rows; ry++) {
    const row = options.firstRow + ry;
    const top = ry * PITCH_Y;
    // The step the row stands on: dark concrete, lit a little from the front edge.
    const step = ctx.createLinearGradient(0, top, 0, top + PITCH_Y);
    step.addColorStop(0, "#2a2046");
    step.addColorStop(0.7, "#1e1636");
    step.addColorStop(1, "#140d27");
    ctx.fillStyle = step;
    ctx.fillRect(0, top, width, PITCH_Y);
    const shift = options.offsetX ?? 0;
    for (let c = 0; c < cols; c++) {
      const x = (c - 1) * PITCH_X + shift + 4;
      drawSeatBack(ctx, x, top + 6, PITCH_X - 8, PITCH_Y - 14, SEAT_COLOURS[colours[row * cols + c]!]!);
    }
    // Shadow the seats cast onto the step below them.
    const shadow = ctx.createLinearGradient(0, top + PITCH_Y - 8, 0, top + PITCH_Y);
    shadow.addColorStop(0, "rgba(8,3,22,0.55)");
    shadow.addColorStop(1, "rgba(8,3,22,0)");
    ctx.fillStyle = shadow;
    ctx.fillRect(0, top + PITCH_Y - 8, width, 8);
  }
}

/** Sizes a canvas to its CSS box at the device pixel ratio (clamped) and returns a context in CSS pixels. */
export function fitCanvas(canvas: HTMLCanvasElement, width: number, height: number, maxDpr = 2): CanvasRenderingContext2D | null {
  const dpr = Math.min(maxDpr, window.devicePixelRatio || 1);
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return ctx;
}
