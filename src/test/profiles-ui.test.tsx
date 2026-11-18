import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { EcuProvider } from "@/lib/ecu/store";
import { Route } from "@/routes/profiles";

const Page = Route.options.component as () => React.JSX.Element;

describe("processing rules UI (no code changes needed to add rules)", () => {
  it("creates a complete profile from the form and persists it", async () => {
    localStorage.clear();
    render(
      <EcuProvider>
        <Page />
      </EcuProvider>,
    );
    expect(await screen.findByText(/لا توجد قواعد معالجة بعد/)).toBeTruthy();
    fireEvent.click(screen.getByText("ملف قواعد جديد"));
    const dialog = screen
      .getByText("ملف قواعد جديد", { selector: "h2" })
      .closest("div")!.parentElement!;
    const q = within(dialog);
    fireEvent.change(q.getByPlaceholderText("EDC16C39 — 1037xxxxxx"), {
      target: { value: "Client EDC17C57" },
    });
    fireEvent.change(q.getByPlaceholderText("1037383736, 1037394520"), {
      target: { value: "1037542891" },
    });
    fireEvent.change(
      q.getAllByRole("textbox").find((el) => el.closest("label")?.textContent?.includes("مصدر"))!,
      { target: { value: "Map pack v1" } },
    );
    fireEvent.click(q.getAllByText("إضافة")[0]!);
    fireEvent.change(q.getByPlaceholderText("الاسم"), { target: { value: "Injection map" } });
    fireEvent.change(q.getByPlaceholderText("start 0x"), { target: { value: "0x4000" } });
    fireEvent.change(q.getByPlaceholderText("end 0x"), { target: { value: "0x5000" } });
    fireEvent.click(q.getAllByText("إضافة")[2]!);
    const nameInputs = q.getAllByPlaceholderText("الاسم");
    fireEvent.change(nameInputs[nameInputs.length - 1]!, { target: { value: "Main CRC" } });
    fireEvent.change(q.getByPlaceholderText("store offset 0x"), { target: { value: "0x3FFFF0" } });
    fireEvent.change(q.getByPlaceholderText("0x0-0x8000, 0x10000-0x20000"), {
      target: { value: "0x0-0x3FFFF0" },
    });
    fireEvent.click(q.getByText("حفظ"));
    expect(await screen.findByText("Client EDC17C57")).toBeTruthy();
    expect(screen.getByText("مكتمل بنيوياً")).toBeTruthy();
    const saved = JSON.parse(localStorage.getItem("ecu-master-lab-db-v1")!);
    expect(saved.profiles[0]).toMatchObject({
      name: "Client EDC17C57",
      softwareNumbers: ["1037542891"],
      calibrationRegions: [{ start: 0x4000, end: 0x5000 }],
      checksumRules: [{ algorithm: "crc32", storeOffset: 0x3ffff0 }],
    });
  });
});
