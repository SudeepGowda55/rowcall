"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { GITHUB_URL, LABEL, NAV_LINKS } from "../config.ts";
import { PageChangeProvider, PageLink } from "./PageChange.tsx";
import { PointerBand } from "./PointerBand.tsx";
import { SmoothScroll } from "./SmoothScroll.tsx";

function GithubMark() {
  return (
    <svg viewBox="0 0 16 16" width="20" height="20" aria-hidden="true" focusable="false">
      <path
        fill="currentColor"
        d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z"
      />
    </svg>
  );
}

function Nav() {
  const pathname = usePathname();
  return (
    <header className="nav-wrap">
      <nav className="nav card" aria-label="Main">
        <PageLink href="/" className="nav-mark" aria-current={pathname === "/" ? "page" : undefined}>
          <span className="nav-mark-seat" aria-hidden="true" />
          Row Call
        </PageLink>
        <ul className="nav-links">
          {NAV_LINKS.map((l) => (
            <li key={l.href}>
              <PageLink href={l.href} className="nav-link" aria-current={pathname === l.href ? "page" : undefined}>
                {l.label}
              </PageLink>
            </li>
          ))}
        </ul>
        <a className="nav-github" href={GITHUB_URL} target="_blank" rel="noopener noreferrer" aria-label="GitHub repository">
          <GithubMark />
        </a>
      </nav>
    </header>
  );
}

function Footer() {
  return (
    <footer className="footer-wrap">
      <div className="footer card">
        <p className="footer-label">{LABEL}</p>
        <p className="footer-note">
          All data here is synthetic. Lender Alder, Lender Birch and Lender Cedar are made up, phones use +971 50 000 xxxx and national IDs start
          with 000.
        </p>
        <ul className="footer-links">
          <li>
            <PageLink href="/">Story</PageLink>
          </li>
          {NAV_LINKS.map((l) => (
            <li key={l.href}>
              <PageLink href={l.href}>{l.label}</PageLink>
            </li>
          ))}
          <li>
            <a href={GITHUB_URL} target="_blank" rel="noopener noreferrer">
              Source on GitHub
            </a>
          </li>
        </ul>
      </div>
    </footer>
  );
}

/** Everything every page shares: nav, footer label, page change, pointer band and smooth scroll. */
export function Shell({ children }: { children: ReactNode }) {
  return (
    <PageChangeProvider>
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <SmoothScroll />
      <Nav />
      <main id="main" tabIndex={-1}>
        {children}
      </main>
      <Footer />
      <PointerBand />
    </PageChangeProvider>
  );
}
