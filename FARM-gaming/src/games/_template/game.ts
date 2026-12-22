import { defineGame } from "../contract.ts"
import { blocks, solution, starter } from "./blocks.ts"
import { template } from "./model.ts"

// TEMPLATE: the id must equal the folder name.
export default defineGame({
  id: "_template",
  title: "Template Tapper",
  blurb: "TAP the LIT button!!! Every tap pays CASH!!!",
  howToPlay: "Tap the button that lights up.",
  keysHint: "Keys 1-4 work too.",
  badge: "NEW!",
  plays: 1234,
  order: 100,
  parScore: 400,
  parBux: 170,
  model: template,
  bot: {
    blocks,
    starter,
    solution,
    tips: ['"a button is lit" picks the lit one; press it.', "Wrong presses cost 5 points."],
  },
})
