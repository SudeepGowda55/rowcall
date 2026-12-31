/**
 * The desk's one-click cases. Each names the lender it uses, so cases do not get in each other's way:
 * Alder takes the big file and its held rows: no later file touches its accounts, so a held row can always be
 * fixed (a newer file for the same account rightly refuses an older row's fix). Birch takes the column question,
 * which its renamed file reliably raises against its first file. Cedar takes the cases that send later files.
 * A case that compares with an earlier file first loads that lender's usual first file if it has none.
 */
export interface DeskCase {
  id: string;
  title: string;
  blurb: string;
  lender: "alder" | "birch" | "cedar";
  sample?: string;
  pull?: boolean;
  /** Needs an accepted earlier file for the lender to compare with. */
  needsBase: boolean;
  /** Sends the lender's first file again, to show that a file sent twice changes nothing. */
  twice?: boolean;
}

export const BASE_SAMPLE = "first-file";

export const MAIN_CASE: DeskCase = {
  id: "big",
  title: "Load the big file",
  blurb: "Lender Alder's first file: about four thousand accounts, in batches small enough to pull the plug halfway.",
  lender: "alder",
  sample: "big-file",
  needsBase: false,
};

export const CASES: readonly DeskCase[] = [
  {
    id: "person",
    title: "Columns that need a person",
    blurb: "Three headers renamed. One the engine is not sure about waits for you, with its best guesses and three masked values.",
    lender: "birch",
    sample: "renamed-columns",
    needsBase: true,
  },
  {
    id: "risky",
    title: "A risky change",
    blurb: "Amounts arrive in fils instead of dirhams. The run stops before loading anything and shows old against new.",
    lender: "cedar",
    sample: "amounts-in-fils",
    needsBase: true,
  },
  {
    id: "held",
    title: "Held rows to fix",
    blurb: "The big file's bad rows, each held back with a plain reason and the raw cell. Fix one and only that row goes through again.",
    lender: "alder",
    sample: "big-file",
    needsBase: false,
  },
  {
    id: "pull",
    title: "Pull from the lender's API",
    blurb: "A paged API that answers 429 and 500 on purpose. Row Call retries, honours Retry-After and resumes from the last good page.",
    lender: "cedar",
    pull: true,
    needsBase: true,
  },
  {
    id: "twice",
    title: "The same file twice",
    blurb: "Send Lender Birch's first file again. It is recognised by its content, and nothing changes.",
    lender: "birch",
    sample: BASE_SAMPLE,
    needsBase: true,
    twice: true,
  },
  {
    id: "next",
    title: "Next month's file",
    blurb: "The same accounts a month later. Each changed account keeps its before and after, and the run that made it.",
    lender: "cedar",
    sample: "next-month",
    needsBase: true,
  },
];

/** How often the desk reads the run while a call to advance it is working, in milliseconds. */
export const POLL_MS = 250;
/** Share of the mock lender API's page requests that fail on purpose during the desk's pull. */
export const PULL_FLAKY = 0.5;
