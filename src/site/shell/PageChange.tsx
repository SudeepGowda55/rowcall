"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useRef, type ComponentProps, type MouseEvent, type ReactNode } from "react";
import { prefersReducedMotion, REVEALED_EVENT } from "../motion.ts";
import { drawRows, fitCanvas, PITCH_Y } from "../seats.ts";

type Go = (href: string, fromY: number) => void;
const PageChangeContext = createContext<Go | null>(null);

const STAND_MS = 300;
const SIT_MS = 340;
const STEP_MS = 24;
/** If the new page has not arrived by then, the rows sit down anyway so the screen is never left covered. */
const GIVE_UP_MS = 6000;

const pathOf = (href: string) => new URL(href, window.location.href).pathname;

/**
 * The page change: full-width rows of seat backs stand up one after another, starting at the row that was
 * clicked, the route changes underneath, and then they sit down again from the same row.
 */
export function PageChangeProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const overlay = useRef<HTMLDivElement>(null);
  const job = useRef<{ target: string; fromRow: number; timer: number } | null>(null);
  const built = useRef<{ width: number; rows: number } | null>(null);

  const strips = useCallback((): HTMLCanvasElement[] => {
    const root = overlay.current!;
    const width = window.innerWidth;
    const rows = Math.ceil(window.innerHeight / PITCH_Y) + 1;
    if (built.current?.width !== width || built.current.rows !== rows) {
      root.replaceChildren();
      for (let i = 0; i < rows; i++) {
        const c = document.createElement("canvas");
        c.className = "page-change-row";
        c.style.top = `${i * PITCH_Y}px`;
        c.style.height = `${PITCH_Y}px`;
        const ctx = fitCanvas(c, width, PITCH_Y, 1.5);
        if (ctx) drawRows(ctx, width, { firstRow: i, rows: 1, seed: 4242, offsetX: (i % 3) * 13 });
        root.appendChild(c);
      }
      built.current = { width, rows };
    }
    return Array.from(root.children) as HTMLCanvasElement[];
  }, []);

  const sitDown = useCallback(async () => {
    const current = job.current;
    if (!current || !overlay.current) return;
    window.clearTimeout(current.timer);
    job.current = null;
    const rows = strips();
    document.documentElement.dataset.pageChange = "revealing";
    window.dispatchEvent(new Event(REVEALED_EVENT));
    await Promise.all(
      rows.map(
        (el, i) =>
          el.animate([{ transform: "perspective(900px) rotateX(0deg)" }, { transform: "perspective(900px) rotateX(-92deg)" }], {
            duration: SIT_MS,
            delay: Math.abs(i - current.fromRow) * STEP_MS,
            easing: "cubic-bezier(.5,0,.75,0)",
            fill: "forwards",
          }).finished,
      ),
    ).catch(() => undefined);
    overlay.current.dataset.active = "0";
    delete document.documentElement.dataset.pageChange;
    for (const el of rows) el.getAnimations().forEach((a) => a.cancel());
    document.getElementById("main")?.focus({ preventScroll: true });
  }, [strips]);

  const go = useCallback<Go>(
    (href, fromY) => {
      const target = pathOf(href);
      if (job.current) return;
      if (target === window.location.pathname) {
        window.__lenis?.scrollTo(0) ?? window.scrollTo({ top: 0 });
        return;
      }
      if (prefersReducedMotion() || !overlay.current) {
        router.push(href);
        return;
      }
      router.prefetch(href);
      const rows = strips();
      const fromRow = Math.max(0, Math.min(rows.length - 1, Math.floor(fromY / PITCH_Y)));
      job.current = { target, fromRow, timer: window.setTimeout(() => void sitDown(), GIVE_UP_MS) };
      overlay.current.dataset.active = "1";
      document.documentElement.dataset.pageChange = "covering";
      Promise.all(
        rows.map(
          (el, i) =>
            el.animate([{ transform: "perspective(900px) rotateX(-92deg)" }, { transform: "perspective(900px) rotateX(0deg)" }], {
              duration: STAND_MS,
              delay: Math.abs(i - fromRow) * STEP_MS,
              easing: "cubic-bezier(.2,.9,.3,1.12)",
              fill: "forwards",
            }).finished,
        ),
      )
        .catch(() => undefined)
        .then(() => router.push(href));
    },
    [router, strips, sitDown],
  );

  // The new route has rendered: give it two frames to lay out, then uncover it.
  useEffect(() => {
    if (!job.current || job.current.target !== pathname) return;
    let b = 0;
    const a = requestAnimationFrame(() => {
      b = requestAnimationFrame(() => void sitDown());
    });
    return () => {
      cancelAnimationFrame(a);
      cancelAnimationFrame(b);
    };
  }, [pathname, sitDown]);

  return (
    <PageChangeContext.Provider value={go}>
      {children}
      <div ref={overlay} className="page-change" aria-hidden="true" data-active="0" />
    </PageChangeContext.Provider>
  );
}

/** A link inside the site that plays the page change. Modified clicks (new tab and so on) behave as usual. */
export function PageLink({ href, onClick, ...rest }: ComponentProps<typeof Link> & { href: string }) {
  const go = useContext(PageChangeContext);
  const handle = (e: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(e);
    if (!go || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    const box = e.currentTarget.getBoundingClientRect();
    go(href, e.clientY > 0 ? e.clientY : box.top + box.height / 2);
  };
  return <Link href={href} onClick={handle} {...rest} />;
}
