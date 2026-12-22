import { createSignal } from "solid-js"
import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "@ui-sdk/solid/alert-dialog"
import { Menu, MenuCheckboxItem, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@ui-sdk/solid/menu"
import { Icon } from "../components/icons.tsx"
import { formatMoney } from "../format.ts"
import { muted, playSound, setMuted } from "../audio/synth.ts"
import { exportSaveText, importSave, resetFarm, view } from "../state/game.ts"
import { notify } from "../state/toasts.ts"
import { resetTabs } from "./tabs.ts"

/** The browser's ⋮ menu: sound, save plumbing, a reset, and the two balances. */
export function BrowserMenu() {
  const [resetOpen, setResetOpen] = createSignal(false)
  let fileInput: HTMLInputElement | undefined

  const exportSave = async () => {
    try {
      const text = await exportSaveText()
      const blob = new Blob([text], { type: "application/json" })
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement("a")
      anchor.href = url
      anchor.download = "clickfarm-save.json"
      anchor.click()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
      notify("Save exported", "success")
    } catch (error) {
      notify("Export failed", "error", error instanceof Error ? error.message : String(error))
    }
  }

  const importFile = async (file: File) => {
    await importSave(await file.text())
  }

  return (
    <>
      <Menu>
        <MenuTrigger class="chrome-btn" aria-label="Menu" title="Menu" data-testid="toolbar-menu">
          <Icon name="dots" size={16} />
        </MenuTrigger>
        <MenuContent class="menu-panel browser-menu" side="bottom" align="end" sideOffset={8}>
          <div class="browser-menu-status">
            <div class="browser-menu-balance">
              <span class="browser-menu-label">Neighborly Bank</span>
              <span class="browser-menu-amount" data-testid="cash-display">
                {formatMoney(view()?.cash ?? 0)}
              </span>
            </div>
            <div class="browser-menu-balance">
              <span class="browser-menu-label">PlayCash</span>
              <span class="browser-menu-amount" data-testid="site-balance-display">
                {formatMoney(view()?.siteBalance ?? 0)}
              </span>
            </div>
          </div>
          <MenuSeparator />
          <MenuCheckboxItem
            value="sound"
            checked={!muted()}
            onCheckedChange={(checked) => {
              setMuted(!checked)
              if (!checked) playSound("tap")
            }}
            data-testid="settings-mute"
          >
            Sound effects
          </MenuCheckboxItem>
          <MenuSeparator />
          <MenuItem value="export" onSelect={() => void exportSave()} data-testid="settings-export">
            Export save…
          </MenuItem>
          <MenuItem value="import" onSelect={() => fileInput?.click()} data-testid="settings-import">
            Import save…
          </MenuItem>
          <MenuSeparator />
          <MenuItem value="reset" destructive onSelect={() => setResetOpen(true)} data-testid="settings-reset">
            Reset farm…
          </MenuItem>
        </MenuContent>
      </Menu>

      <input
        ref={(element) => {
          fileInput = element
        }}
        type="file"
        accept="application/json,.json"
        hidden
        aria-label="Import a Click Farm save file"
        onChange={(event) => {
          const file = event.currentTarget.files?.[0]
          if (file) void importFile(file)
          event.currentTarget.value = ""
        }}
      />

      <AlertDialog open={resetOpen()} onOpenChange={setResetOpen}>
        <AlertDialogBackdrop class="dialog-backdrop" />
        <AlertDialogContent class="dialog-card" data-testid="reset-dialog">
          <AlertDialogTitle>Reset the farm?</AlertDialogTitle>
          <AlertDialogDescription>
            This deletes every account, instance and dollar in this browser, and closes every tab. There is no undo.
          </AlertDialogDescription>
          <div class="dialog-actions">
            <AlertDialogClose class="btn">Cancel</AlertDialogClose>
            <AlertDialogClose
              class="btn btn-danger"
              action={() => {
                resetTabs()
                void resetFarm()
              }}
              data-testid="settings-reset-confirm"
            >
              <Icon name="trash" size={16} />
              Reset farm
            </AlertDialogClose>
          </div>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
