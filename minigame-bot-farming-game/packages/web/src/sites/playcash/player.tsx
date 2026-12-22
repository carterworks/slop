import { createEffect, createMemo, createSignal, For, onSettled, Show } from "solid-js"
import type { GameDef, GameId } from "@farm/sim"
import { DeviceCanvas } from "../../components/device-canvas.tsx"
import { NumberTicker } from "../../components/primitives.tsx"
import { formatMoney, formatNumber } from "../../format.ts"
import { currentGame, dispatch, view } from "../../state/game.ts"
import { PERSONAL_ID } from "../../state/constants.ts"
import { onGameEvent } from "../../state/events.ts"
import type { SiteTarget } from "../../shell/types.ts"
import { GameThumb } from "./thumb.tsx"
import { buttonAt, buttonForKey, createPlayInput } from "./play-input.ts"
import { formatPlays, GAME_META, starGlyphs } from "./data.ts"

const PRODUCT_LABEL: Record<string, string> = {
  playing: "Round in progress",
  over: "Between rounds",
  ad: "Watching an ad",
  idle: "Ready when you are",
  off: "Tab asleep",
  flagged: "Suspended",
  resetting: "Verifying identity",
}

interface Floater {
  readonly id: number
  readonly amount: number
  readonly left: number
}

let floaterId = 1

function CreditFloaters() {
  const [items, setItems] = createSignal<readonly Floater[]>([])
  onSettled(() => {
    const timers = new Set<ReturnType<typeof setTimeout>>()
    const off = onGameEvent((event) => {
      if (event.type !== "adPaid" || event.deviceId !== PERSONAL_ID) return
      const id = floaterId++
      const left = 14 + Math.random() * 56
      setItems((current) => [...current, { id, amount: event.amount, left }])
      const timer = setTimeout(() => {
        setItems((current) => current.filter((item) => item.id !== id))
        timers.delete(timer)
      }, 1300)
      timers.add(timer)
    })
    return () => {
      off()
      for (const timer of timers) clearTimeout(timer)
    }
  })
  return (
    <div class="pc-floaters" aria-hidden="true">
      <For each={items()} keyed={(item) => item.id}>
        {(row) => {
          const item = row()
          return (
            <span class="pc-floater" style={{ left: `${item.left}%` }}>
              +{formatMoney(item.amount)} credits
            </span>
          )
        }}
      </For>
    </div>
  )
}

