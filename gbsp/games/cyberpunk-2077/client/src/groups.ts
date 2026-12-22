export type List = "jobs" | "gigs" | "other";

const groups = new Map<string, [label: string, list: List]>([
  ["main-job", ["Main job", "jobs"]],
  ["side-job", ["Side job", "jobs"]],
  ["gig", ["Gig", "gigs"]],
  ["contract", ["Contract", "gigs"]],
  ["cyberpsycho", ["Cyberpsycho", "gigs"]],
  ["vehicle", ["Vehicle", "other"]],
]);

const group = (kind?: string) => groups.get(kind ?? "");

export const groupLabel = (kind?: string) => group(kind)?.[0] ?? "Other";
export const listOf = (kind?: string): List => group(kind)?.[1] ?? "other";
