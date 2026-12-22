import { blocks, solutionRules, starterRules } from "./blocks.ts"
import { defineGame } from "../contract.ts"
import { spamsort } from "./model.ts"

export default defineGame({
  id: "spamsort",
  title: "Spam Sorter",
  blurb:
    "The mailroom is DROWNING in junk mail!!! Sort every email into INBOX or SPAM before it hits the floor. But watch out... is that REALLY your mom?",
  howToPlay:
    "Sort the email at the bottom of the belt! Tap INBOX or SPAM, or swipe it left or right. Check who it's really from.",
  keysHint: "Left and right arrows work too.",
  badge: "NEW!",
  plays: 241_865,
  order: 60,
  parScore: 300,
  parBux: 180,
  model: spamsort,
  bot: {
    blocks,
    starter: starterRules,
    solution: solutionRules,
    tips: [
      "The bot always sorts the email at the front of the belt. Right: +10 plus your streak. Wrong: -15. Falls off: -10.",
      "Subjects lie. Your mom writes in ALL CAPS and the scariest spam is polite. The address is what counts.",
      "Mail from a contact's exact address is always real. Put that rule first.",
      "Spammers love shady domains like .biz and .info, and borrow your contacts' NAMES on addresses that aren't theirs.",
    ],
  },
})
