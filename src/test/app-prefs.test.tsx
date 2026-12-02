import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { PinGate } from "@/components/license/PinGate";
import { PinCard, WorkshopNameCard, describeStatus } from "@/components/settings/AccountSections";
import {
  DEFAULT_WORKSHOP_NAME,
  PIN_KEY,
  WORKSHOP_NAME_KEY,
  clearPin,
  getWorkshopName,
  hasPin,
  isLocked,
  lockApp,
  setPin,
  setWorkshopName,
  unlockApp,
  verifyPin,
} from "@/lib/app/prefs";

beforeEach(() => {
  localStorage.clear();
  clearPin();
});

describe("workshop name", () => {
  it("defaults, saves, trims and resets", () => {
    expect(getWorkshopName()).toBe(DEFAULT_WORKSHOP_NAME);
    setWorkshopName("  مركز تونس لتعديل المحركات ");
    expect(getWorkshopName()).toBe("مركز تونس لتعديل المحركات");
    expect(localStorage.getItem(WORKSHOP_NAME_KEY)).toBe("مركز تونس لتعديل المحركات");
    setWorkshopName("");
    expect(getWorkshopName()).toBe(DEFAULT_WORKSHOP_NAME);
  });
  it("settings card updates the displayed name immediately", () => {
    render(<WorkshopNameCard />);
    fireEvent.change(screen.getByLabelText("اسم البرنامج أو الورشة"), {
      target: { value: "ورشة النور" },
    });
    fireEvent.click(screen.getByText("حفظ الاسم"));
    expect(getWorkshopName()).toBe("ورشة النور");
  });
});

describe("PIN", () => {
  it("stores only a salted hash and verifies", async () => {
    await setPin("4821");
    const raw = localStorage.getItem(PIN_KEY)!;
    expect(raw).not.toContain("4821");
    expect(hasPin()).toBe(true);
    expect(await verifyPin("4821")).toBe(true);
    expect(await verifyPin("1111")).toBe(false);
    expect(await verifyPin("abcd")).toBe(false);
    await expect(setPin("12")).rejects.toThrow();
  });
  it("lock only works with a PIN; unlock needs the right PIN; disabling clears the lock", async () => {
    expect(lockApp()).toBe(false);
    await setPin("1234");
    expect(lockApp()).toBe(true);
    expect(isLocked()).toBe(true);
    expect(await unlockApp("0000")).toBe(false);
    expect(isLocked()).toBe(true);
    expect(await unlockApp("1234")).toBe(true);
    lockApp();
    clearPin();
    expect(isLocked()).toBe(false);
  });
  it("PinGate shows the lock screen, hides content, and opens with the right PIN", async () => {
    await setPin("2468");
    render(
      <PinGate>
        <div>المحتوى السري</div>
      </PinGate>,
    );
    act(() => void lockApp());
    const input = await screen.findByLabelText("الرمز السري");
    expect(screen.getByText("المحتوى السري").closest("[inert]")).not.toBeNull();
    fireEvent.change(input, { target: { value: "0000" } });
    fireEvent.click(screen.getByText("فتح"));
    expect(await screen.findByText("الرمز السري غير صحيح.")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("الرمز السري"), { target: { value: "2468" } });
    fireEvent.click(screen.getByText("فتح"));
    await waitFor(() => expect(screen.queryByLabelText("الرمز السري")).toBeNull());
    expect(screen.getByText("المحتوى السري").closest("[inert]")).toBeNull();
  });
  it("PinCard enables a PIN with confirmation", async () => {
    render(<PinCard />);
    fireEvent.click(screen.getByText("تفعيل الرمز السري"));
    fireEvent.change(screen.getByLabelText("الرمز الجديد (4–8 أرقام)"), {
      target: { value: "5555" },
    });
    fireEvent.change(screen.getByLabelText("تأكيد الرمز الجديد"), { target: { value: "5556" } });
    fireEvent.click(screen.getByText("حفظ"));
    expect(await screen.findByText("الرمزان غير متطابقين.")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("تأكيد الرمز الجديد"), { target: { value: "5555" } });
    fireEvent.click(screen.getByText("حفظ"));
    await waitFor(() => expect(hasPin()).toBe(true));
  });
});

describe("license status label", () => {
  const base = {
    allowed: true,
    mode: "licensed",
    reason: null,
    contact: { phone: "", email: "" },
  } as const;
  it("maps trial and plans", () => {
    expect(describeStatus(null).label).toBe("غير معروفة");
    expect(
      describeStatus({
        ...base,
        status: "trial",
        mode: "trial",
        plan: null,
        expiresAt: null,
        trialEndsAt: "2026-12-05T00:00:00.000Z",
      }).label,
    ).toBe("فترة تجريبية");
    const mk = (plan: "monthly" | "annual" | "lifetime") =>
      describeStatus({ ...base, status: "active", plan, expiresAt: null, trialEndsAt: null }).label;
    expect(mk("monthly")).toBe("مرخّص — شهري");
    expect(mk("annual")).toBe("مرخّص — سنوي");
    expect(mk("lifetime")).toBe("مرخّص — مدى الحياة");
  });
});
