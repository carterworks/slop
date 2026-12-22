import type { RenderTheme } from "./types.ts"

const LIGHT: RenderTheme = {
  dark: false,
  bg: "#f4f3f0",
  fg: "#14161a",
  muted: "#6b7078",
  accent: "#c2410c",
  good: "#0b7a4b",
  bad: "#c0322b",
}

const DARK: RenderTheme = {
  dark: true,
  bg: "#0e1013",
  fg: "#f2f3f5",
  muted: "#8b929c",
  accent: "#ff6a2b",
  good: "#3ddc97",
  bad: "#ff7a85",
}

export function renderTheme(dark: boolean): RenderTheme {
  return dark ? DARK : LIGHT
}
