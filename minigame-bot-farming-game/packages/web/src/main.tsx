import { render } from "@solidjs/web"
import { App } from "./app.tsx"
import { boot } from "./state/game.ts"
import { applyStoredTheme } from "./state/prefs.ts"
import { installAudioUnlock } from "./audio/synth.ts"
// oxlint-disable-next-line import/no-unassigned-import -- Vite bundles the stylesheet; there is no value to bind.
import "./styles.css"

applyStoredTheme()
installAudioUnlock()
void boot()

render(() => <App />, document.getElementById("app")!)
