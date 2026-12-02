/**
 * Trial mode is inspect-only: processing/merging and BIN download stop at the activation dialog.
 * After a successful activation the restriction lifts immediately and a success dialog offers Install App.
 */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRouter,
} from "@tanstack/react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LicenseGate } from "@/components/license/LicenseGate";
import { EcuProvider } from "@/lib/ecu/store";
import { Route as ProcessorRoute } from "@/routes/processor";
import { buildTestBinary, sha256Hex } from "@/services/ecuProcessingEngine";

// The transfer engine itself is covered by ecu-transfer.test.ts. Here we only need an *allowed*
// decision so the generate/download buttons appear and the licence gate can be exercised.
vi.mock("@/services/ecuProcessingEngine", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/services/ecuProcessingEngine")>();
  return {
    ...real,
    evaluateTransfer: vi.fn(
      async (
        _i: Uint8Array,
        _o: Uint8Array,
        mod: Uint8Array,
        _r: unknown,
        _e: unknown,
        profiles: unknown[],
      ) => ({
        allowed: true,
        mode: "copy",
        checks: [],
        profile: profiles[0],
        output: {
          data: mod,
          sha256: "0".repeat(64),
          bytesFromModified: 0,
          changedOffsets: [],
          checksumsWritten: [],
          identicalToLibraryModified: true,
        },
      }),
    ),
  };
});
import { ecuStorageService, seedDatabase } from "@/services/ecuStorageService";
import type { BinFileMeta, ProcessingProfile, SoftwareRecord } from "@/services/ecuTypes";

const Page = ProcessorRoute.options.component as () => React.JSX.Element;
const SW = "1037542891";
const ECU = "EDC17C57";
const KB = 1024;
const CONTACT = { phone: "0770184675", email: "mondolin18@gmail.com" };

const trialInfo = {
  allowed: true,
  status: "trial",
  mode: "trial",
  plan: null,
  expiresAt: null,
  trialEndsAt: "2099-01-01T00:00:00.000Z",
  reason: null,
  contact: CONTACT,
};
const activeInfo = {
  ...trialInfo,
  status: "active",
  mode: "licensed",
  plan: "monthly",
  expiresAt: "2099-12-31T00:00:00.000Z",
  trialEndsAt: null,
};

let licensed = false;
const fetchMock = vi.fn(async (url: string) => {
  if (String(url).endsWith("/activate"))
    return new Response(JSON.stringify(licensed_after_activate()), { status: 200 });
  return new Response(JSON.stringify(licensed ? activeInfo : trialInfo), { status: 200 });
});
function licensed_after_activate() {
  licensed = true;
  return { ok: true, status: "active", plan: "monthly", expiresAt: activeInfo.expiresAt };
}

const meta = async (name: string, data: Uint8Array): Promise<BinFileMeta> => ({
  fileName: name,
  sizeBytes: data.length,
  sha256: await sha256Hex(data),
  uploadedAt: "2026-01-01T00:00:00.000Z",
  hasData: true,
});

async function seed() {
  localStorage.clear();
  const original = buildTestBinary(ECU, SW, 64 * KB);
  const modified = new Uint8Array(original);
  modified.fill(0xaa, 0x1000, 0x1100);
  const profile: ProcessingProfile = {
    id: "prof-t",
    name: "trial test profile",
    ecuTypeId: "ecu-1",
    softwareNumbers: [SW],
    source: "synthetic test definition",
    calibrationRegions: [{ id: "c1", label: "maps", start: 0x1000, end: 0x1100 }],
    identityRegions: [],
    checksumRules: [],
    notes: "",
    createdAt: "",
    updatedAt: "",
  };
  const id = "sw-trial-1";
  const db = {
    ...seedDatabase(),
    profiles: [profile],
    software: [
      {
        id,
        softwareNumber: SW,
        contentSoftwareNumbers: [SW],
        ecuTypeId: "ecu-1",
        notes: "",
        createdAt: "2026-01-01T00:00:00.000Z",
        original: { ...(await meta("ori.bin", original)), immutable: true },
        modified: { ...(await meta("mod.bin", modified)), tag: "Stage 1" },
      } as SoftwareRecord,
    ],
  };
  ecuStorageService.putBlob(`${id}:original`, original);
  ecuStorageService.putBlob(`${id}:modified`, modified);
  localStorage.setItem("ecu-master-lab-db-v1", JSON.stringify(db));
}

async function openAllowedInspection() {
  const root = createRootRoute({
    component: () => (
      <LicenseGate>
        <EcuProvider>
          <Page />
        </EcuProvider>
      </LicenseGate>
    ),
  });
  const router = createRouter({
    routeTree: root,
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  render(<RouterProvider router={router} />);
  fireEvent.change(await screen.findByDisplayValue("4096"), { target: { value: "64" } });
  fireEvent.click(screen.getByText("فحص مباشر"));
  return screen.findByText("توليد الملف الناتج", {}, { timeout: 8000 });
}

beforeEach(() => {
  licensed = false;
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
  URL.createObjectURL = vi.fn(() => "blob:x");
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => vi.unstubAllGlobals());

describe("trial restrictions", () => {
  it("blocks generate with the activation dialog; activation lifts it and shows the success dialog + Install App", async () => {
    await seed();
    const generateBtn = await openAllowedInspection();
    await waitFor(() => expect(screen.getByTestId("trial-note")).toBeTruthy());

    fireEvent.click(generateBtn);
    const dlg = await screen.findByTestId("activation-dialog");
    expect(dlg.textContent).toContain("الدمج وتحميل الملفات متاح فقط في النسخة المرخصة");
    expect(dlg.textContent).toContain("DEV-");
    expect(dlg.textContent).toContain(CONTACT.phone);
    expect(dlg.textContent).toContain(CONTACT.email);
    // Stopped immediately: nothing generated, no download button.
    expect(screen.queryByTestId("download-output")).toBeNull();
    expect(screen.getByText("توليد الملف الناتج")).toBeTruthy();

    fireEvent.change(screen.getByLabelText("كود التفعيل"), {
      target: { value: "ecu-aaaa-bbbb-cccc-dddd" },
    });
    fireEvent.click(screen.getByText("تفعيل الآن"));

    const ok = await screen.findByTestId("activation-success", {}, { timeout: 5000 });
    expect(ok.textContent).toContain("تم تفعيل الترخيص بنجاح");
    expect(ok.textContent).toContain("تثبيت البرنامج على هذا الجهاز (Install App)");
    fireEvent.click(screen.getByText("متابعة"));
    await waitFor(() => expect(screen.queryByTestId("activation-success")).toBeNull());

    // Restriction is lifted without reloading: generate works, then download is offered.
    await waitFor(() => expect(screen.queryByTestId("trial-note")).toBeNull());
    fireEvent.click(screen.getByText("توليد الملف الناتج"));
    expect(await screen.findByTestId("download-output")).toBeTruthy();
    expect(screen.queryByTestId("activation-dialog")).toBeNull();
  }, 30000);
});
