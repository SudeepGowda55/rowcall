"use client";

import { gsap } from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { useEffect, useRef, useState } from "react";
import { prefersReducedMotion } from "../motion.ts";
import { PageLink } from "../shell/PageChange.tsx";
import { standReport, standTargets } from "./stand/store.ts";

gsap.registerPlugin(ScrollTrigger);

// Start fetching the 3D chunk as soon as this module runs, in parallel with hydration.
const scene = typeof window === "undefined" ? null : import("./stand/scene.ts");

export interface Chapter {
  title: string;
  body: string;
}

function webglAvailable(): boolean {
  try {
    const c = document.createElement("canvas");
    return !!(c.getContext("webgl2") ?? c.getContext("webgl"));
  } catch {
    return false;
  }
}

/**
 * The 3D stand, pinned behind the hero and the scroll story. In the hero it runs its own labelled
 * simulation; through the chapters, one scrubbed timeline tweens the plain store it reads.
 */
export function StandStage({ chapters }: { chapters: Chapter[] }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const stage = useRef<HTMLElement>(null);
  const story = useRef<HTMLDivElement>(null);
  const counted = useRef<HTMLSpanElement>(null);
  const held = useRef<HTMLSpanElement>(null);
  const phase = useRef<HTMLSpanElement>(null);
  const [state, setState] = useState<"loading" | "ready" | "flat">("loading");

  useEffect(() => {
    const el = canvas.current;
    if (!el || !scene) return;
    if (!webglAvailable()) {
      setState("flat");
      return;
    }
    let handle: { dispose: () => void; setActive: (a: boolean) => void } | null = null;
    let dead = false;
    let visible = true;
    scene
      .then(({ createStand }) => {
        if (dead) return;
        handle = createStand(el, { reducedMotion: prefersReducedMotion(), onFirstFrame: () => setState("ready") });
      })
      .catch(() => setState("flat"));
    // Stop drawing when the stand is off screen or the tab is hidden.
    const io = new IntersectionObserver(([e]) => {
      visible = !!e?.isIntersecting;
      handle?.setActive(visible && !document.hidden);
    });
    if (stage.current) io.observe(stage.current);
    const onVis = () => handle?.setActive(visible && !document.hidden);
    document.addEventListener("visibilitychange", onVis);
    return () => {
      dead = true;
      io.disconnect();
      document.removeEventListener("visibilitychange", onVis);
      handle?.dispose();
    };
  }, []);

  // The label beside the simulation, refreshed a few times a second from what the scene reports.
  useEffect(() => {
    const words = { counting: "counting", plug: "plug pulled; the unfinished batch rolls back", resumed: "picked up where it stopped", done: "every row accounted for" };
    const t = window.setInterval(() => {
      if (counted.current) counted.current.textContent = standReport.counted.toLocaleString("en-US");
      if (held.current) held.current.textContent = standReport.held.toLocaleString("en-US");
      if (phase.current) phase.current.textContent = words[standReport.phase];
    }, 150);
    return () => window.clearInterval(t);
  }, []);

  // One scrubbed timeline over the chapters, tweening the store. The scene eases toward it.
  useEffect(() => {
    const el = story.current;
    if (!el) return;
    const s = standTargets;
    Object.assign(s, { story: 0, front: 0, rename: 0, plug: 0, rollback: 0, done: 0 });
    const tl = gsap.timeline({ paused: true, defaults: { ease: "none" } });
    tl.to(s, { story: 1, duration: 0.35 }, 0)
      .to(s, { front: 0.3, duration: 1 }, 0.3)
      .to(s, { front: 0.5, duration: 1 }, 1.3)
      .to(s, { rename: 1, duration: 0.3 }, 1.4)
      .to(s, { front: 0.55, duration: 0.3 }, 2.3)
      .to(s, { plug: 1, duration: 0.15 }, 2.6)
      .to(s, { rollback: 1, duration: 0.25 }, 2.75)
      .to(s, { rollback: 0, duration: 0.3 }, 3.0)
      .to(s, { plug: 0, duration: 0.2 }, 3.4)
      .to(s, { front: 0.85, duration: 0.8 }, 3.6)
      .to(s, { rename: 0, duration: 0.3 }, 3.6)
      .to(s, { front: 1, duration: 0.6 }, 4.4)
      .to(s, { done: 1, duration: 0.3 }, 5.0)
      .to({}, { duration: 0.3 }, 5.3);
    const st = ScrollTrigger.create({
      trigger: el,
      start: "top 85%",
      end: "bottom bottom",
      scrub: prefersReducedMotion() ? true : 0.6,
      animation: tl,
    });
    return () => {
      st.kill();
      tl.kill();
      Object.assign(s, { story: 0, front: 0, rename: 0, plug: 0, rollback: 0, done: 0 });
    };
  }, []);

  return (
    <section ref={stage} className="stage" data-state={state} aria-labelledby="hero-h">
      <div className="stage-sticky">
        <canvas ref={canvas} className="stand-canvas" aria-hidden="true" />
        <div className="stage-flat" aria-hidden="true" />
        <p className="sim-label card" aria-hidden={state !== "ready"}>
          <span className="sim-dot" aria-hidden="true" />
          <span>
            <strong>Simulation.</strong> 8,000 seats, one per row of a made-up file: <span ref={counted} className="num">0</span> counted,{" "}
            <span ref={held} className="num">0</span> held back, <span ref={phase}>counting</span>.
          </span>
        </p>
      </div>

      <div className="hero">
        <div className="hero-card card">
          <h1 id="hero-h" className="hero-h">
            <span className="hero-h-text">Every row answers.</span>
          </h1>
          <p className="hero-lede">
            A lender sends a messy account file. Row Call loads it so that every row is accounted for, even when the file&apos;s format changes or the import dies halfway.
          </p>
          <div className="hero-actions">
            <PageLink href="/desk" className="btn btn-primary btn-big">
              Open the desk
            </PageLink>
            <PageLink href="/how-it-works" className="btn btn-big">
              How it works
            </PageLink>
          </div>
        </div>
        <p className="scroll-hint card" aria-hidden="true">
          Scroll to watch one import
        </p>
      </div>

      <div ref={story} className="chapters">
        {chapters.map((c) => (
          <article key={c.title} className="chapter">
            <div className="chapter-card card">
              <h2 className="chapter-h">{c.title}</h2>
              <p>{c.body}</p>
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}
