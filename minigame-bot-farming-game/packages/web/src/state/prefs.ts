import { createSignal } from "solid-js"

export type ThemeSetting = "system" | "light" | "dark"

const THEME_KEY = "clickfarm.theme"

function readTheme(): ThemeSetting {
  try {
    const stored = localStorage.getItem(THEME_KEY)
    if (stored === "light" || stored === "dark") return stored
  } catch {
    // Storage can be blocked; the system preference still works.
  }
  return "system"
}

const media = typeof matchMedia === "function" ? matchMedia("(prefers-color-scheme: dark)") : null

export const [theme, setThemeSignal] = createSignal<ThemeSetting>(readTheme())
export const [isDark, setDark] = createSignal(false)

function applyTheme(): void {
  const dark = theme() === "dark" || (theme() === "system" && (media?.matches ?? false))
  setDark(dark)
  if (typeof document !== "undefined") {
    document.documentElement.dataset.theme = dark ? "dark" : "light"
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", dark ? "#0e1013" : "#f4f3f0")
  }
}

export function applyStoredTheme(): void {
  applyTheme()
  media?.addEventListener("change", () => {
    if (theme() === "system") applyTheme()
  })
}

export function setTheme(value: ThemeSetting): void {
  setThemeSignal(value)
  try {
    localStorage.setItem(THEME_KEY, value)
  } catch {
    // Preferences are best-effort.
  }
  applyTheme()
}

export function toggleTheme(): void {
  setTheme(isDark() ? "light" : "dark")
}
