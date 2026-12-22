export type IconName =
  | "grid"
  | "phone"
  | "devices"
  | "code"
  | "store"
  | "settings"
  | "sun"
  | "moon"
  | "volume"
  | "mute"
  | "close"
  | "plus"
  | "alert"
  | "check"
  | "spark"
  | "bot"
  | "power"
  | "trash"
  | "copy"
  | "download"
  | "upload"
  | "refresh"
  | "chevron"
  | "back"
  | "forward"
  | "lock"
  | "bell"
  | "puzzle"
  | "dots"
  | "search"
  | "mail"

const PATHS: Record<IconName, string> = {
  grid: "M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z",
  phone: "M8 3h8a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM11 18h2",
  devices: "M3 5h13v9H3zM18 9h3v11h-8v-2M3 17h13",
  code: "M9 7l-5 5 5 5M15 7l5 5-5 5",
  store: "M4 9h16l-1.5 10h-13zM8 9V7a4 4 0 0 1 8 0v2",
  settings:
    "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19 12a7 7 0 0 0-.1-1l2-1.5-2-3.4-2.3 1a7 7 0 0 0-1.7-1L14.6 3h-5.2l-.3 3.1a7 7 0 0 0-1.7 1l-2.3-1-2 3.4L5 11a7 7 0 0 0 0 2l-2 1.5 2 3.4 2.3-1a7 7 0 0 0 1.7 1l.3 3.1h5.2l.3-3.1a7 7 0 0 0 1.7-1l2.3 1 2-3.4-2-1.5a7 7 0 0 0 .1-1z",
  sun: "M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10zM12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4",
  moon: "M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z",
  volume: "M4 9v6h4l5 4V5L8 9zM17 8a5 5 0 0 1 0 8M19.5 5.5a9 9 0 0 1 0 13",
  mute: "M4 9v6h4l5 4V5L8 9zM17 9l5 6M22 9l-5 6",
  close: "M6 6l12 12M18 6L6 18",
  plus: "M12 5v14M5 12h14",
  alert: "M12 3l10 18H2zM12 9v5M12 18h.01",
  check: "M4 12l5 5L20 6",
  spark: "M12 3l2 6 6 2-6 2-2 6-2-6-6-2 6-2z",
  bot: "M7 8h10a3 3 0 0 1 3 3v5a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3v-5a3 3 0 0 1 3-3zM12 4v4M9 13h.01M15 13h.01M9 16h6",
  power: "M12 3v9M6.3 6.3a8 8 0 1 0 11.4 0",
  trash: "M4 7h16M9 7V5h6v2M6 7l1 13h10l1-13",
  copy: "M9 9h10v12H9zM5 15V3h10",
  download: "M12 3v12M7 11l5 5 5-5M4 21h16",
  upload: "M12 21V9M7 13l5-5 5 5M4 3h16",
  refresh: "M20 12a8 8 0 1 1-2.3-5.6M20 4v5h-5",
  chevron: "M9 6l6 6-6 6",
  back: "M15 5l-7 7 7 7",
  forward: "M9 5l7 7-7 7",
  lock: "M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3",
  bell: "M18 16H6l1.4-2.2V9a4.6 4.6 0 0 1 9.2 0v4.8zM10 19a2.2 2.2 0 0 0 4 0",
  puzzle:
    "M10 4a2 2 0 1 1 4 0v1.5h3a1 1 0 0 1 1 1V10a2 2 0 1 0 0 4v3.5a1 1 0 0 1-1 1h-3a2 2 0 1 1-4 0H7a1 1 0 0 1-1-1V14a2 2 0 1 0 0-4V6.5a1 1 0 0 1 1-1h3z",
  dots: "M12 6h.01M12 12h.01M12 18h.01",
  search: "M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM16.2 16.2L21 21",
  mail: "M3.5 6h17v12h-17zM4 6.6 12 13l8-6.4",
}

export function Icon(props: { name: IconName; size?: number }) {
  return (
    <svg
      width={props.size ?? 18}
      height={props.size ?? 18}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.7"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path d={PATHS[props.name]} />
    </svg>
  )
}
