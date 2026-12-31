"use client";

import { useEffect, useRef, type ElementType } from "react";
import { pageIsCovered, REVEALED_EVENT } from "../motion.ts";

/**
 * A heading whose letters hinge up from their base in a wave, like people standing. Screen readers get the
 * plain text from aria-label; each letter is an inline-block, and the spaces stay outside the word groups.
 */
export function Hinge({ text, as: Tag = "h2", className, id }: { text: string; as?: ElementType; className?: string; id?: string }) {
  const ref = useRef<HTMLElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let done = false;
    const stand = () => {
      if (done) return;
      done = true;
      el.dataset.stand = "1";
    };
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        observer.disconnect();
        if (pageIsCovered()) window.addEventListener(REVEALED_EVENT, stand, { once: true });
        else stand();
      },
      { rootMargin: "0px 0px -8% 0px" },
    );
    observer.observe(el);
    return () => {
      observer.disconnect();
      window.removeEventListener(REVEALED_EVENT, stand);
    };
  }, []);

  let n = 0;
  const words = text.split(" ");
  return (
    <Tag ref={ref} id={id} className={`hinge ${className ?? ""}`} aria-label={text} data-stand="0">
      {words.map((word, w) => (
        <span key={w}>
          <span className="hinge-word" aria-hidden="true">
            {Array.from(word).map((ch, i) => (
              <span key={i} className="hinge-letter" style={{ ["--i" as string]: n++ }}>
                {ch}
              </span>
            ))}
          </span>
          {w < words.length - 1 ? " " : null}
        </span>
      ))}
    </Tag>
  );
}
