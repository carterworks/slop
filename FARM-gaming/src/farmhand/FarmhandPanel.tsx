import "@fontsource/vt323/400.css"
import { Tabs, TabsList, TabsPanel, TabsTab } from "@ui-sdk/react/tabs"
import { motion, useReducedMotion } from "motion/react"
import { useRef, useState } from "react"
import { useBotSlots, useDispatch, useWorld } from "../app/context.tsx"
import type { SlotLive } from "../bot/farm.ts"
import { testRun, type TestRun } from "../bot/testRun.ts"
import { CloseIcon, TractorIcon } from "../browser/icons.tsx"
import { cashoutValue, ECONOMY } from "../economy.ts"
import { botSpec, canBotPlay, UPGRADES } from "../farm/catalog.ts"
import { nextGoal } from "../farm/goal.ts"
import { changedAnyProgram, programFor } from "../farm/programs.ts"
import { checkProgram, type Condition, type Program } from "../games/blocks.ts"
import { GAME_IDS, gameById, payoutFor, type GameId } from "../games/registry.ts"
import { uiFor } from "../games/ui.ts"
import { bux, cents, formatBux, formatCents, formatNumber } from "../lib/money.ts"
import type { Farm } from "../world/types.ts"
import { RulesEditor } from "./RulesEditor.tsx"
import styles from "./Farmhand.module.css"

type Tab = "bots" | "rules" | "blocks"

/** A fresh game for each test run, so one lucky seed doesn't flatter a program. */
const randomSeed = () => Math.floor(Math.random() * 2 ** 32)
type BlockSpec = Pick<Condition<unknown, unknown>, "label" | "tier" | "params">

export default function FarmhandPanel({ onClose, phone }: { onClose: () => void; phone: boolean }) {
  const farm = useWorld((w) => w.profile?.farm ?? null)
  const reduce = useReducedMotion()
  const [tab, setTab] = useState<Tab>("bots")
  const [scriptGame, setScriptGame] = useState<GameId>(GAME_IDS[0] ?? ("bonk" as GameId))
  if (!farm) return null
  const editScript = (game: GameId) => {
    setScriptGame(game)
    setTab("rules")
  }
  return (
    <motion.aside
      className={styles.panel}
      data-phone={phone || undefined}
      aria-label="FARMhand"
      // Slides in from the edge it lives on: the right on desktop, the bottom sheet on phones.
      initial={reduce ? { opacity: 0 } : { opacity: 0, [phone ? "y" : "x"]: 24 }}
      animate={{ opacity: 1, x: 0, y: 0 }}
      transition={{ duration: 0.22, ease: [0.19, 1, 0.22, 1] }}
    >
      <header className={styles.head}>
        <TractorIcon />
        <h2 className={styles.title}>FARMhand v0.9b</h2>
        <span className={styles.key}>{farm.licenseKey}</span>
        <button
          type="button"
          className={styles.close}
          onClick={onClose}
          aria-label="Close FARMhand"
        >
          <CloseIcon />
        </button>
      </header>
      <Tabs
        value={tab}
        onValueChange={(v) => {
          if (v) setTab(v)
        }}
        className={styles.tabs}
      >
        <TabsList className={styles.tabList} aria-label="FARMhand sections">
          <TabsTab value="bots" className={styles.tab}>
            Bots
          </TabsTab>
          <TabsTab value="rules" className={styles.tab}>
            Rules
          </TabsTab>
          <TabsTab value="blocks" className={styles.tab}>
            Blocks
          </TabsTab>
        </TabsList>
        <TabsPanel value="bots" className={styles.tabPanel}>
          <BotsTab farm={farm} onEdit={editScript} />
        </TabsPanel>
        {/* Kept mounted: unsaved drafts live in it. */}
        <TabsPanel value="rules" className={styles.tabPanel} keepMounted>
          <RulesTab farm={farm} game={scriptGame} onGame={setScriptGame} />
        </TabsPanel>
        <TabsPanel value="blocks" className={styles.tabPanel}>
          <BlocksTab farm={farm} game={scriptGame} onGame={setScriptGame} />
        </TabsPanel>
      </Tabs>
    </motion.aside>
  )
}

function GamePicker(props: { value: GameId; onChange: (g: GameId) => void; label: string }) {
  return (
    <label className={styles.picker}>
      <span>{props.label}</span>
      <select
        className={styles.select}
        value={props.value}
        onChange={(e) => props.onChange(e.target.value as GameId)}
      >
        {GAME_IDS.map((id) => (
          <option key={id} value={id}>
            {gameById(id).title}
          </option>
        ))}
      </select>
    </label>
  )
}

