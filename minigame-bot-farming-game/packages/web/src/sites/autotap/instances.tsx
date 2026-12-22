import { createEffect, createMemo, createSignal, For, onSettled, Show } from "solid-js"
import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "@ui-sdk/solid/alert-dialog"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@ui-sdk/solid/select"
import { Switch, SwitchThumb } from "@ui-sdk/solid/switch"
import type { DeviceView, GameId } from "@farm/sim"
import { DeviceCanvas } from "../../components/device-canvas.tsx"
import { Icon } from "../../components/icons.tsx"
import { formatMoney, formatNumber, formatRate, formatTime, pluralize } from "../../format.ts"
import { currentGame, dispatch, view } from "../../state/game.ts"
import { BotBadge, EmptySlot, StatusPill, Stat, SuspicionMeter } from "./bits.tsx"

interface InstancesProps {
  readonly deviceId: string | null
  readonly go: (path: string) => void
  readonly openShop: (path?: string) => void
}

function gameName(id: string | null): string {
  if (!id) return "No game"
  return currentGame()?.catalog.games.find((game) => game.id === id)?.name ?? id
}

function modelName(modelId: string): string {
  return currentGame()?.catalog.devices.find((model) => model.id === modelId)?.name ?? modelId
}

function InstanceTile(props: { device: DeviceView; onOpen: () => void }) {
  return (
    <button
      class={["at-tile", { "at-tile-flagged": props.device.status === "flagged" }]}
      onClick={props.onOpen}
      data-testid={`autotap-instance-${props.device.id}`}
      aria-label={`Open ${props.device.name}`}
    >
      <span class="at-tile-screen">
        <span class="at-screen-frame">
          <DeviceCanvas deviceId={props.device.id} variant="thumb" />
        </span>
        <Show when={props.device.status === "flagged"}>
          <span class="at-tile-veil">Suspended</span>
        </Show>
      </span>
      <span class="at-tile-body">
        <span class="at-tile-title">
          <strong>{props.device.name}</strong>
          <span class="at-muted">{modelName(props.device.model)}</span>
        </span>
        <span class="at-tile-badges">
          <StatusPill status={props.device.status} />
          <BotBadge bot={props.device.bot} />
        </span>
        <span class="at-tile-row">
          <span class="at-muted">{gameName(props.device.game)}</span>
          <span class="at-rate">{formatRate(props.device.earningsPerMinute)}</span>
        </span>
        <span class="at-tile-row">
          <SuspicionMeter value={props.device.suspicion} />
          <span class="at-muted at-tiny">{pluralize(props.device.sessions, "session")}</span>
        </span>
      </span>
    </button>
  )
}

