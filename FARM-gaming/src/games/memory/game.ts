import { blocks, solutionRules, starterRules } from "./blocks.ts"
import { defineGame } from "../contract.ts"
import { memory } from "./model.ts"

export default defineGame({
  id: "memory",
  title: "Gadget Match",
  blurb:
    "Match the gadgets!! Clear the board for a 150 point BONUS. Your teacher said video games rot your brain. PROVE THEM WRONG.",
  howToPlay: "Flip 2 cards. Find the pairs!",
  badge: "STAFF PICK",
  plays: 640_119,
  order: 40,
  parScore: 380,
  parBux: 180,
  model: memory,
  bot: {
    blocks,
    starter: starterRules,
    solution: solutionRules,
    tips: [
      "A goldfish bot flips cards in order. Remembering where you saw a symbol is how you get pairs.",
      "A wrong pair stays face up for 550 ms. Flip too soon and it doesn't count.",
      "A cleared board deals a new shuffled one, so the bot forgets everything it saw.",
    ],
  },
})
