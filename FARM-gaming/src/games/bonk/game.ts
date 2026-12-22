import { blocks, solutionRules, starterRules } from "./blocks.ts"
import { defineGame } from "../contract.ts"
import { bonk } from "./model.ts"

export default defineGame({
  id: "bonk",
  title: "Bonk-a-Gopher",
  blurb: "Gophers are digging up the server room!!! Bonk 'em but DON'T bonk the office cat.",
  howToPlay: "Bonk the gophers! Golden ones are worth 50. Leave the cat alone.",
  keysHint: "Keys 1-9 work too.",
  badge: "HOT!!",
  plays: 1_204_331,
  order: 10,
  parScore: 420,
  parBux: 170,
  model: bonk,
  bot: {
    blocks,
    starter: starterRules,
    solution: solutionRules,
    tips: [
      'The cat costs 25 points AND breaks your combo. Pick "gopher" or "golden gopher", never just "critter".',
      "Golden gophers are worth 50 and leave fast. Give them their own rule, at the top.",
      'Every bonk lands one lag late. "one I\'ll reach in time" skips critters that will be gone by then.',
      "When nothing is up, wait a little instead of bonking an empty hole. Whiffs break your combo.",
    ],
  },
})
