import type { Quest as Entry, QuestsDescription } from "@gbsp/frame/quests";
import { groupLabel, listOf } from "./groups";
import type { Quest, QuestLog } from "./types";

type Outcome = "active" | "done" | "failed";

export const currentObjective = (quest: Quest) => quest.objectives?.find((o) => o.tracked) ?? quest.objectives?.[0];

function entry(quest: Quest, outcome: Outcome): Entry {
  const label = groupLabel(quest.kind);
  return {
    id: quest.path ?? quest.title,
    name: quest.title,
    state: outcome,
    tracked: quest.tracked,
    main: quest.kind === "main-job",
    line: outcome === "active" ? currentObjective(quest)?.text : undefined,
    tag: label,
    detail: {
      about: [label, { active: "", done: "Completed", failed: "Failed" }[outcome]].filter(Boolean).join(" · "),
      objectives: quest.objectives?.map((o) => ({ text: o.text, current: o.tracked, tags: [...(o.counter ? [`Total ${o.counter}`] : []), ...(o.optional ? ["Optional"] : [])] })),
      text: quest.description ? [quest.description] : [],
    },
  };
}

// Active quests split as the game's journal splits them, and the finished ones.
export function journal({ active, succeeded, failed }: QuestLog): QuestsDescription {
  const tracked = active.find((q) => q.tracked);
  const ordered = tracked ? [tracked, ...active.filter((q) => q !== tracked)] : active;
  const of = (k?: string) => ordered.filter((q) => k === undefined || listOf(q.kind) === k).map((q) => entry(q, "active"));
  return {
    lists: [
      { name: "Active", groups: [{ quests: of() }], empty: "No active quests in this save." },
      { name: "Jobs", groups: [{ quests: of("jobs") }], empty: "No jobs in this save." },
      { name: "Gigs", groups: [{ quests: of("gigs") }], empty: "No gigs in this save." },
      {
        name: "Finished",
        groups: [
          { name: "Completed", quests: succeeded.map((q) => entry(q, "done")) },
          { name: "Failed", quests: failed.map((q) => entry(q, "failed")) },
        ],
        empty: "No finished quests in this save.",
      },
    ],
  };
}
