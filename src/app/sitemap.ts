import type { MetadataRoute } from "next";
import { SITE_URL } from "@/site/config.ts";

export default function sitemap(): MetadataRoute.Sitemap {
  return ["/", "/desk", "/how-it-works", "/proof"].map((path) => ({
    url: `${SITE_URL}${path === "/" ? "" : path}`,
    changeFrequency: "monthly",
    priority: path === "/" ? 1 : 0.8,
  }));
}
