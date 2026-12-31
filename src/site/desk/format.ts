import { formatFils } from "@/engine/values/money.ts";
import type { RunView } from "./api.ts";

export const n = (value: number) => value.toLocaleString("en-US");
export const aed = (fils: number) => `AED ${formatFils(fils)}`;
export const plural = (count: number, one: string, many = `${one}s`) => `${n(count)} ${count === 1 ? one : many}`;
export const lenderName = (slug: string) => `Lender ${slug[0]!.toUpperCase()}${slug.slice(1)}`;

export const STATUS_LABEL: Record<RunView["status"], string> = {
  waiting_for_person: "Waiting for a person",
  stopped: "Stopped before loading",
  ready: "Ready to load",
  staging: "Reading rows in",
  loading: "Counting rows",
  reconciling: "Checking the totals",
  closed: "Adds up",
  does_not_add_up: "Does not add up",
  rejected: "Rejected",
};

export const ACTIVE = new Set<RunView["status"]>(["ready", "staging", "loading", "reconciling"]);
export const FINISHED = new Set<RunView["status"]>(["closed", "does_not_add_up"]);

export function counted(run: RunView): number {
  const c = run.counts;
  return c.added + c.updated + c.unchanged + c.held + c.duplicate;
}

export function time(iso: string): string {
  return new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
}

const HTTP_TEXT: Record<number, string> = { 200: "OK", 429: "Too Many Requests", 500: "Internal Server Error" };
export const httpText = (status: number) => `${status} ${HTTP_TEXT[status] ?? ""}`.trim();
