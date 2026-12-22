import { useRef, useState, type KeyboardEvent, type PointerEvent } from "react"
import type { GameBlocks, Program, Tier } from "../games/blocks.ts"
import { addRule, moveRule, removeRule, setBlock, setParam } from "./program.ts"
import styles from "./RulesEditor.module.css"

type Blocks = GameBlocks<unknown, unknown>
type Part = "when" | "do"

const pack = (tier: Tier) => ` (Block Pack ${tier})`

/** A block's label with each {param} shown as "...", for picking the block itself. */
const summary = (label: string) => label.replace(/\{\w+\}/g, "...")

/**
 * A bot's rules as cards: WHEN a condition DO an action, checked top to bottom.
 * Native pickers for every choice (the phone's own wheel), locked choices name the
 * Block Pack that unlocks them, and cards reorder by dragging the handle or with
 * its arrow keys.
 */
export function RulesEditor(props: {
  blocks: Blocks
  program: Program
  onChange: (program: Program) => void
  /** The player's Block Pack level. */
  tier: number
  maxRules: number
  label: string
}) {
  const { blocks, program, onChange, tier, maxRules } = props
  const list = useRef<HTMLOListElement>(null)
  // The ref is the truth during a drag (pointer events outrun React renders); state only draws it.
  type Drag = { from: number; to: number; dy: number; y0: number }
  const dragging = useRef<Drag | null>(null)
  const [drag, setDragState] = useState<Drag | null>(null)
  const setDrag = (d: Drag | null) => {
    dragging.current = d
    setDragState(d)
  }

  // Where a card dropped at clientY lands: after every other card whose middle it passed.
  const indexAt = (clientY: number, from: number) => {
    const cards = [...(list.current?.children ?? [])] as HTMLElement[]
    return cards.filter((card, i) => {
      if (i === from) return false
      const r = card.getBoundingClientRect()
      return clientY > r.top + r.height / 2
    }).length
  }

  const handle = (i: number) => ({
    onPointerDown(e: PointerEvent<HTMLButtonElement>) {
      if (e.button !== 0) return
      try {
        e.currentTarget.setPointerCapture(e.pointerId)
      } catch {
        // Synthetic pointers (tests) can't be captured.
      }
      setDrag({ from: i, to: i, dy: 0, y0: e.clientY })
    },
    onPointerMove(e: PointerEvent<HTMLButtonElement>) {
      const d = dragging.current
      if (!d || d.from !== i) return
      setDrag({ ...d, dy: e.clientY - d.y0, to: indexAt(e.clientY, i) })
    },
    onPointerUp() {
      const d = dragging.current
      if (d && d.to !== d.from) onChange(moveRule(program, d.from, d.to))
      setDrag(null)
    },
    onLostPointerCapture() {
      setDrag(null)
    },
    onKeyDown(e: KeyboardEvent<HTMLButtonElement>) {
      const to = e.key === "ArrowUp" ? i - 1 : e.key === "ArrowDown" ? i + 1 : null
      if (to === null || to < 0 || to >= program.length) return
      e.preventDefault()
      onChange(moveRule(program, i, to))
    },
  })

  const blockPicker = (i: number, part: Part) => {
    const specs = part === "when" ? blocks.conditions : blocks.actions
    const use = program[i]?.[part]
    return (
      <select
        className={styles.block}
        data-part={part}
        aria-label={`Rule ${i + 1} ${part === "when" ? "WHEN" : "DO"}`}
        value={use?.block}
        onChange={(e) => onChange(setBlock(blocks, program, i, part, e.target.value, tier))}
      >
        {Object.entries(specs).map(([id, b]) => (
          <option key={id} value={id} disabled={b.tier > tier}>
            {summary(b.label)}
            {b.tier > tier ? pack(b.tier) : ""}
          </option>
        ))}
      </select>
    )
  }

  // The block's sentence, with a picker in place of each {param}.
  const sentence = (i: number, part: Part) => {
    const use = program[i]?.[part]
    const spec = use && (part === "when" ? blocks.conditions : blocks.actions)[use.block]
    if (!use || !spec?.params) return null
    return (
      <p className={styles.sentence}>
        {spec.label.split(/(\{\w+\})/).map((piece, k) => {
          const name = /^\{(\w+)\}$/.exec(piece)?.[1]
          const options = name ? spec.params?.[name] : undefined
          if (!name || !options) return piece ? <span key={k}>{piece}</span> : null
          return (
            <select
              key={k}
              className={styles.param}
              aria-label={`Rule ${i + 1} ${name}`}
              value={use.params[name]}
              onChange={(e) => onChange(setParam(program, i, part, name, e.target.value))}
            >
              {options.map((o) => (
                <option key={o.value} value={o.value} disabled={o.tier > tier}>
                  {o.label}
                  {o.tier > tier ? pack(o.tier) : ""}
                </option>
              ))}
            </select>
          )
        })}
      </p>
    )
  }

  return (
    <div className={styles.editor}>
      <ol ref={list} className={styles.rules} aria-label={props.label}>
        {program.map((_, i) => (
          <li
            key={i}
            className={styles.rule}
            data-dragging={drag?.from === i || undefined}
            style={drag?.from === i ? { translate: `0 ${drag.dy}px` } : undefined}
          >
            <div className={styles.head}>
              <button
                type="button"
                className={styles.handle}
                aria-label={`Move rule ${i + 1}. Use arrow keys to move.`}
                {...handle(i)}
              >
                <span aria-hidden="true">≡</span>
              </button>
              <span className={styles.number}>rule {i + 1}</span>
              <button
                type="button"
                className={styles.remove}
                aria-label={`Delete rule ${i + 1}`}
                onClick={() => onChange(removeRule(program, i))}
              >
                x
              </button>
            </div>
            <div className={styles.part} data-part="when">
              <span className={styles.keyword}>WHEN</span>
              {blockPicker(i, "when")}
              {sentence(i, "when")}
            </div>
            <div className={styles.part} data-part="do">
              <span className={styles.keyword}>DO</span>
              {blockPicker(i, "do")}
              {sentence(i, "do")}
            </div>
          </li>
        ))}
      </ol>
      <p className={styles.footer}>
        <button
          type="button"
          className={styles.add}
          disabled={program.length >= maxRules}
          onClick={() => onChange(addRule(program))}
        >
          + add rule
        </button>
        <span>
          rule slots {program.length}/{maxRules}
          {program.length >= maxRules ? ". buy more at b0tfarm.tk/shop" : ""}
        </span>
      </p>
    </div>
  )
}
