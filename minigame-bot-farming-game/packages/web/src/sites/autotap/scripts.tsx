import { createEffect, createMemo, createSignal, For, onSettled, Show, untrack } from "solid-js"
import type { JSX } from "@solidjs/web"
import { Drawer, DrawerBackdrop, DrawerClose, DrawerContent, DrawerTitle } from "@ui-sdk/solid/drawer"
import type { ProgramDiagnostic, ProgramView } from "@farm/sim"
import { Icon } from "../../components/icons.tsx"
import { highlight } from "../../editor/highlight.ts"
import { formatNumber, pluralize } from "../../format.ts"
import { currentGame, dispatch, view } from "../../state/game.ts"

interface Draft {
  id: string | null
  name: string
  source: string
}

function starter(): Draft {
  const template = currentGame()?.catalog.games[0]?.starterProgram ?? ""
  return { id: null, name: "Untitled script", source: template }
}

function fromProgram(program: ProgramView): Draft {
  return { id: program.id, name: program.name, source: program.source }
}

function lineOffset(source: string, line: number): number {
  let offset = 0
  for (let index = 1; index < line; index++) {
    const next = source.indexOf("\n", offset)
    if (next === -1) return source.length
    offset = next + 1
  }
  return offset
}

interface ScriptsProps {
  readonly programId: string | null
  readonly go: (path: string) => void
  readonly openShop: (path?: string) => void
}

function ProgramList(props: {
  programs: readonly ProgramView[]
  draftId: string | null
  onSelect: (program: ProgramView) => void
  onNew: () => void
}) {
  return (
    <>
      <ul class="at-program-list">
        <Show when={props.programs.length === 0}>
          <li class="at-muted at-empty">No scripts yet. Start from a template.</li>
        </Show>
        <For each={props.programs} keyed={(program) => program.id}>
          {(program) => (
            <li>
              <button
                class={["at-program-item", { active: program().id === props.draftId }]}
                onClick={() => props.onSelect(program())}
                data-testid={`autotap-program-${program().id}`}
              >
                <span class="at-program-name">{program().name}</span>
                <span class="at-program-meta">
                  {formatNumber(program().source.length)} chars ·{" "}
                  {pluralize(
                    view()?.devices.filter((device) => device.programId === program().id).length ?? 0,
                    "instance",
                  )}
                </span>
                <Show when={program().diagnostics.length > 0}>
                  <span class="at-program-error">{program().diagnostics.length} issue(s)</span>
                </Show>
              </button>
            </li>
          )}
        </For>
      </ul>
      <button class="at-btn at-btn-ghost at-program-new" onClick={props.onNew} data-testid="autotap-new-program">
        <Icon name="plus" size={15} /> New script
      </button>
    </>
  )
}

