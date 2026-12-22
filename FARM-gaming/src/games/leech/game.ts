import { blocks, solutionRules, starterRules } from "./blocks.ts"
import { defineGame } from "../contract.ts"
import { leech } from "./model.ts"

export default defineGame({
  id: "leech",
  title: "LeechLord: Burn Rush",
  blurb:
    "Your downloads are DONE and your CD-Rs are EMPTY!!! Pack every disc to exactly 700MB for a MEGA BURN BONUS. Do NOT burn the .exe files. Trust us.",
  howToPlay:
    "Tap a CD to burn the next file onto it. Fill a disc to exactly 700MB for a bonus. Tap the trash for .exe viruses!",
  keysHint: "Keys 1-3 drop on a disc, Shift+1-3 burns it, X trashes.",
  badge: "NEW!",
  plays: 88_412,
  order: 50,
  parScore: 900,
  parBux: 180,
  model: leech,
  bot: {
    blocks,
    starter: starterRules,
    solution: solutionRules,
    tips: [
      'Anything ending in ".exe" is a virus, even "song.mp3.exe". Burning one wipes the disc and costs 50. Trash it first.',
      "A disc that hits exactly 700MB burns itself for 150 points. Burning a partial disc by hand only pays 5 per 100MB.",
      'Use all three drives. "the one it fits best" keeps discs filling up evenly.',
      "If the download list overflows, the oldest file times out for -10. Discs still in the drive at the buzzer pay nothing.",
    ],
  },
})