export function PlayerPage(props: { gameId: GameId | null; navigate: (target: SiteTarget) => void }) {
  const catalog = () => {
    view()
    return currentGame()?.catalog.games ?? []
  }
  const game = createMemo<GameDef | undefined>(() =>
    props.gameId === null ? undefined : catalog().find((candidate) => candidate.id === props.gameId),
  )
  const owned = () => (props.gameId === null ? false : (view()?.ownedGames.includes(props.gameId) ?? false))
  const device = () => view()?.devices.find((candidate) => candidate.id === PERSONAL_ID) ?? null
  const balance = () => view()?.siteBalance ?? 0

  // The sim hands out one reused ScreenRef; a shallow copy per view tick gives Solid a
  // new identity so phase and ad fields actually notify.
  const screen = createMemo(() => {
    view()
    const live = currentGame()?.screen(PERSONAL_ID)
    if (!live) return null
    return { ...live, ad: live.ad ? { ...live.ad } : null }
  })

  const buttonsFor = (def: GameDef | undefined): readonly string[] => def?.buttons ?? ["tap"]
  const send = (button: string, down: boolean): void => {
    dispatch({ type: "input", deviceId: PERSONAL_ID, button, down })
  }
  const input = createPlayInput(send)

  onSettled(() => {
    const onDown = (event: KeyboardEvent) => {
      if ((event.target as HTMLElement | null)?.closest("input, select, textarea, button, a")) return
      if (!input.keyDown(event.code, buttonForKey(event.code, buttonsFor(game())))) return
      event.preventDefault()
    }
    const onUp = (event: KeyboardEvent) => {
      if (!input.keyUp(event.code)) return
      event.preventDefault()
    }
    const releaseAll = () => input.releaseAll()
    const onVisibility = () => {
      if (document.visibilityState === "hidden") releaseAll()
    }
    addEventListener("keydown", onDown)
    addEventListener("keyup", onUp)
    addEventListener("blur", releaseAll)
    document.addEventListener("visibilitychange", onVisibility)
    return () => {
      removeEventListener("keydown", onDown)
      removeEventListener("keyup", onUp)
      removeEventListener("blur", releaseAll)
      document.removeEventListener("visibilitychange", onVisibility)
      releaseAll()
    }
  })

  // Route and device must agree: opening game/<id> in the arcade is also the picker.
  createEffect(
    () => {
      const current = device()
      return {
        target: props.gameId,
        game: current?.game ?? null,
        hasDevice: current !== null,
        owns: owned(),
      }
    },
    (state) => {
      if (state.target === null || !state.hasDevice || !state.owns) return
      if (state.game === state.target) return
      dispatch({ type: "setDeviceGame", deviceId: PERSONAL_ID, game: state.target })
    },
  )

  const chooseButton = (event: PointerEvent): string | null => {
    const buttons = buttonsFor(game())
    if (!buttons.includes("left") && !buttons.includes("right")) return buttons[0] ?? null
    return buttonAt(event.clientX, (event.currentTarget as HTMLElement).getBoundingClientRect(), buttons)
  }

  const onPointerDown = (event: PointerEvent) => {
    if ((event.target as HTMLElement | null)?.closest("button, a, input")) return
    event.preventDefault()
    ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
    input.pointerDown(event.pointerId, chooseButton(event))
  }
  const onPointerMove = (event: PointerEvent) => {
    input.pointerMove(event.pointerId, chooseButton(event))
  }
  const onPointerEnd = (event: PointerEvent) => {
    input.pointerUp(event.pointerId)
  }

  const ad = () => (screen()?.phase === "ad" ? (screen()?.ad ?? null) : null)
  const adProgress = () => {
    const current = ad()
    if (!current) return 0
    return Math.min(1, current.durationTicks === 0 ? 1 : current.elapsedTicks / current.durationTicks)
  }
  const secondsLeft = () => {
    const current = ad()
    if (!current) return 0
    return Math.max(0, Math.ceil((current.durationTicks - current.elapsedTicks) / 60))
  }

  return (
    <Show when={props.gameId === null || game()} fallback={<UnknownGame navigate={props.navigate} />}>
      <Show when={props.gameId === null || owned()} fallback={<LockedGame game={game()!} balance={balance()} />}>
        <Show when={game()} fallback={<GamePicker navigate={props.navigate} />}>
          {(picked) => (
            <div class="pc-player">
              <div class="pc-page-head">
                <div>
                  <p class="pc-eyebrow">NOW PLAYING · {GAME_META[picked().id].kind.toUpperCase()} · TAB #PERSONAL</p>
                  <h1>{picked().name}</h1>
                  <p class="pc-page-blurb">
                    {picked().tagline} <span class="pc-inline-mult">×{picked().adMultiplier.toFixed(1)} ad pay</span>
                  </p>
                </div>
                <div class="pc-player-headright">
                  <span class={["pc-status", screen()?.phase === "ad" ? "ad" : ""]}>
                    {PRODUCT_LABEL[device()?.status ?? "idle"] ?? "Live"}
                  </span>
                  <span class="pc-wallet-chip">
                    Balance <NumberTicker value={balance()} format={formatMoney} />
                  </span>
                </div>
              </div>

              <div class="pc-player-grid">
                <section class="pc-panel pc-game-panel">
                  <div class="pc-game-marquee" aria-hidden="true">
                    <span>★ PLAYCASH ARCADE ★ YOUR TAB ★ PLAYS FOR YOU ★ PAYS FOR ITSELF ★</span>
                  </div>
                  <div class="pc-device">
                    <div class="pc-device-bezel">
                      <div class="pc-device-label">
                        <span>{picked().name}</span>
                        <span class="pc-device-led" aria-hidden="true" />
                      </div>
                      <div
                        class="pc-screen"
                        onPointerDown={onPointerDown}
                        onPointerMove={onPointerMove}
                        onPointerUp={onPointerEnd}
                        onPointerCancel={onPointerEnd}
                        onLostPointerCapture={onPointerEnd}
                        data-testid="pc-screen"
                      >
                        <DeviceCanvas
                          deviceId={PERSONAL_ID}
                          variant="full"
                          testid="play-canvas"
                          label={`${picked().name} on your tab`}
                        />
                        <CreditFloaters />
                        <div class="pc-ad-ui" hidden={!ad()}>
                          <div class="pc-ad-top">
                            <span class="pc-ad-tag">
                              Ad · {ad()?.network ?? "OpenBid"} · {ad() ? `${secondsLeft()}s` : "0s"}
                            </span>
                            {ad()?.closable ? (
                              <button
                                class="pc-ad-close ready"
                                onClick={() => send("closeAd", true)}
                                data-testid="close-ad"
                                aria-label="Close ad and collect payment"
                              >
                                ×
                              </button>
                            ) : (
                              <span
                                class="pc-ad-close counting"
                                aria-label={`Ad closes in ${secondsLeft()} seconds`}
                                data-testid="ad-countdown"
                              >
                                <svg viewBox="0 0 36 36" class="pc-ad-ring" aria-hidden="true">
                                  <circle cx="18" cy="18" r="15" class="pc-ad-ring-track" />
                                  <circle
                                    cx="18"
                                    cy="18"
                                    r="15"
                                    class="pc-ad-ring-fill"
                                    style={{ "stroke-dashoffset": `${94.2 * adProgress()}` }}
                                  />
                                </svg>
                                <span class="pc-ad-count">{secondsLeft()}</span>
                              </span>
                            )}
                          </div>
                          <div class="pc-ad-foot">
                            <p class="pc-ad-hint">
                              {ad()?.closable
                                ? "You can close it now. That's the whole job."
                                : "Your sponsor is talking."}
                            </p>
                            <button
                              class="pc-ad-cta"
                              onClick={() => send("clickAd", true)}
                              data-testid="ad-cta"
                              aria-label="Install now and earn a click bonus"
                            >
                              Install now
                              <span aria-hidden="true">▶</span>
                            </button>
                          </div>
                        </div>
                      </div>
                      <div class="pc-device-foot">
                        <span>PLAYCASH™ HANDHELD</span>
                        <span class="pc-device-dot" aria-hidden="true" />
                      </div>
                    </div>
                  </div>
                  <p class="pc-controls" data-testid="play-controls">
                    <strong>Controls:</strong> {picked().controls}
                  </p>
                  <div class="pc-keys" aria-hidden="true">
                    <Show
                      when={picked().buttons.includes("left")}
                      fallback={
                        <>
                          <kbd>Space</kbd>
                          <kbd>↑</kbd>
                          <kbd>W</kbd>
                          <span>or tap anywhere on the screen</span>
                        </>
                      }
                    >
                      <kbd>←</kbd>
                      <kbd>A</kbd>
                      <span>left</span>
                      <kbd>→</kbd>
                      <kbd>D</kbd>
                      <span>right</span>
                      <span>or hold either half of the screen</span>
                    </Show>
                  </div>
                </section>

                <div class="pc-game-side">
                  <section class="pc-panel">
                    <div class="pc-panel-head">
                      <span>Your round</span>
                      <span class="pc-panel-note">{device()?.sessions ?? 0} sessions</span>
                    </div>
                    <div class="pc-stats">
                      <div class="pc-stat">
                        <span>Score</span>
                        <strong>{formatNumber(screen()?.score ?? device()?.score ?? 0)}</strong>
                      </div>
                      <div class="pc-stat">
                        <span>Best</span>
                        <strong>{formatNumber(device()?.best ?? 0)}</strong>
                      </div>
                      <div class="pc-stat">
                        <span>Sessions</span>
                        <strong>{formatNumber(device()?.sessions ?? 0)}</strong>
                      </div>
                      <div class="pc-stat">
                        <span>Earned here</span>
                        <strong>{formatMoney(device()?.earnings ?? 0)}</strong>
                      </div>
                    </div>
                    <p class="pc-tiny-note">
                      Rounds under 2 seconds count as invalid traffic and pay nothing. Longer rounds and higher scores
                      pay more. The ad always plays; the closing is up to you.
                    </p>
                  </section>

                  <section class="pc-panel">
                    <div class="pc-panel-head">
                      <span>Achievements</span>
                      <span class="pc-panel-note">{starGlyphs(GAME_META[picked().id].rating)}</span>
                    </div>
                    <ul class="pc-perk-list pc-tight">
                      <li>
                        <strong>Close the ad</strong>
                        <span>That's the paid impression. Ignoring it auto-pays 50%.</span>
                      </li>
                      <li>
                        <strong>Install now</strong>
                        <span>A deliberate click-through pays 150%, and the network notices.</span>
                      </li>
                      <li>
                        <strong>Your tab is safe</strong>
                        <span>Manual play never accumulates suspicion. Only bots get audited.</span>
                      </li>
                    </ul>
                  </section>

                  <section class="pc-panel">
                    <div class="pc-panel-head">
                      <span>Games</span>
                      <span class="pc-panel-note">pick one</span>
                    </div>
                    <div class="pc-picker">
                      <For each={catalog()} keyed={(entry) => entry.id}>
                        {(row) => {
                          const entry = row()
                          const isOwned = () => view()?.ownedGames.includes(entry.id) ?? false
                          return (
                            <button
                              class={["pc-picker-item", props.gameId === entry.id ? "active" : ""]}
                              onClick={() => props.navigate({ site: "playcash", path: `game/${entry.id}` })}
                              data-testid={`pc-picker-${entry.id}`}
                            >
                              <span class="pc-picker-name">{entry.name}</span>
                              <span class="pc-picker-meta">
                                {isOwned() ? `×${entry.adMultiplier.toFixed(1)} ad pay` : formatMoney(entry.price)}
                              </span>
                              <span class={["pc-picker-tag", isOwned() ? "owned" : "locked"]}>
                                {isOwned() ? "PLAY" : "UNLOCK"}
                              </span>
                            </button>
                          )
                        }}
                      </For>
                    </div>
                  </section>
                </div>
              </div>

              <section class="pc-panel pc-player-tip">
                <div class="pc-panel-head">
                  <span>How this is supposed to feel</span>
                </div>
                <p>
                  Play a round. Lose. Watch a short ad. Close it. Get paid. When that starts to feel slow, remember:
                  PlayCash will happily sell you a faster way to do it. For now, enjoy the tapping.
                </p>
                <div class="pc-player-tip-actions">
                  <button
                    class="pc-btn pc-btn-blue"
                    onClick={() => props.navigate({ site: "playcash", path: "cashout" })}
                  >
                    CASH OUT AT $2
                  </button>
                  <button class="pc-btn pc-btn-ghost" onClick={() => props.navigate({ site: "playcash", path: "" })}>
                    BACK TO THE ARCADE
                  </button>
                </div>
              </section>
            </div>
          )}
        </Show>
      </Show>
    </Show>
  )
}

