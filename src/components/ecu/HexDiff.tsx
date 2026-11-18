import { useMemo, useRef, useState } from "react";
import { Search } from "lucide-react";
import type { CompareRegion, MultiRegion } from "@/services/ecuCompare";
import { Mono, inputCls } from "./ui";

const zoneCls: Record<CompareRegion["zone"] | MultiRegion["zone"], string> = {
  identity: "bg-navy/10 text-navy border-navy/30",
  calibration: "bg-primary/10 text-primary border-primary/30",
  unknown: "bg-muted text-muted-foreground border-border",
};

/** Browsable, searchable region list with hex old/new values and zone classification. */
export function HexDiff({
  regions,
  regionCount,
}: {
  regions: CompareRegion[];
  regionCount: number;
}) {
  const [q, setQ] = useState("");
  const [zone, setZone] = useState<"" | CompareRegion["zone"]>("");
  const filtered = useMemo(
    () =>
      regions.filter((r) => {
        if (zone && r.zone !== zone) return false;
        if (!q.trim()) return true;
        const t = q.trim().toLowerCase().replace(/^0x/, "");
        return r.offset.toString(16).includes(t) || r.aHex.includes(t) || r.bHex.includes(t);
      }),
    [regions, q, zone],
  );
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="relative">
          <Search className="pointer-events-none absolute end-2 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input
            dir="ltr"
            className={inputCls + " ps-8 font-mono"}
            placeholder="بحث بالإزاحة أو hex…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
        <select
          dir="rtl"
          className={inputCls + " max-w-[180px]"}
          value={zone}
          onChange={(e) => setZone(e.target.value as CompareRegion["zone"] | "")}
        >
          <option value="">كل المناطق</option>
          <option value="identity">الهوية</option>
          <option value="calibration">المعايرة</option>
          <option value="unknown">غير معرّفة</option>
        </select>
        <span className="text-xs text-muted-foreground">
          عرض {filtered.length} من {regionCount}
        </span>
      </div>
      <div className="max-h-[28rem] overflow-auto rounded-lg border border-border">
        <table className="w-full text-start text-xs">
          <thead className="sticky top-0 bg-muted text-muted-foreground">
            <tr>
              {["الإزاحة", "الطول", "المنطقة", "A (hex)", "B (hex)"].map((h) => (
                <th key={h} className="p-2 text-start font-semibold">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {filtered.map((r) => (
              <tr key={r.offset} className="border-t border-border align-top">
                <td className="p-2">
                  <Mono className="font-semibold">0x{r.offset.toString(16).toUpperCase()}</Mono>
                </td>
                <td className="p-2">
                  <Mono>{r.length}</Mono>
                </td>
                <td className="p-2">
                  <span
                    className={"inline-block rounded-full border px-2 py-0.5 " + zoneCls[r.zone]}
                  >
                    {r.zoneLabel}
                  </span>
                </td>
                <td className="max-w-[16rem] p-2">
                  <Mono className="break-all">
                    {r.aHex.replace(/(..)/g, "$1 ").trim().slice(0, 71)}
                    {r.aHex.length > 48 ? "…" : ""}
                  </Mono>
                </td>
                <td className="max-w-[16rem] p-2">
                  <Mono className="break-all">
                    {r.bHex.replace(/(..)/g, "$1 ").trim().slice(0, 71)}
                    {r.bHex.length > 48 ? "…" : ""}
                  </Mono>
                </td>
              </tr>
            ))}
            {filtered.length === 0 && (
              <tr>
                <td colSpan={5} className="p-6 text-center text-muted-foreground">
                  لا توجد نتائج
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Multi-file hex diff with search + go-to-address                     */
/* ------------------------------------------------------------------ */

const spaced = (h: string) => h.replace(/(..)/g, "$1 ").trim();

/** Parses "0x1A2B", "1a2b" or decimal-looking hex into an offset; null when invalid. */
export function parseAddress(v: string): number | null {
  const t = v.trim().replace(/^0x/i, "");
  if (!/^[0-9a-f]{1,8}$/i.test(t)) return null;
  const n = parseInt(t, 16);
  return Number.isSafeInteger(n) ? n : null;
}

/** Returns the index of the region containing `addr`, else the first region after it, else -1. */
export function locateRegion(regions: { offset: number; length: number }[], addr: number): number {
  const inside = regions.findIndex((r) => addr >= r.offset && addr < r.offset + r.length);
  if (inside >= 0) return inside;
  return regions.findIndex((r) => r.offset > addr);
}

export function MultiHexDiff({
  regions,
  regionCount,
  fileLetters,
}: {
  regions: MultiRegion[];
  regionCount: number;
  fileLetters: string[];
}) {
  const [q, setQ] = useState("");
  const [zone, setZone] = useState<"" | MultiRegion["zone"]>("");
  const [goto, setGoto] = useState("");
  const [msg, setMsg] = useState("");
  const [hl, setHl] = useState<number | null>(null);
  const rowRefs = useRef<Map<number, HTMLTableRowElement>>(new Map());
  const filtered = useMemo(
    () =>
      regions.filter((r) => {
        if (zone && r.zone !== zone) return false;
        if (!q.trim()) return true;
        const t = q.trim().toLowerCase().replace(/^0x/, "").replace(/\s+/g, "");
        return r.offset.toString(16).includes(t) || r.values.some((v) => v.includes(t));
      }),
    [regions, q, zone],
  );
  const go = () => {
    const addr = parseAddress(goto);
    if (addr === null) {
      setMsg("عنوان غير صالح — أدخل قيمة hex مثل 0x2045AA");
      return;
    }
    const idx = locateRegion(regions, addr);
    if (idx < 0) {
      setHl(null);
      setMsg(
        `لا توجد منطقة اختلاف عند 0x${addr.toString(16).toUpperCase()} ولا بعده ضمن المناطق المعروضة.`,
      );
      return;
    }
    const r = regions[idx]!;
    setQ("");
    setZone("");
    setHl(r.offset);
    const inside = addr >= r.offset && addr < r.offset + r.length;
    setMsg(
      inside
        ? `العنوان 0x${addr.toString(16).toUpperCase()} يقع داخل منطقة اختلاف تبدأ عند 0x${r.offset.toString(16).toUpperCase()}.`
        : `لا اختلاف عند 0x${addr.toString(16).toUpperCase()}؛ أقرب منطقة تالية عند 0x${r.offset.toString(16).toUpperCase()}.`,
    );
    setTimeout(() => rowRefs.current.get(r.offset)?.scrollIntoView({ block: "center" }), 0);
  };
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="relative">
          <Search className="pointer-events-none absolute end-2 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input
            dir="ltr"
            aria-label="بحث"
            className={inputCls + " ps-8 font-mono"}
            placeholder="بحث بالإزاحة أو hex…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
        <input
          dir="ltr"
          aria-label="انتقال إلى عنوان"
          className={inputCls + " max-w-[160px] font-mono"}
          placeholder="انتقال إلى 0x…"
          value={goto}
          onChange={(e) => setGoto(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") go();
          }}
        />
        <button type="button" className={inputCls + " max-w-[80px] cursor-pointer"} onClick={go}>
          انتقال
        </button>
        <select
          dir="rtl"
          aria-label="تصفية المنطقة"
          className={inputCls + " max-w-[180px]"}
          value={zone}
          onChange={(e) => setZone(e.target.value as MultiRegion["zone"] | "")}
        >
          <option value="">كل المناطق</option>
          <option value="identity">الهوية</option>
          <option value="calibration">المعايرة</option>
          <option value="unknown">غير معرّفة</option>
        </select>
        <span className="text-xs text-muted-foreground">
          عرض {filtered.length} من {regionCount}
        </span>
      </div>
      {msg && (
        <p role="status" className="mb-2 text-xs text-muted-foreground">
          {msg}
        </p>
      )}
      <div className="max-h-[28rem] overflow-auto rounded-lg border border-border">
        <table className="w-full text-start text-xs">
          <thead className="sticky top-0 bg-muted text-muted-foreground">
            <tr>
              {["الإزاحة", "الطول", "المنطقة", ...fileLetters.map((l) => `${l} (hex)`)].map((h) => (
                <th key={h} className="p-2 text-start font-semibold">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {filtered.map((r) => (
              <tr
                key={r.offset}
                ref={(el) => {
                  if (el) rowRefs.current.set(r.offset, el);
                  else rowRefs.current.delete(r.offset);
                }}
                data-offset={r.offset}
                className={
                  "border-t border-border align-top " + (hl === r.offset ? "bg-primary/10" : "")
                }
              >
                <td className="p-2">
                  <Mono className="font-semibold">0x{r.offset.toString(16).toUpperCase()}</Mono>
                </td>
                <td className="p-2">
                  <Mono>{r.length}</Mono>
                </td>
                <td className="p-2">
                  <span
                    className={"inline-block rounded-full border px-2 py-0.5 " + zoneCls[r.zone]}
                  >
                    {r.zoneLabel}
                  </span>
                </td>
                {r.values.map((v, i) => (
                  <td key={i} className="max-w-[14rem] p-2">
                    <Mono
                      className={
                        "break-all " + (r.differing.includes(i) ? "font-semibold text-primary" : "")
                      }
                    >
                      {spaced(v).slice(0, 71)}
                      {r.length > 24 ? "…" : ""}
                    </Mono>
                  </td>
                ))}
              </tr>
            ))}
            {filtered.length === 0 && (
              <tr>
                <td
                  colSpan={3 + fileLetters.length}
                  className="p-6 text-center text-muted-foreground"
                >
                  لا توجد نتائج
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