function InstanceDetail(props: InstancesProps & { device: DeviceView }) {
  const [nameDraft, setNameDraft] = createSignal(props.device.name)
  const [observation, setObservation] = createSignal("null")
  const [sellOpen, setSellOpen] = createSignal(false)
  const logs = createMemo(() =>
    (props.device.bot?.logs ?? []).map((line, index) => ({ key: `${index}:${line.slice(0, 16)}`, line })),
  )
  const model = () => currentGame()?.catalog.devices.find((candidate) => candidate.id === props.device.model)
  const program = () => view()?.programs.find((candidate) => candidate.id === props.device.programId)
  const suspended = () => props.device.status === "flagged" || props.device.suspicion >= 100

  createEffect(
    () => props.device.id,
    () => {
      setNameDraft(props.device.name)
    },
  )

  onSettled(() => {
    const timer = setInterval(() => {
      setObservation(JSON.stringify(currentGame()?.observation(props.device.id) ?? null, null, 2))
    }, 500)
    return () => clearInterval(timer)
  })

  const close = () => props.go("instances")
  const commitName = () => {
    const next = nameDraft().trim()
    if (next && next !== props.device.name) dispatch({ type: "renameDevice", deviceId: props.device.id, name: next })
  }

  return (
    <aside class="at-panel" data-testid="autotap-detail">
      <div class="at-panel-head">
        <div>
          <h2>{props.device.name}</h2>
          <p>
            {modelName(props.device.model)} · {gameName(props.device.game)}
          </p>
        </div>
        <button class="at-icon-btn" aria-label="Close panel" onClick={close}>
          <Icon name="close" size={18} />
        </button>
      </div>

      <div class="at-panel-body">
        <div class="at-detail-screen">
          <div class="at-phone">
            <DeviceCanvas deviceId={props.device.id} variant="full" />
          </div>
          <div class="at-detail-screen-meta">
            <StatusPill status={props.device.status} />
            <BotBadge bot={props.device.bot} />
          </div>
        </div>

        <Show when={suspended()}>
          <div class="at-suspended" data-testid="autotap-suspended">
            <div>
              <strong>Account suspended</strong>
              <p>PlayCash has stopped paying this instance. It keeps playing, which is somehow worse.</p>
            </div>
            <button
              class="at-btn at-btn-warn"
              onClick={() => props.openShop("identities")}
              data-testid="autotap-suspended-link"
            >
              <Icon name="refresh" size={15} /> Buy a fresh identity →
            </button>
          </div>
        </Show>

        <Show when={props.device.resetTicksLeft > 0}>
          <p class="at-note">New identity in progress · {formatTime(props.device.resetTicksLeft / 60)} remaining</p>
        </Show>

        <div class="at-stat-grid">
          <Stat label="Cash / min" value={formatRate(props.device.earningsPerMinute)} />
          <Stat label="Earned" value={formatMoney(props.device.earnings)} />
          <Stat label="Best score" value={formatNumber(props.device.best)} />
          <Stat label="Sessions" value={formatNumber(props.device.sessions)} />
          <Stat label="Ads done" value={formatNumber(props.device.adsCompleted)} />
          <Stat label="Suspicion" value={`${Math.round(props.device.suspicion)}/100`} />
        </div>

        <SuspicionMeter value={props.device.suspicion} />

        <section class="at-section">
          <h3>Controls</h3>
          <label class="at-field">
            <span>Name</span>
            <input
              value={nameDraft()}
              maxlength={40}
              onInput={(event) => setNameDraft(event.currentTarget.value)}
              onBlur={commitName}
              onKeyDown={(event) => {
                if (event.key === "Enter") event.currentTarget.blur()
              }}
              data-testid="autotap-rename"
            />
          </label>
          <div class="at-control-row">
            <div class="at-field">
              <span>Game</span>
              <Select
                value={props.device.game ?? ""}
                onValueChange={(value) =>
                  dispatch({
                    type: "setDeviceGame",
                    deviceId: props.device.id,
                    game: value === "" ? null : (value as GameId),
                  })
                }
              >
                <SelectTrigger class="at-select-trigger" aria-label="Game" data-testid="autotap-game-select">
                  <SelectValue placeholder="No game" />
                </SelectTrigger>
                <SelectContent class="at-menu at-portal">
                  <SelectItem value="">No game</SelectItem>
                  <For each={view()?.ownedGames ?? []}>
                    {(id) => <SelectItem value={id}>{gameName(id)}</SelectItem>}
                  </For>
                </SelectContent>
              </Select>
            </div>
            <div class="at-power">
              <span class="at-muted">Power</span>
              <Switch
                checked={props.device.status !== "off"}
                onCheckedChange={(on) => dispatch({ type: "setPower", deviceId: props.device.id, on })}
                aria-label="Instance power"
                class="at-switch"
                data-testid="autotap-power"
              >
                <SwitchThumb class="at-switch-thumb" />
              </Switch>
            </div>
          </div>
          <div class="at-field">
            <span>Script</span>
            <Select
              value={props.device.programId ?? ""}
              onValueChange={(value) =>
                dispatch({
                  type: "assignProgram",
                  deviceId: props.device.id,
                  programId: value === "" ? null : value,
                })
              }
            >
              <SelectTrigger class="at-select-trigger" aria-label="Script" data-testid="autotap-script-select">
                <SelectValue placeholder="No script" />
              </SelectTrigger>
              <SelectContent class="at-menu at-portal">
                <SelectItem value="">No script</SelectItem>
                <For each={view()?.programs ?? []} keyed={(candidate) => candidate.id}>
                  {(candidate) => <SelectItem value={candidate().id}>{candidate().name}</SelectItem>}
                </For>
              </SelectContent>
            </Select>
          </div>
        </section>

        <section class="at-section">
          <h3>Console</h3>
          <Show when={program()} fallback={<p class="at-muted">No script assigned.</p>}>
            {(running) => (
              <p class="at-muted">
                Running {running().name} · {formatNumber(running().source.length)} chars
              </p>
            )}
          </Show>
          <Show when={props.device.bot?.lastError}>
            {(error) => <pre class="at-console at-console-error">{error()}</pre>}
          </Show>
          <div class="at-console" data-testid="autotap-console">
            <Show when={logs().length > 0} fallback={<span class="at-muted">No log lines yet.</span>}>
              <For each={logs()} keyed={(entry) => entry.key}>
                {(entry) => <div>{entry().line}</div>}
              </For>
            </Show>
          </div>
          <Show when={props.device.programId}>
            {(programId) => (
              <button class="at-btn at-btn-ghost" onClick={() => props.go(`scripts/${programId()}`)}>
                <Icon name="code" size={15} /> Open in editor
              </button>
            )}
          </Show>
        </section>

        <section class="at-section">
          <h3>Sensor inspector</h3>
          <p class="at-muted">What this instance's script saw most recently.</p>
          <pre class="at-observation" data-testid="autotap-observation">
            {observation()}
          </pre>
        </section>

        <section class="at-section at-danger">
          <h3>Danger zone</h3>
          <button class="at-btn at-btn-danger" onClick={() => setSellOpen(true)} data-testid="autotap-sell">
            <Icon name="trash" size={15} /> Sell instance
          </button>
        </section>
      </div>

      <AlertDialog open={sellOpen()} onOpenChange={setSellOpen}>
        <AlertDialogBackdrop class="at-dialog-backdrop" />
        <AlertDialogContent class="at-dialog at-portal" data-testid="autotap-sell-dialog">
          <AlertDialogTitle>Sell {props.device.name}?</AlertDialogTitle>
          <AlertDialogDescription>
            The instance and its script assignment are gone for good. You get 50% of the price back (
            {formatMoney((model()?.price ?? 0) * 0.5)}).
          </AlertDialogDescription>
          <div class="at-dialog-actions">
            <AlertDialogClose class="at-btn">Keep it</AlertDialogClose>
            <AlertDialogClose
              class="at-btn at-btn-danger"
              action={() => {
                dispatch({ type: "sellDevice", deviceId: props.device.id })
                close()
              }}
            >
              Sell instance
            </AlertDialogClose>
          </div>
        </AlertDialogContent>
      </AlertDialog>
    </aside>
  )
}

