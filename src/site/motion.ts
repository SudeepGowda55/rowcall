"use client";

import { useSyncExternalStore } from "react";

const QUERY = "(prefers-reduced-motion: reduce)";

export function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && window.matchMedia(QUERY).matches;
}

function subscribe(onChange: () => void) {
  const mq = window.matchMedia(QUERY);
  mq.addEventListener("change", onChange);
  return () => mq.removeEventListener("change", onChange);
}

/** True when the visitor asked for less motion. False during server rendering. */
export function useReducedMotion(): boolean {
  return useSyncExternalStore(subscribe, prefersReducedMotion, () => false);
}

/** Fired on window when a page change has uncovered the new page, so its headings can stand up. */
export const REVEALED_EVENT = "rowcall:revealed";

/** True while the page change covers the screen. */
export function pageIsCovered(): boolean {
  return typeof document !== "undefined" && document.documentElement.dataset.pageChange === "covering";
}

declare global {
  interface Window {
    __lenis?: import("lenis").default;
  }
}