/** The first-run path, ticked off from real progress so it disappears once learned. */
function Quickstart({ farm, onEdit }: { farm: Farm; onEdit: (g: GameId) => void }) {
  const botGames = useWorld((w) => w.profile?.bux?.botGamesPlayed ?? 0)
  const started = botGames > 0 || farm.slots.some((s) => s.enabled)
  const edited = changedAnyProgram(farm)
  if (edited && botGames >= 3) return null
  const first = farm.slots[0]?.game ?? GAME_IDS[0]
  const steps = [
    { done: started, text: "press START on BOT #1. it plays with the starter rules" },
    {
      done: edited,
      text: "open its rules and make one smarter (tap a block to change it)",
    },
    { done: edited, text: "press TEST RUN to see the new score, then SAVE" },
    { done: botGames >= 3, text: "watch the bux roll in. Block Packs unlock smarter blocks" },
  ]
  return (
    <section className={styles.quickstart}>
      <h3 className={styles.quickTitle}>quickstart</h3>
      <ol className={styles.quickList}>
        {steps.map((s) => (
          <li key={s.text} data-done={s.done || undefined}>
            {s.text}
          </li>
        ))}
      </ol>
      {started && !edited && first ? (
        <button type="button" className={styles.startButton} onClick={() => onEdit(first)}>
          OPEN ITS RULES
        </button>
      ) : null}
    </section>
  )
}

function BotsTab({ farm, onEdit }: { farm: Farm; onEdit: (g: GameId) => void }) {
  const live = useBotSlots()
  const spec = botSpec(farm.upgrades)
  const captcha = useWorld((w) => w.profile?.bux?.captcha.status === "required")
  const member = useWorld((w) => w.profile?.bux !== null && w.profile?.bux !== undefined)

  return (
    <div className={styles.stack}>
      <Quickstart farm={farm} onEdit={onEdit} />
      <dl className={styles.specs}>
        <dt>reflex lag</dt>
        <dd>{spec.actLagMs} ms</dd>
        <dt>clock</dt>
        <dd>{spec.speed}x</dd>
        <dt>slots</dt>
        <dd>{spec.slotCount}</dd>
        <dt>payout</dt>
        <dd>{Math.round(ECONOMY.botPayoutFactor * 100)}% (bot tax)</dd>
      </dl>
      <NextGoal farm={farm} live={live} />
      {!member ? (
        <p className={styles.warn}>
          ur not a BuxBonanza member. bots cant earn without an account.{" "}
          <TabLink href="http://buxbonanza.biz/">join</TabLink>
        </p>
      ) : null}
      {captcha ? (
        <p className={styles.warn} role="alert">
          CAPTCHA! buxbonanza paused all payouts.{" "}
          <TabLink href="http://buxbonanza.biz/verify">solve it</TabLink>
        </p>
      ) : null}
      {farm.slots.map((slot, index) =>
        index < spec.slotCount ? (
          <SlotCard
            key={index}
            index={index}
            farm={farm}
            live={live[index]}
            onEdit={() => onEdit(slot.game)}
          />
        ) : null,
      )}
      <p className={styles.dim}>
        {spec.slotCount < 5 ? (
          <>
            want more bots? <TabLink href="http://b0tfarm.tk/shop">b0tfarm.tk/shop</TabLink>
          </>
        ) : (
          "max slots. ur basically a server farm now"
        )}
      </p>
    </div>
  )
}

function SlotCard(props: {
  index: number
  farm: Farm
  live: SlotLive | undefined
  onEdit: () => void
}) {
  const dispatch = useDispatch()
  const slot = props.farm.slots[props.index]
  if (!slot) return null
  const status = props.live?.status ?? { phase: "idle" as const }
  const logs = props.live?.logs ?? []
  const playable = canBotPlay(slot.game, props.farm.upgrades)
  const set = (game: GameId, enabled: boolean) =>
    dispatch({ type: "setSlot", index: props.index, game, enabled })
  const running = slot.enabled && playable
  const { model } = gameById(slot.game)
  const Mini = uiFor(slot.game).Mini

  return (
    <section className={styles.slot} data-phase={running ? status.phase : "idle"}>
      <div className={styles.slotHead}>
        <h3 className={styles.slotName}>BOT #{props.index + 1}</h3>
        <span className={styles.phase}>
          {!running
            ? "stopped"
            : status.phase === "running"
              ? "farming"
              : status.phase === "captcha"
                ? "waiting 4 captcha"
                : status.phase === "error"
                  ? "CRASHED"
                  : "starting"}
        </span>
      </div>
      <div className={styles.slotControls}>
        <GamePicker label="game" value={slot.game} onChange={(g) => set(g, slot.enabled)} />
        <button
          type="button"
          className={running ? styles.stopButton : styles.startButton}
          disabled={!playable}
          onClick={() => set(slot.game, !slot.enabled)}
        >
          {running ? "STOP" : "START"}
        </button>
        <button type="button" className={styles.smallButton} onClick={props.onEdit}>
          edit script
        </button>
      </div>
      {running && status.phase === "running" ? (
        <>
          <div className={styles.meter} aria-hidden>
            <span
              style={{
                width: `${status.frame ? 100 - (status.frame.timeLeft / model.durationMs) * 100 : 0}%`,
              }}
            />
          </div>
          {status.frame ? <Mini view={status.frame.view} /> : null}
          <p className={styles.slotStats}>
            score {formatNumber(status.frame?.score ?? 0)} | games {status.games} | earned{" "}
            {formatBux(status.earned)}
            {status.lastScore !== null ? ` | last ${formatNumber(status.lastScore)}` : ""}
            {status.buxPerMinute !== null ? ` | ${formatNumber(status.buxPerMinute)} Bux/min` : ""}
          </p>
        </>
      ) : null}
      {status.phase === "error" ? (
        <p className={styles.error}>
          {status.kind}
          {status.line !== undefined ? ` (line ${status.line})` : ""}: {status.message}
        </p>
      ) : null}
      {logs.length > 0 ? <pre className={styles.log}>{logs.slice(-6).join("\n")}</pre> : null}
    </section>
  )
}