function GamePicker(props: { navigate: (target: SiteTarget) => void }) {
  const games = () => {
    view()
    return currentGame()?.catalog.games ?? []
  }
  return (
    <div class="pc-narrow">
      <section class="pc-panel">
        <div class="pc-panel-head">
          <span>Pick a game</span>
        </div>
        <div class="pc-grid pc-grid-narrow">
          <For each={games()} keyed={(game) => game.id}>
            {(row) => {
              const game = row()
              return (
                <button
                  class="pc-tile owned"
                  onClick={() => props.navigate({ site: "playcash", path: `game/${game.id}` })}
                >
                  <span class="pc-thumb">
                    <GameThumb game={game.id} name={game.name} />
                  </span>
                  <span class="pc-tile-body">
                    <span class="pc-tile-name">{game.name}</span>
                    <span class="pc-tile-blurb">{GAME_META[game.id].blurb}</span>
                    <span class="pc-tile-meta">
                      <span>{formatPlays(GAME_META[game.id].plays)}</span>
                      <span>×{game.adMultiplier.toFixed(1)} ad pay</span>
                    </span>
                  </span>
                </button>
              )
            }}
          </For>
        </div>
      </section>
    </div>
  )
}

function LockedGame(props: { game: GameDef; balance: number }) {
  const [error, setError] = createSignal<string | null>(null)
  const meta = () => GAME_META[props.game.id]
  const canAfford = () => props.balance >= props.game.price

  const buy = () => {
    const result = dispatch({ type: "buyGame", game: props.game.id })
    if (!result.ok) setError(result.error)
    else setError(null)
  }

  return (
    <div class="pc-locked" data-testid="pc-locked-game">
      <div class="pc-locked-art">
        <GameThumb game={props.game.id} name={props.game.name} />
        <span class="pc-locked-stamp">LOCKED</span>
      </div>
      <div class="pc-locked-body">
        <p class="pc-eyebrow">PREMIUM GAME · {meta().kind.toUpperCase()}</p>
        <h1>{props.game.name}</h1>
        <p class="pc-locked-tagline">{props.game.tagline}</p>
        <p class="pc-locked-blurb">{meta().blurb}</p>
        <ul class="pc-perk-list pc-tight">
          <li>
            <strong>×{props.game.adMultiplier.toFixed(1)} ad pay</strong>
            <span>Every completed ad on this game pays more.</span>
          </li>
          <li>
            <strong>Target score {props.game.goodScore}</strong>
            <span>Higher scores count as better sessions, which pay more.</span>
          </li>
          <li>
            <strong>{props.game.controls}</strong>
            <span>Control scheme included at no additional charge.</span>
          </li>
        </ul>
        <Show when={error()}>
          {(message) => (
            <p class="pc-form-error" role="alert">
              {message()}
            </p>
          )}
        </Show>
        <div class="pc-locked-buy">
          <button
            class="pc-btn pc-btn-gold pc-btn-big"
            onClick={buy}
            disabled={!canAfford()}
            data-testid="pc-unlock-game"
          >
            UNLOCK FOR {formatMoney(props.game.price)} PLAYCASH CREDITS
          </button>
          <p class="pc-locked-balance">
            You have {formatMoney(props.balance)}.{" "}
            {canAfford()
              ? "This purchase is permanent, unlike the money."
              : `You need ${formatMoney(props.game.price - props.balance)} more — play a few ads.`}
          </p>
        </div>
      </div>
    </div>
  )
}

function UnknownGame(props: { navigate: (target: SiteTarget) => void }) {
  return (
    <div class="pc-narrow">
      <section class="pc-panel pc-empty">
        <strong>That game does not exist.</strong>
        <p>Either the link is old, or the game was removed for being too honest.</p>
        <button class="pc-btn pc-btn-blue" onClick={() => props.navigate({ site: "playcash", path: "" })}>
          Back to the arcade
        </button>
      </section>
    </div>
  )
}
