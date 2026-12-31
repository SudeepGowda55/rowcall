import type { Metadata } from "next";
import { OG_IMAGE, SITE_NAME } from "./config.ts";

/**
 * Metadata for one route. The image is listed on every route: in Next, a route's openGraph and twitter
 * objects replace the parent's, so leaving it to the root layout would drop og:image from that page.
 */
export function pageMeta(input: { title: string; description: string; path: string; absoluteTitle?: boolean }): Metadata {
  const title = input.absoluteTitle ? { absolute: input.title } : input.title;
  const fullTitle = input.absoluteTitle ? input.title : `${input.title} · ${SITE_NAME}`;
  return {
    title,
    description: input.description,
    alternates: { canonical: input.path },
    openGraph: {
      type: "website",
      siteName: SITE_NAME,
      title: fullTitle,
      description: input.description,
      url: input.path,
      images: [OG_IMAGE],
    },
    twitter: { card: "summary_large_image", title: fullTitle, description: input.description, images: [OG_IMAGE.url] },
  };
}
