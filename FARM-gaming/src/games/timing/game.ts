import { blocks, solutionRules, starterRules } from "./blocks.ts"
import { defineGame } from "../contract.ts"
import { timing } from "./model.ts"

export default defineGame({
  id: "timing",
  title: "Stop-O-Matic 3000",
  blurb: "Stop the needle in the GREEN. Sounds easy. It is NOT easy. 3 lives!!!",
  howToPlay: "Hit STOP when the needle is in the green!",
  keysHint: "Or press SPACE.",
  badge: "NEW!",
  plays: 312_007,
  order: 30,
  parScore: 520,
  parBux: 190,
  model: timing,
  bot: {
    blocks,
    starter: starterRules,
    solution: solutionRules,
    tips: [
      "Your STOP lands one lag after you press it, and the needle keeps moving. Don't react, PREDICT.",
      '"my STOP would land" looks ahead by your lag, bounces included. That\'s the whole trick.',
      "The dead center of the zone scores most. Close enough still pays.",
    ],
  },
})
