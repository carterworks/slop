import type { Save } from "./types";

export const spaced = (name: string) => name.replace(/([a-z])([A-Z])/g, "$1 $2");

export function played(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}m`;
}

export const level = (save: Save) => Math.floor(save.level);
