import { blocks, solutionRules, starterRules } from "./blocks.ts"
import { defineGame } from "../contract.ts"
import { popblock } from "./model.ts"

export default defineGame({
  id: "popblock",
  title: "Pop-Up Panic!",
  blurb:
    "Your PC is getting FLOODED with pop-ups!!! Close 'em FAST before they multiply... and watch out for the FAKE ones!!",
  howToPlay:
    "Tap the [x] on ads. Tap gold BONUS windows. Virus alerts are fake: tap CANCEL, not the [x]!",
  badge: "HOT!!",
  plays: 88_412,
  order: 40,
  parScore: 1000,
  parBux: 180,
  model: popblock,
  bot: {
    blocks,
    starter: starterRules,
    solution: solutionRules,
    tips: [
      "Ads want their [x] closed. Bonus windows and fake alerts want a click on the body. The wrong one spawns more ads.",
      "When a window's time runs out, an ad or fake pops into TWO more ads. Bonus windows just leave.",
      "Every good action builds your streak: x2 after 4, up to x4. Any mistake resets it.",
      "If all 9 slots fill up, the next pop-up eats a stick of RAM. Lose 3 and the PC crashes.",
      'Your action lands one lag later. "one I\'ll reach in time" skips windows that will be gone by then.',
    ],
  },
})
