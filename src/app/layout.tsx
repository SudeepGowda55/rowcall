import type { Metadata, Viewport } from "next";
import { Dela_Gothic_One, Gantari, Recursive } from "next/font/google";
import type { ReactNode } from "react";
import { OG_IMAGE, SITE_NAME, SITE_URL } from "@/site/config.ts";
import { Shell } from "@/site/shell/Shell.tsx";
// All styles load once here: per-page imports made Next preload other pages' CSS whenever their links prefetched.
import "./globals.css";
import "@/site/desk/desk.css";
import "@/site/home/home.css";
import "@/site/proof/proof.css";
import "@/site/how/how.css";

// next/font downloads these at build time and serves them from this site; no request goes to Google at runtime.
const display = Dela_Gothic_One({ weight: "400", subsets: ["latin"], variable: "--font-display", display: "swap" });
const text = Gantari({ subsets: ["latin"], variable: "--font-text", display: "swap" });
const mono = Recursive({ subsets: ["latin"], axes: ["MONO", "CASL"], variable: "--font-mono", display: "swap" });

const description =
  "Row Call loads a lender's messy account file so every row is accounted for, even when the file's format changes or the import dies halfway.";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: { default: `${SITE_NAME} · Every row answers`, template: `%s · ${SITE_NAME}` },
  description,
  applicationName: SITE_NAME,
  authors: [{ name: "Sudeep B D" }],
  openGraph: { type: "website", siteName: SITE_NAME, title: SITE_NAME, description, url: "/", images: [OG_IMAGE] },
  twitter: { card: "summary_large_image", title: SITE_NAME, description, images: [OG_IMAGE.url] },
};

export const viewport: Viewport = {
  themeColor: "#1a1033",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${display.variable} ${text.variable} ${mono.variable}`} suppressHydrationWarning>
      <head>
        {/* Lets the CSS hide letters that are about to stand up; without script they are simply shown. */}
        <script dangerouslySetInnerHTML={{ __html: "document.documentElement.classList.add('js')" }} />
      </head>
      <body>
        <Shell>{children}</Shell>
      </body>
    </html>
  );
}
