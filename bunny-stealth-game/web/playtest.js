import { recorder } from "./tape.js"

const SELECT = 8
let tape
let session
let unsent = []
let sentTo = 0

const take = () => new Blob(unsent)
const url = () => `playtest/${session}?at=${sentTo}`

let sending = false
async function flush() {
  if (sending || !unsent.length) return
  sending = true
  const count = unsent.length
  const body = take()
  try {
    if ((await fetch(url(), { method: "POST", body })).ok) {
      sentTo += body.size
      unsent.splice(0, count)
      light.style.opacity = 1
    } else light.style.opacity = 0.2
  } catch {
    light.style.opacity = 0.2
  }
  sending = false
}

export async function watch(blood, bytes) {
  session = await (await fetch("playtest", { method: "POST", body: bytes })).text()
  tape = recorder(blood, (words) => unsent.push(words))
  setInterval(flush, 1000)
  // The server writes each piece at its own offset, so sending one twice does no harm.
  addEventListener("pagehide", () => navigator.sendBeacon(url(), take()))
  return tape.blood
}

const light = document.createElement("div")
light.style.cssText = "position:fixed;right:10px;bottom:8px;font:12px monospace;color:#d33;pointer-events:none"
light.textContent = "● N: note"

const box = document.createElement("textarea")
box.placeholder = "Enter to save, Esc to cancel"
box.style.cssText = "position:fixed;left:50%;top:50%;translate:-50% -50%;width:min(480px,80vw);height:90px;padding:10px;font:16px monospace;color:#dfd;background:#111;border:1px solid #6a6;outline:0;resize:none"
box.hidden = true

function flash() {
  light.textContent = "● noted"
  setTimeout(() => (light.textContent = "● N: note"), 1200)
}

export function listen(blood, app) {
  document.body.append(light, box)
  let wasPlaying = false

  function close() {
    box.hidden = true
    box.value = ""
    document.querySelector("canvas").focus()
    if (wasPlaying) dispatchEvent(new KeyboardEvent("keydown", { code: "Enter" }))
    setTimeout(() => dispatchEvent(new KeyboardEvent("keyup", { code: "Enter" })), 80)
  }

  // Capturing, so that the game does not act on what is typed into the box.
  addEventListener("keydown", (e) => {
    if (box.hidden) {
      if (e.code !== "KeyN" || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return
      e.preventDefault()
      e.stopImmediatePropagation()
      wasPlaying = blood.app_scene(app) === 2
      document.exitPointerLock?.()
      blood.app_pause(app)
      box.hidden = false
      box.focus()
      return
    }
    e.stopImmediatePropagation()
    if (e.code === "Escape") close()
    if (e.code === "Enter" && !e.shiftKey) {
      e.preventDefault()
      if (box.value.trim()) {
        tape.note(box.value.trim())
        flash()
      }
      close()
    }
  }, true)

  let held = false
  setInterval(() => {
    const down = [...(navigator.getGamepads?.() ?? [])].some((p) => p?.mapping === "standard" && p.buttons[SELECT]?.pressed)
    if (down && !held) {
      tape.note("")
      flash()
    }
    held = down
  }, 30)
}