export function Scripts(props: ScriptsProps) {
  const [draft, setDraft] = createSignal<Draft>(
    untrack(() => {
      const programs = view()?.programs ?? []
      const wanted = props.programId
      const initial = (wanted ? programs.find((program) => program.id === wanted) : undefined) ?? programs[0]
      return initial ? fromProgram(initial) : starter()
    }),
  )
  const [diagnostics, setDiagnostics] = createSignal<readonly ProgramDiagnostic[]>([])
  const [listOpen, setListOpen] = createSignal(false)
  const [deployOpen, setDeployOpen] = createSignal(false)
  const [targets, setTargets] = createSignal<ReadonlySet<string>>(new Set<string>())
  const [deleteArmed, setDeleteArmed] = createSignal(false)
  const [activeLine, setActiveLine] = createSignal(1)
  const [sdkOpen, setSdkOpen] = createSignal(
    untrack(() => typeof matchMedia === "function" && matchMedia("(min-width: 1320px)").matches),
  )
  const [saved, setSaved] = createSignal(false)

  let textarea: HTMLTextAreaElement | undefined
  let lines: HTMLDivElement | undefined
  let pre: HTMLPreElement | undefined

  const limit = () => view()?.codeLimit ?? 600
  const overLimit = () => draft().source.length > limit()
  const deployable = () => diagnostics().length === 0 && !overLimit() && draft().source.trim().length > 0
  const errorLines = createMemo(() => new Set(diagnostics().map((diagnostic) => diagnostic.line)))
  const lineCount = createMemo(() => Math.max(1, draft().source.split("\n").length))
  const instances = createMemo(() => view()?.devices.filter((device) => device.id !== "personal") ?? [])
  const assigned = () => view()?.devices.filter((device) => device.programId === draft().id).length ?? 0
  const ownedFunctions = createMemo(() => {
    const data = view()
    const catalog = currentGame()?.catalog
    if (!data || !catalog) return []
    return catalog.upgrades.filter(
      (upgrade) => upgrade.category === "function" && data.ownedUpgrades.includes(upgrade.id),
    )
  })
  const ownedFeatures = createMemo(() => {
    const data = view()
    const catalog = currentGame()?.catalog
    if (!data || !catalog) return []
    return catalog.upgrades.filter(
      (upgrade) => upgrade.category === "script" && data.ownedUpgrades.includes(upgrade.id),
    )
  })

  createEffect(
    () => draft().source,
    (source) => {
      if (source.trim().length === 0) {
        setDiagnostics([{ message: "Script is empty", line: 1, column: 1 }])
        return
      }
      let alive = true
      const timer = setTimeout(() => {
        void (currentGame()?.checkProgram(source) ?? Promise.resolve([])).then((result) => {
          if (alive) setDiagnostics(result)
        })
      }, 350)
      return () => {
        alive = false
        clearTimeout(timer)
      }
    },
  )

  createEffect(
    () => props.programId,
    (id) => {
      if (!id) return
      if (untrack(draft).id === id) return
      const program = view()?.programs.find((candidate) => candidate.id === id)
      if (program) setDraft(fromProgram(program))
    },
  )

  onSettled(() => {
    const sync = () => {
      if (lines && textarea) lines.scrollTop = textarea.scrollTop
      if (pre && textarea) {
        pre.scrollTop = textarea.scrollTop
        pre.scrollLeft = textarea.scrollLeft
      }
    }
    textarea?.addEventListener("scroll", sync)
    return () => textarea?.removeEventListener("scroll", sync)
  })

  const select = (program: ProgramView) => {
    setDraft(fromProgram(program))
    setDeleteArmed(false)
    setListOpen(false)
    setSaved(false)
    props.go(`scripts/${program.id}`)
  }

  const newProgram = () => {
    setDraft(starter())
    setDeleteArmed(false)
    setListOpen(false)
    setSaved(false)
    props.go("scripts")
  }

  const save = () => {
    const name = draft().name.trim() || "Untitled script"
    const result = dispatch({
      type: "saveProgram",
      ...(draft().id ? { programId: draft().id! } : {}),
      name,
      source: draft().source,
    })
    if (!result.ok) return
    const id = result.id ?? draft().id
    setDraft({ ...draft(), id, name })
    if (id) props.go(`scripts/${id}`)
    setSaved(true)
  }

  const deploy = () => {
    const id = draft().id
    if (!id || targets().size === 0) return
    for (const deviceId of targets()) dispatch({ type: "assignProgram", deviceId, programId: id })
    setTargets(new Set<string>())
    setDeployOpen(false)
  }

  const syncScroll = () => {
    if (lines && textarea) lines.scrollTop = textarea.scrollTop
    if (pre && textarea) {
      pre.scrollTop = textarea.scrollTop
      pre.scrollLeft = textarea.scrollLeft
    }
  }

  const trackCaret = () => {
    if (!textarea) return
    setActiveLine(draft().source.slice(0, textarea.selectionStart).split("\n").length)
  }

  return (
    <div class="at-page at-scripts" data-testid="autotap-scripts">
      <header class="at-page-head">
        <div>
          <p class="at-eyebrow">Automation</p>
          <h1>Scripts</h1>
          <p class="at-sub">JavaScript that plays games and sits through ads, forever.</p>
        </div>
        <div class="at-head-actions">
          <button
            class="at-btn at-btn-ghost at-list-toggle"
            onClick={() => setListOpen(true)}
            data-testid="open-program-list"
          >
            <Icon name="code" size={15} /> Scripts
          </button>
          <button class="at-btn" onClick={newProgram} data-testid="new-program">
            <Icon name="plus" size={15} /> New script
          </button>
        </div>
      </header>

      <div class="at-scripts-grid">
        <aside class="at-card at-program-card">
          <div class="at-card-head">
            <h2>Saved</h2>
            <span class="at-muted">{view()?.programs.length ?? 0}</span>
          </div>
          <ProgramList programs={view()?.programs ?? []} draftId={draft().id} onSelect={select} onNew={newProgram} />
        </aside>

        <section class="at-card at-editor-card">
          <div class="at-editor-top">
            <input
              class="at-editor-name"
              value={draft().name}
              maxlength={60}
              onInput={(event) => {
                setDraft({ ...draft(), name: event.currentTarget.value })
                setSaved(false)
              }}
              aria-label="Script name"
              data-testid="program-name"
            />
            <div class="at-editor-actions">
              <Show when={saved()}>
                <span class="at-badge at-badge-good">Saved ✓</span>
              </Show>
              <button class="at-btn" onClick={save} disabled={overLimit()} data-testid="save-program">
                <Icon name="check" size={15} /> Save
              </button>
              <button
                class="at-btn at-btn-primary"
                onClick={() => setDeployOpen((open) => !open)}
                disabled={!deployable()}
                data-testid="deploy-button"
              >
                <Icon name="bot" size={15} /> Deploy to…
              </button>
            </div>
          </div>

          <div class="at-editor-toolbar">
            <label class="at-template">
              <span class="at-muted">Template</span>
              <select
                value=""
                onChange={(event) => {
                  const game = currentGame()?.catalog.games.find(
                    (candidate) => candidate.id === event.currentTarget.value,
                  )
                  if (game) setDraft({ id: draft().id, name: draft().name, source: game.starterProgram })
                }}
              >
                <option value="">Load starter…</option>
                <For each={currentGame()?.catalog.games ?? []}>
                  {(game) => <option value={game.id}>{game.name}</option>}
                </For>
              </select>
            </label>
            <span class={["at-char-count", { over: overLimit() }]} data-testid="char-count">
              {formatNumber(draft().source.length)} / {formatNumber(limit())}
            </span>
            <Show when={assigned() > 0}>
              <span class="at-badge at-badge-good">{assigned()} running</span>
            </Show>
            <Show when={draft().id}>
              {(id) => (
                <button
                  class="at-btn at-btn-tiny at-btn-danger-ghost"
                  onClick={() => {
                    if (!deleteArmed()) {
                      setDeleteArmed(true)
                      return
                    }
                    dispatch({ type: "deleteProgram", programId: id() })
                    newProgram()
                  }}
                >
                  <Icon name="trash" size={13} /> {deleteArmed() ? "Confirm delete" : "Delete"}
                </button>
              )}
            </Show>
            <button
              class={["at-btn at-btn-tiny at-sdk-toggle", { active: sdkOpen() }]}
              onClick={() => setSdkOpen((open) => !open)}
              aria-expanded={sdkOpen() ? "true" : "false"}
              aria-controls="sdk-panel"
              data-testid="toggle-sdk"
            >
              <Icon name="code" size={13} /> SDK
            </button>
          </div>

          <div class="at-editor-shell">
            <div class="at-line-numbers" ref={(element) => (lines = element)} aria-hidden="true">
              <For each={Array.from({ length: lineCount() }, (_, index) => index + 1)}>
                {(line) => <div class={errorLines().has(line) ? "error" : ""}>{line}</div>}
              </For>
            </div>
            <div class="at-editor-stack">
              <pre
                class="at-editor-highlight"
                ref={(element) => (pre = element)}
                aria-hidden="true"
                innerHTML={`${highlight(draft().source)}\n`}
              />
              <textarea
                ref={(element) => (textarea = element)}
                class="at-editor-textarea"
                spellcheck={false}
                autocapitalize="off"
                autocorrect="off"
                value={draft().source}
                onInput={(event) => {
                  setDraft({ ...draft(), source: event.currentTarget.value })
                  setSaved(false)
                }}
                onScroll={syncScroll}
                onKeyUp={trackCaret}
                onClick={trackCaret}
                data-testid="editor-textarea"
                aria-label="Script source"
              />
            </div>
          </div>

          <div class="at-diagnostics" data-testid="diagnostics">
            <Show
              when={diagnostics().length > 0}
              fallback={
                <span class="at-diag-ok">
                  <Icon name="check" size={12} /> Syntax looks fine · line {activeLine()}
                </span>
              }
            >
              <For each={diagnostics()}>
                {(diagnostic) => (
                  <button
                    class="at-diag"
                    onClick={() => {
                      if (!textarea) return
                      const offset = lineOffset(draft().source, diagnostic.line) + Math.max(0, diagnostic.column - 1)
                      textarea.focus()
                      textarea.setSelectionRange(offset, offset)
                      textarea.scrollTop = Math.max(0, (diagnostic.line - 4) * 20)
                      syncScroll()
                    }}
                  >
                    <span class="at-diag-loc">
                      L{diagnostic.line}:{diagnostic.column}
                    </span>{" "}
                    {diagnostic.message}
                  </button>
                )}
              </For>
            </Show>
          </div>

          <Show when={deployOpen()}>
            <div class="at-deploy" data-testid="deploy-panel">
              <div class="at-deploy-head">
                <strong>Deploy “{draft().name}”</strong>
                <span class="at-muted">Assigned scripts restart from the top.</span>
              </div>
              <Show
                when={instances().length > 0}
                fallback={<p class="at-muted">No instances yet. Buy one in the shop.</p>}
              >
                <div class="at-deploy-list">
                  <For each={instances()} keyed={(device) => device.id}>
                    {(device) => (
                      <label class="at-check">
                        <input
                          type="checkbox"
                          checked={targets().has(device().id)}
                          onChange={(event) => {
                            const next = new Set(targets())
                            if (event.currentTarget.checked) next.add(device().id)
                            else next.delete(device().id)
                            setTargets(next)
                          }}
                        />
                        <span>{device().name}</span>
                        <small class="at-muted">
                          {device().programId === draft().id
                            ? "already assigned"
                            : device().programId
                              ? "other script"
                              : "no script"}
                        </small>
                      </label>
                    )}
                  </For>
                </div>
              </Show>
              <div class="at-deploy-actions">
                <button
                  class="at-btn at-btn-primary"
                  disabled={!draft().id || targets().size === 0}
                  onClick={deploy}
                  data-testid="deploy-confirm"
                >
                  Deploy to {targets().size}
                </button>
                <button class="at-btn at-btn-ghost" onClick={() => setDeployOpen(false)}>
                  Cancel
                </button>
              </div>
            </div>
          </Show>
        </section>

        <Show when={sdkOpen()}>
          <aside class="at-card at-sdk-card" id="sdk-panel" data-testid="sdk-panel">
            <div class="at-sdk-head">
              <div>
                <h2>Bot SDK</h2>
                <p class="at-muted">Everything a script can call. Features unlock in the shop.</p>
              </div>
              <button class="at-icon-btn" onClick={() => setSdkOpen(false)} aria-label="Hide SDK reference">
                <Icon name="close" size={16} />
              </button>
            </div>

            <div class="at-sdk-blocks">
              <SdkBlock title="Core" unlocked>
                <li>
                  <code>await see()</code> next observation
                </li>
                <li>
                  <code>tap(name?)</code> press and release
                </li>
                <li>
                  <code>press(name)</code> / <code>release(name)</code> hold
                </li>
                <li>
                  <code>closeAd()</code> tap the ad ×
                </li>
                <li>
                  <code>clickAd()</code> click through (risky)
                </li>
                <li>
                  <code>log(...values)</code> instance console
                </li>
              </SdkBlock>

              <SdkBlock title="Timing" feature="sdk.timing" unlocked={view()?.sdk.includes("sdk.timing") ?? false}>
                <li>
                  <code>await wait(seconds)</code> skip polls
                </li>
                <li>
                  <code>rng()</code> seeded random [0,1)
                </li>
              </SdkBlock>

              <SdkBlock title="Storage" feature="sdk.storage" unlocked={view()?.sdk.includes("sdk.storage") ?? false}>
                <li>
                  <code>store.get(key)</code> read persisted JSON
                </li>
                <li>
                  <code>store.set(key, json)</code> persist per script
                </li>
              </SdkBlock>

              <SdkBlock title="Fleet" feature="sdk.fleet" unlocked={view()?.sdk.includes("sdk.fleet") ?? false}>
                <li>
                  <code>fleet.post(json)</code> broadcast to peers
                </li>
                <li>
                  <code>fleet.inbox()</code> messages since last call
                </li>
              </SdkBlock>

              <div class="at-sdk-owned" data-testid="autotap-owned-functions">
                <div class="at-sdk-title">
                  <strong>Functions installed</strong>
                  <span class="at-badge at-badge-muted">{ownedFunctions().length}</span>
                </div>
                <Show
                  when={ownedFunctions().length > 0}
                  fallback={<p class="at-muted at-tiny">None. Your scripts are blind and must play by rhythm.</p>}
                >
                  <ul>
                    <For each={ownedFunctions()}>
                      {(upgrade) => (
                        <li>
                          <strong>{upgrade.name}</strong> — {upgrade.blurb}
                        </li>
                      )}
                    </For>
                  </ul>
                </Show>
                <button
                  class="at-btn at-btn-ghost at-tiny"
                  onClick={() => props.openShop("functions")}
                  data-testid="autotap-sdk-shop"
                >
                  <Icon name="store" size={13} /> Get more functions →
                </button>
              </div>

              <div class="at-sdk-owned">
                <div class="at-sdk-title">
                  <strong>Script features</strong>
                  <span class="at-badge at-badge-muted">{ownedFeatures().length}</span>
                </div>
                <Show
                  when={ownedFeatures().length > 0}
                  fallback={<p class="at-muted at-tiny">Only core calls. Buy a script tier for more.</p>}
                >
                  <ul>
                    <For each={ownedFeatures()}>
                      {(upgrade) => (
                        <li>
                          <strong>{upgrade.name}</strong> — {upgrade.blurb}
                        </li>
                      )}
                    </For>
                  </ul>
                </Show>
              </div>

              <div class="at-sdk-observation">
                <h3>Observation</h3>
                <pre>{`{
  phase: "game" | "over" | "ad",
  t: number,
  score?: number,          // Text Reader
  ad?: { left, closable }, // Text Reader
  ...gameFields            // Screen Peek / DOM X-Ray / Motion Tracker
}`}</pre>
              </div>
            </div>
            <p class="at-muted at-tiny">
              Scripts crash on throw or return. They restart when the game reloads. The watchdog kills a script that
              stops calling see().
            </p>
          </aside>
        </Show>
      </div>

      <Drawer open={listOpen()} onOpenChange={setListOpen} side="end">
        <DrawerBackdrop class="at-drawer-backdrop" />
        <DrawerContent class="at-program-drawer at-portal" data-testid="program-drawer">
          <div class="at-sheet-head">
            <DrawerTitle>Saved scripts</DrawerTitle>
            <DrawerClose class="at-icon-btn" aria-label="Close script list">
              <Icon name="close" size={18} />
            </DrawerClose>
          </div>
          <div class="at-sheet-body">
            <ProgramList programs={view()?.programs ?? []} draftId={draft().id} onSelect={select} onNew={newProgram} />
          </div>
        </DrawerContent>
      </Drawer>
    </div>
  )
}

function SdkBlock(props: { title: string; feature?: string; unlocked: boolean; children: JSX.Element }) {
  return (
    <div class={["at-sdk-block", { locked: !props.unlocked }]}>
      <div class="at-sdk-title">
        <strong>{props.title}</strong>
        {props.feature ? (
          <span class={["at-badge", props.unlocked ? "at-badge-good" : "at-badge-muted"]}>
            {props.unlocked ? "Unlocked" : props.feature}
          </span>
        ) : (
          <span class="at-badge at-badge-good">Always on</span>
        )}
      </div>
      <ul>{props.children}</ul>
    </div>
  )
}
