/** Site-wide constants shared by the pages, their metadata and the shell. */
export const SITE_URL = "https://rowcall.sudeepgowda.tech";
export const SITE_NAME = "Row Call";
export const GITHUB_URL = "https://github.com/SudeepGowda55/rowcall";
export const LABEL = "Unofficial demo by Sudeep B D. Not affiliated with ClearGrid.";

/** Every route lists this image itself, because a route's openGraph replaces the parent's instead of merging. */
export const OG_IMAGE = { url: "/og.png", width: 1200, height: 627, alt: "A stadium stand of mixed-colour seats raising white cards that spell Every row answers." };

export const NAV_LINKS = [
  { href: "/desk", label: "Desk" },
  { href: "/how-it-works", label: "How it works" },
  { href: "/proof", label: "Proof" },
] as const;

/** The four seat colours of the stand. Ultramarine is only ever used for held-back rows. */
export const SEAT_COLOURS = ["#ff3d8b", "#ff7a1a", "#ffc21a", "#0fbf8f"] as const;
export const HELD_BLUE = "#2416c7";
export const INK = "#1a1033";
