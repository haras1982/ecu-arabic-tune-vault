export const toHex = (n: number) => "0x" + n.toString(16).toUpperCase();
/** Accepts "0x1F00", "1F00" (hex). Returns NaN when invalid. */
export function parseHex(v: string): number {
  const t = v.trim().replace(/^0x/i, "");
  return /^[0-9a-f]+$/i.test(t) ? parseInt(t, 16) : NaN;
}
/** "0x100-0x200, 0x400-0x480" → ranges (end exclusive). */
export function parseRanges(v: string): { start: number; end: number }[] {
  return v
    .split(/[,;\n]+/)
    .map((x) => x.trim())
    .filter(Boolean)
    .map((x) => {
      const [a, b] = x.split(/\s*[-–]\s*/);
      return { start: parseHex(a ?? ""), end: parseHex(b ?? "") };
    });
}
export const fmtRanges = (r: { start: number; end: number }[]) =>
  r.map((x) => `${toHex(x.start)}-${toHex(x.end)}`).join(", ");
