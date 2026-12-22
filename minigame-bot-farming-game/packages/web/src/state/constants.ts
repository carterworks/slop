/** Mirrors PERSONAL_DEVICE_ID in the sim contract; kept local so the UI never imports sim runtime before it exists. */
export const PERSONAL_ID = "personal"

export const NAV_ITEMS = [
  { page: "overview", label: "Overview", icon: "grid" },
  { page: "play", label: "Your Phone", icon: "phone" },
  { page: "devices", label: "Devices", icon: "devices" },
  { page: "programs", label: "Programs", icon: "code" },
  { page: "store", label: "Store", icon: "store" },
] as const
