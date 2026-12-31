"use client";

import { useEffect, useRef } from "react";
import { PITCH_Y } from "../seats.ts";

const CONTROLS = "a,button,input,select,textarea,summary,label,canvas[tabindex],[role=button],[role=radio],[role=tab]";

/**
 * A thin band that lights the whole row of seats under the pointer, snapped to the mosaic's rows and
 * brighter over anything that can be pressed. Only on devices with a fine pointer that can hover.
 */
export function PointerBand() {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el || !window.matchMedia("(hover: hover) and (pointer: fine)").matches) return;
    let row = -1;
    const move = (e: PointerEvent) => {
      if (e.pointerType !== "mouse" && e.pointerType !== "pen") return;
      const next = Math.floor(e.clientY / PITCH_Y);
      if (next !== row) {
        row = next;
        el.style.transform = `translate3d(0, ${row * PITCH_Y}px, 0)`;
      }
      const over = e.target instanceof Element && e.target.closest(CONTROLS) !== null;
      el.dataset.over = over ? "control" : "seat";
      el.dataset.on = "1";
    };
    const leave = () => {
      el.dataset.on = "0";
    };
    window.addEventListener("pointermove", move, { passive: true });
    document.documentElement.addEventListener("pointerleave", leave);
    window.addEventListener("blur", leave);
    return () => {
      window.removeEventListener("pointermove", move);
      document.documentElement.removeEventListener("pointerleave", leave);
      window.removeEventListener("blur", leave);
    };
  }, []);

  return <div ref={ref} className="pointer-band" aria-hidden="true" data-on="0" style={{ height: PITCH_Y }} />;
}
