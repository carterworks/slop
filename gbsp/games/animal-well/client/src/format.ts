export function clock(seconds: number): string {
  const two = (n: number) => String(Math.floor(n)).padStart(2, "0");
  return `${Math.floor(seconds / 3600)}:${two((seconds / 60) % 60)}:${two(seconds % 60)}`;
}

// The game's slot list shows its own local wall-clock stamp as written, with no zone to convert from.
export const gameDate = (savedAt: string) => savedAt.replace("T", " ").replaceAll("-", "/");
