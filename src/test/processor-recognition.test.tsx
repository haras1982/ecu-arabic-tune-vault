/**
 * Processor page: recognition (green "تم التعرف على الملف" card) is separate from processing status.
 * Uses the page's own synthetic generator ("فحص مباشر"), so no file upload is involved.
 */
import { describe, expect, it } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRouter,
} from "@tanstack/react-router";
import { EcuProvider } from "@/lib/ecu/store";
import { Route as ProcessorRoute } from "@/routes/processor";
import { ecuStorageService, seedDatabase } from "@/services/ecuStorageService";
import { buildTestBinary, sha256Hex } from "@/services/ecuProcessingEngine";
import type { BinFileMeta, SoftwareRecord } from "@/services/ecuTypes";

const Page = ProcessorRoute.options.component as () => React.JSX.Element;
const KB = 1024;
const SW = "1037542891";
const ECU = "EDC17C57"; // seed type ecu-1
/** Exactly what the page generates with ECU=EDC17C57, SW=1037542891, 64 KB. */
const generated = () => buildTestBinary(ECU, SW, 64 * KB);

const meta = async (name: string, data: Uint8Array): Promise<BinFileMeta> => ({
  fileName: name,
  sizeBytes: data.length,
  sha256: await sha256Hex(data),
  uploadedAt: "2026-01-01T00:00:00.000Z",
  hasData: true,
});

let n = 0;
async function seed(opts: { original: Uint8Array; withBlobs: boolean; brand?: string } | null) {
  localStorage.clear();
  const db = { ...seedDatabase(), software: [] as SoftwareRecord[], profiles: [] };
  if (opts) {
    const id = `sw-test-${++n}`;
    const modified = new Uint8Array(opts.original);
    modified.fill(0xaa, 0x1000, 0x1100);
    db.software.push({
      id,
      softwareNumber: SW,
      contentSoftwareNumbers: [SW],
      ...(opts.brand ? { brand: opts.brand } : {}),
      ecuTypeId: "ecu-1",
      notes: "",
      createdAt: "2026-01-01T00:00:00.000Z",
      original: { ...(await meta("ori.bin", opts.original)), immutable: true },
      modified: { ...(await meta("mod.bin", modified)), tag: "Stage 1" },
    });
    if (opts.withBlobs) {
      ecuStorageService.putBlob(`${id}:original`, opts.original);
      ecuStorageService.putBlob(`${id}:modified`, modified);
    }
  }
  localStorage.setItem("ecu-master-lab-db-v1", JSON.stringify(db));
}

async function analyseGenerated() {
  const root = createRootRoute({
    component: () => (
      <EcuProvider>
        <Page />
      </EcuProvider>
    ),
  });
  const router = createRouter({
    routeTree: root,
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  render(<RouterProvider router={router} />);
  const size = await screen.findByDisplayValue("4096");
  fireEvent.change(size, { target: { value: "64" } });
  fireEvent.change(screen.getByDisplayValue("1037542891"), { target: { value: SW } });
  fireEvent.click(screen.getByText("فحص مباشر"));
  await screen.findByText("نتيجة الفحص الثنائي", {}, { timeout: 5000 });
}

const noRejectedLabel = () => {
  expect(document.body.textContent).not.toMatch(/المعالجة مرفوضة|مرفوض/);
};

describe("processor: recognition separate from processing", () => {
  it("recognised with a different SHA-256: green card + processing status with the reason", async () => {
    const other = generated();
    other[0x3000] = 0x12; // same software number, different bytes
    await seed({ original: other, withBlobs: false, brand: "volkswagen" });
    await analyseGenerated();

    const card = await screen.findByTestId("recognition-card");
    const q = within(card);
    expect(q.getByText("تم التعرف على الملف")).toBeTruthy();
    expect(q.getByTestId("rec-sw").textContent).toBe(SW);
    expect(q.getByTestId("rec-ecu").textContent).toBe(ECU);
    expect(q.getByTestId("rec-brand").textContent).toBe("Volkswagen");
    const href = q.getByText("فتح السجل في المكتبة").closest("a")?.getAttribute("href") ?? "";
    expect(href.startsWith("/library")).toBe(true);
    expect(decodeURIComponent(href)).toContain(SW);

    const proc = screen.getByTestId("processing-card");
    expect(proc.textContent).toContain("حالة المعالجة: غير متاحة حالياً");
    expect(proc.textContent).toContain("ليس النسخة المرجعية المحفوظة");
    // Recognition comes first in the page.
    expect(card.compareDocumentPosition(proc) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    noRejectedLabel();
  });

  it("recognised without a processing profile: still recognised; processing explains the missing profile", async () => {
    await seed({ original: generated(), withBlobs: true });
    await analyseGenerated();

    const card = await screen.findByTestId("recognition-card");
    expect(within(card).getByTestId("rec-sw").textContent).toBe(SW);
    expect(within(card).getByTestId("rec-brand").textContent).toBe("غير محددة");
    const proc = await screen.findByTestId("processing-card");
    await waitFor(() => expect(proc.textContent).toContain("لا توجد قاعدة معالجة"));
    expect(proc.textContent).toContain("حالة المعالجة: غير متاحة حالياً");
    expect(screen.queryByText("توليد الملف الناتج")).toBeNull();
    noRejectedLabel();
  });

  it("number not registered: no recognition card; current message stays", async () => {
    await seed(null);
    await analyseGenerated();

    expect(await screen.findByText("لم يتم العثور على سوفت وير مسجل بهذا الرقم.")).toBeTruthy();
    expect(screen.queryByTestId("recognition-card")).toBeNull();
    expect(screen.queryByTestId("processing-card")).toBeNull();
    expect(screen.getByText("إضافة هذا السوفت وير إلى المكتبة الآن")).toBeTruthy();
  });
});
