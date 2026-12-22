const two = (n: number) => String(n).padStart(2, "0");

export function clock(seconds: number): string {
  const s = Math.floor(seconds);
  return `${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`;
}

// The game counts in frames, 60 to the second, and shows seconds to two places.
export const frames = (n: number) => `${(n / 60).toFixed(2)} s`;

export const percent = (part: number, whole: number) => `${whole ? ((100 * part) / whole).toFixed(1) : "0.0"}%`;