function RulesTab({
  farm,
  game,
  onGame,
}: {
  farm: Farm
  game: GameId
  onGame: (g: GameId) => void
}) {
  const dispatch = useDispatch()
  const def = gameById(game)
  const saved = programFor(farm, game)
  const [drafts, setDrafts] = useState<Partial<Record<GameId, Program>>>({})
  // Tagged so a run that finishes after the player switched games or started another is dropped.
  const [runState, setRun] = useState<{
    id: number
    game: GameId
    result: TestRun | "running"
    /** This game's last finished test score, so the player sees what a change was worth. */
    previous?: number
  } | null>(null)
  const runId = useRef(0)
  const lastScores = useRef<Partial<Record<GameId, number>>>({})
  const program = drafts[game] ?? saved
  const dirty = JSON.stringify(program) !== JSON.stringify(saved)
  const run = runState?.game === game ? runState.result : null
  const spec = botSpec(farm.upgrades)
  const problems = checkProgram(def.bot.blocks, program, {
    tier: spec.blockTier,
    maxRules: spec.maxRules,
  })

  const edit = (p: Program) => setDrafts((d) => ({ ...d, [game]: p }))
  const save = () => {
    dispatch({ type: "saveProgram", game, program })
    setDrafts((d) => ({ ...d, [game]: undefined }))
  }
  const test = async () => {
    const id = ++runId.current
    setRun({ id, game, result: "running" })
    const result = await testRun({
      game,
      program,
      spec: { actLagMs: spec.actLagMs, speed: spec.speed },
      seed: randomSeed(),
    })
    const previous = lastScores.current[game]
    if (result.result.kind === "finished") lastScores.current[game] = result.result.score
    setRun((r) =>
      r?.id === id ? { ...r, result, ...(previous === undefined ? {} : { previous }) } : r,
    )
  }

  return (
    <div className={styles.stack}>
      <GamePicker
        label="rules for"
        value={game}
        onChange={(g) => {
          onGame(g)
          setRun(null)
        }}
      />
      <p className={styles.dim}>
        every moment ur bot checks these from the top and does the first one that fits. drag the
        handles to change the order. order is strategy
      </p>
      <RulesEditor
        blocks={def.bot.blocks}
        program={program}
        onChange={edit}
        tier={spec.blockTier}
        maxRules={spec.maxRules}
        label={`${def.title} rules`}
      />
      {problems.length > 0 ? (
        <ul className={styles.problems}>
          {problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      ) : null}
      <div className={styles.row}>
        <button
          type="button"
          className={styles.startButton}
          onClick={save}
          disabled={!dirty || problems.length > 0}
        >
          {dirty ? "SAVE" : "SAVED"}
        </button>
        <button
          type="button"
          className={styles.smallButton}
          onClick={test}
          disabled={run === "running" || problems.length > 0}
        >
          {run === "running" ? "testing..." : "test run"}
        </button>
        <button type="button" className={styles.smallButton} onClick={() => edit(def.bot.starter)}>
          reset to starter
        </button>
      </div>
      {dirty ? (
        <p className={styles.warn}>
          unsaved changes! running bots still use the OLD rules. hit SAVE to deploy
        </p>
      ) : null}
      {run && run !== "running" ? (
        // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- holds paragraphs and a log, and <output> only takes phrasing content
        <div className={styles.testResult} role="status">
          {run.result.kind === "finished" ? (
            <p>
              test game finished: <b>{formatNumber(run.result.score)} pts</b>
              {runState?.previous !== undefined ? (
                <ScoreChange score={run.result.score} previous={runState.previous} />
              ) : null}{" "}
              would pay about{" "}
              <b>{formatBux(bux(payoutFor(game, run.result.score) * ECONOMY.botPayoutFactor))}</b> (
              {run.result.actions} actions). par is {formatNumber(def.parScore)}
            </p>
          ) : (
            <p className={styles.error}>
              {run.result.error.kind}: {run.result.error.message}
            </p>
          )}
          {run.logs.length > 0 ? (
            <pre className={styles.log}>{run.logs.slice(0, 40).join("\n")}</pre>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}

/** Every block for one game, what it needs, and the game's tips. */
function BlocksTab({
  farm,
  game,
  onGame,
}: {
  farm: Farm
  game: GameId
  onGame: (g: GameId) => void
}) {
  const def = gameById(game)
  const tier = botSpec(farm.upgrades).blockTier
  const list = (title: string, blocks: Readonly<Record<string, BlockSpec>>) => (
    <section>
      <h3 className={styles.quickTitle}>{title}</h3>
      <ul className={styles.blockList}>
        {Object.entries(blocks).map(([id, b]) => (
          <li key={id} data-locked={b.tier > tier || undefined}>
            <b>{b.label}</b>
            {b.tier > 0 ? <span className={styles.dim}> Block Pack {b.tier}</span> : null}
            {Object.entries(b.params ?? {}).map(([name, options]) => (
              <span key={name} className={styles.blockOptions}>
                {name}:{" "}
                {options
                  .map((o) => (o.tier > 0 ? `${o.label} (pack ${o.tier})` : o.label))
                  .join(", ")}
              </span>
            ))}
          </li>
        ))}
      </ul>
    </section>
  )
  return (
    <div className={styles.stack}>
      <p>
        ur bot is a list of rules: WHEN something is true, DO something. b0tfarm sells Block Packs
        that unlock smarter blocks in every game, and Rule Slots so a bot can have more rules. ur
        Block Pack: {tier === 0 ? "none yet" : tier}
      </p>
      <GamePicker label="game" value={game} onChange={onGame} />
      {list("WHEN blocks", def.bot.blocks.conditions)}
      {list("DO blocks", def.bot.blocks.actions)}
      <h3 className={styles.quickTitle}>tips</h3>
      <ul className={styles.tips}>
        {def.bot.tips.map((t) => (
          <li key={t}>{t}</li>
        ))}
      </ul>
    </div>
  )
}

function ScoreChange({ score, previous }: { score: number; previous: number }) {
  const diff = score - previous
  return (
    <span className={diff > 0 ? styles.better : diff < 0 ? styles.worse : undefined}>
      {" "}
      ({diff > 0 ? "+" : ""}
      {formatNumber(diff)} vs ur last test)
    </span>
  )
}

/** What to save up for next, and how long the bots need at their current rate. */
function NextGoal({ farm, live }: { farm: Farm; live: readonly SlotLive[] }) {
  const bank = useWorld((w) => w.profile?.bank.balance ?? cents(0))
  const buxBalance = useWorld((w) => w.profile?.bux?.balance ?? bux(0))
  const rates = live.flatMap((l) =>
    l.status.phase === "running" && l.status.buxPerMinute !== null ? [l.status.buxPerMinute] : [],
  )
  const perMinute = rates.length > 0 ? rates.reduce((a, b) => a + b, 0) : null
  const invited = useWorld((w) => w.profile?.story.flags.vipInvited !== undefined)
  const goal = nextGoal(farm.upgrades, cents(bank + cashoutValue(buxBalance)), perMinute, {
    invited,
  })
  if (!goal) return null
  const u = UPGRADES[goal.id]
  const name = u.prices.length > 1 ? `${u.name} lvl ${goal.level}` : u.name
  const where = goal.id === "hunter2" ? "http://b0tfarm.tk/vip" : "http://b0tfarm.tk/shop"
  return (
    <p className={styles.dim}>
      {goal.kind === "affordable" ? (
        <>
          u can afford {name} ({formatCents(goal.price)}) right now:{" "}
          <TabLink href={where}>{where.slice(7)}</TabLink>
        </>
      ) : goal.minutes === null ? (
        <>
          next up: {name} ({formatCents(goal.price)}). start a bot to see how long it takes
        </>
      ) : (
        <>
          next up: {name} ({formatCents(goal.price)}). ur bots earn it in about {goal.minutes} min
        </>
      )}
    </p>
  )
}

/** The panel is outside every tab's router, so its links open a new tab themselves. */
function TabLink(props: { href: string; children: string }) {
  const dispatch = useDispatch()
  return (
    <a
      className={styles.linkButton}
      href={props.href}
      onClick={(e) => {
        e.preventDefault()
        dispatch({ type: "browser", command: { type: "openTab", url: props.href } })
      }}
    >
      {props.children}
    </a>
  )
}