export function Instances(props: InstancesProps) {
  const instances = createMemo(() => (view()?.devices ?? []).filter((device) => device.id !== "personal"))
  const slots = () => view()?.rackSlots ?? 0
  const empty = () => Math.max(0, Math.min(4, slots() - instances().length))
  const selected = createMemo(() => instances().find((device) => device.id === props.deviceId) ?? null)

  return (
    <div class="at-page" data-testid="autotap-instances">
      <header class="at-page-head">
        <div>
          <p class="at-eyebrow">Fleet</p>
          <h1>Instances</h1>
          <p class="at-sub">
            {instances().length} of {slots()} concurrent instances · {formatRate(view()?.earningsPerMinute ?? 0)}{" "}
            combined
          </p>
        </div>
        <div class="at-head-actions">
          <button
            class="at-btn at-btn-primary"
            onClick={() => props.openShop("hardware")}
            data-testid="autotap-buy-instance"
          >
            <Icon name="plus" size={15} /> Buy instance
          </button>
        </div>
      </header>

      <div class={["at-fleet-layout", { "at-fleet-split": selected() !== null }]}>
        <div class="at-fleet-main">
          <Show
            when={instances().length > 0 || empty() > 0}
            fallback={
              <div class="at-card at-empty-fleet" data-testid="autotap-no-instances">
                <p class="at-empty-title">No instances yet.</p>
                <p class="at-muted">
                  AutoTap runs on tabs you never look at. Your own tab does not count; you play that one yourself.
                </p>
                <button class="at-btn at-btn-primary" onClick={() => props.openShop("hardware")}>
                  <Icon name="store" size={15} /> Visit the shop
                </button>
              </div>
            }
          >
            <div class="at-tile-grid" data-testid="autotap-instance-grid">
              <For each={instances()} keyed={(device) => device.id}>
                {(device) => <InstanceTile device={device()} onOpen={() => props.go(`instances/${device().id}`)} />}
              </For>
              <For each={Array.from({ length: empty() }, (_, index) => index)}>
                {() => <EmptySlot onClick={() => props.openShop("hardware")} />}
              </For>
            </div>
          </Show>

          <p class="at-note">
            Your own tab is not an instance. It lives on PlayCash, where you tap things personally, like a person.
          </p>
        </div>

        <Show when={selected()}>
          {(device) => (
            <InstanceDetail device={device()} go={props.go} openShop={props.openShop} deviceId={props.deviceId} />
          )}
        </Show>
      </div>
    </div>
  )
}
