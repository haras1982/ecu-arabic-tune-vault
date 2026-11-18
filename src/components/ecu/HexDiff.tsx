import { useMemo, useState } from "react";
import { Search } from "lucide-react";
import type { CompareRegion } from "@/services/ecuCompare";
import { Mono, inputCls } from "./ui";

const zoneCls: Record<CompareRegion["zone"], string> = {
  identity: "bg-navy/10 text-navy border-navy/30",
  calibration: "bg-primary/10 text-primary border-primary/30",
  unknown: "bg-muted text-muted-foreground border-border",
};

/** Browsable, searchable region list with hex old/new values and zone classification. */
export function HexDiff({ regions, regionCount }: { regions: CompareRegion[]; regionCount: number }) {
  const [q, setQ] = useState("");
  const [zone, setZone] = useState<"" | CompareRegion["zone"]>("");
  const filtered = useMemo(() => regions.filter((r) => {
    if (zone && r.zone !== zone) return false;
    if (!q.trim()) return true;
    const t = q.trim().toLowerCase().replace(/^0x/, "");
    return r.offset.toString(16).includes(t) || r.aHex.includes(t) || r.bHex.includes(t);
  }), [regions, q, zone]);
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="relative">
          <Search className="pointer-events-none absolute end-2 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input dir="ltr" className={inputCls + " ps-8 font-mono"} placeholder="بحث بالإزاحة أو hex…" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <select dir="rtl" className={inputCls + " max-w-[180px]"} value={zone} onChange={(e) => setZone(e.target.value as CompareRegion["zone"] | "")}>
          <option value="">كل المناطق</option>
          <option value="identity">الهوية</option>
          <option value="calibration">المعايرة</option>
          <option value="unknown">غير معرّفة</option>
        </select>
        <span className="text-xs text-muted-foreground">عرض {filtered.length} من {regionCount}</span>
      </div>
      <div className="max-h-[28rem] overflow-auto rounded-lg border border-border">
        <table className="w-full text-start text-xs">
          <thead className="sticky top-0 bg-muted text-muted-foreground"><tr>{["الإزاحة", "الطول", "المنطقة", "A (hex)", "B (hex)"].map((h) => <th key={h} className="p-2 text-start font-semibold">{h}</th>)}</tr></thead>
          <tbody>
            {filtered.map((r) => (
              <tr key={r.offset} className="border-t border-border align-top">
                <td className="p-2"><Mono className="font-semibold">0x{r.offset.toString(16).toUpperCase()}</Mono></td>
                <td className="p-2"><Mono>{r.length}</Mono></td>
                <td className="p-2"><span className={"inline-block rounded-full border px-2 py-0.5 " + zoneCls[r.zone]}>{r.zoneLabel}</span></td>
                <td className="max-w-[16rem] p-2"><Mono className="break-all">{r.aHex.replace(/(..)/g, "$1 ").trim().slice(0, 71)}{r.aHex.length > 48 ? "…" : ""}</Mono></td>
                <td className="max-w-[16rem] p-2"><Mono className="break-all">{r.bHex.replace(/(..)/g, "$1 ").trim().slice(0, 71)}{r.bHex.length > 48 ? "…" : ""}</Mono></td>
              </tr>
            ))}
            {filtered.length === 0 && <tr><td colSpan={5} className="p-6 text-center text-muted-foreground">لا توجد نتائج</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
