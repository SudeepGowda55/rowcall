/**
 * A plain mutable store between the page and the 3D stand. The scroll story's one scrubbed timeline tweens
 * these numbers; the render loop eases toward them every frame. Nothing here is React state.
 */
export interface StandTargets {
  /** 0: the stand runs its own simulation (the hero). 1: the scroll story drives it. */
  story: number;
  /** How far the wave has got through the file in the story, 0 to 1. */
  front: number;
  /** Seat colours of one stripe of columns re-scattered: a column was renamed in the file. */
  rename: number;
  /** The plug is pulled: the wave freezes and the floodlights dip. */
  plug: number;
  /** The unfinished batch at the front rises and falls back: it was rolled back. */
  rollback: number;
  /** Every row is counted and the totals agree: the cards brighten once. */
  done: number;
}

export const standTargets: StandTargets = { story: 0, front: 0, rename: 0, plug: 0, rollback: 0, done: 0 };

/** What the simulation reports back for the label beside the hero. */
export const standReport = { counted: 0, held: 0, total: 0, phase: "counting" as "counting" | "plug" | "resumed" | "done" };
