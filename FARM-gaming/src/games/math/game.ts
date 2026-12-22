import { blocks, solutionRules, starterRules } from "./blocks.ts"
import { defineGame } from "../contract.ts"
import { math } from "./model.ts"

export default defineGame({
  id: "math",
  title: "Brain Cash Blitz",
  blurb:
    "Solve sums for CASH!!! Five wrong answers and you're OUT. Calculators NOT allowed (we can tell).",
  howToPlay: "Pick the right answer! Five wrong and you're out.",
  keysHint: "Keys 1-4 work too.",
  badge: "EDUCATIONAL",
  plays: 88_412,
  order: 20,
  parScore: 600,
  parBux: 180,
  model: math,
  bot: {
    blocks,
    starter: starterRules,
    solution: solutionRules,
    tips: [
      'The starter can only add. "working it out" answers plus, minus and times in one rule.',
      "Answering fast earns a speed bonus, and streaks earn more. Five wrong answers and you're out.",
      'There\'s a short pause between questions. "wait for the next question" times your answer to land the moment it appears.',
    ],
  },
})
