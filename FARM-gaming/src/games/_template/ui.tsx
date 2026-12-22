import { press, useGameKeys } from "../input.ts"
import { asNumber, asObject, MiniGrid } from "../kit.tsx"
import { defineGameUi } from "../ui-contract.ts"
import { BUTTONS, type TemplateAction, type TemplateState } from "./model.ts"
import styles from "./ui.module.css"

function View({ state, act }: { state: TemplateState; act: (a: TemplateAction) => void }) {
  useGameKeys((e) => {
    const m = /^Digit([1-4])$/.exec(e.code)
    if (!m) return false
    act({ press: Number(m[1]) - 1 })
    return true
  })
  return (
    <div className={styles.field}>
      {Array.from({ length: BUTTONS }, (_, i) => (
        <button
          key={i}
          type="button"
          className={styles.button}
          data-lit={state.lit === i || undefined}
          aria-label={`Button ${i + 1}`}
          {...press(() => act({ press: i }))}
        >
          {i + 1}
        </button>
      ))}
    </div>
  )
}

export default defineGameUi<TemplateState, TemplateAction>({
  View,
  status: (s) => `LIT ${s.lit + 1}`,
  skin: styles.skin,
  Thumb: () => <div className={styles.thumb}>TAP!</div>,
  Mini: ({ view }) => {
    const lit = asNumber(asObject(view)["lit"], -1)
    return (
      <MiniGrid
        columns={BUTTONS}
        cells={Array.from({ length: BUTTONS }, (_, i) => ({
          label: String(i + 1),
          tone: i === lit ? "on" : "empty",
        }))}
      />
    )
  },
})
