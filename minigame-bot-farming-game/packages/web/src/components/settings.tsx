import { createSignal } from "solid-js"
import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "@ui-sdk/solid/alert-dialog"
import {
  Menu,
  MenuCheckboxItem,
  MenuContent,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from "@ui-sdk/solid/menu"
import { Icon } from "./icons.tsx"
import { exportSaveText, importSave, resetFarm } from "../state/game.ts"
import { setTheme, theme, type ThemeSetting } from "../state/prefs.ts"
import { muted, playSound, setMuted } from "../audio/synth.ts"
import { notify } from "../state/toasts.ts"

export function SettingsMenu() {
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
        <MenuTrigger class="icon-btn" aria-label="Settings" data-testid="settings-button">
          <Icon name="settings" size={18} />
        </MenuTrigger>
        <MenuContent class="menu-panel" side="bottom" align="end" sideOffset={8}>
          <MenuGroup>
            <MenuGroupLabel>Theme</MenuGroupLabel>
            <MenuRadioGroup value={theme()} onValueChange={(value) => setTheme(value as ThemeSetting)}>
              <MenuRadioItem value="system">System</MenuRadioItem>
              <MenuRadioItem value="light">Light</MenuRadioItem>
              <MenuRadioItem value="dark">Dark</MenuRadioItem>
            </MenuRadioGroup>
          </MenuGroup>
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
            This deletes every device, program and dollar in this browser. There is no undo.
          </AlertDialogDescription>
          <div class="dialog-actions">
            <AlertDialogClose class="btn">Cancel</AlertDialogClose>
            <AlertDialogClose class="btn btn-danger" action={() => resetFarm()} data-testid="settings-reset-confirm">
              <Icon name="trash" size={16} /> Reset farm
            </AlertDialogClose>
          </div>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
