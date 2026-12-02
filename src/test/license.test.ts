import { describe, expect, it, vi } from "vitest";
import {
  STATUS_CACHE_KEY,
  activateLicense,
  checkLicense,
  evaluateCached,
  getDeviceId,
  type StorageLike,
} from "@/lib/license/client";

function mem(): StorageLike {
  const m = new Map<string, string>();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v) };
}
const ok = (body: unknown) => vi.fn(async () => new Response(JSON.stringify(body), { status: 200 })) as unknown as typeof fetch;
const down = vi.fn(async () => {
  throw new Error("offline");
}) as unknown as typeof fetch;

describe("license client", () => {
  it("device id is stable and well-formed", async () => {
    const s = mem();
    const a = await getDeviceId(s);
    expect(a).toMatch(/^DEV-[0-9A-F]{16}$/);
    expect(await getDeviceId(s)).toBe(a);
  });
  it("caches server result and falls back to it offline", async () => {
    const s = mem();
    const body = { allowed: true, status: "trial", mode: "trial", plan: null, expiresAt: null, trialEndsAt: "2099-01-01T00:00:00.000Z" };
    expect((await checkLicense("DEV-A", { fetchImpl: ok(body), storage: s })).source).toBe("server");
    expect(s.getItem(STATUS_CACHE_KEY)).toBeTruthy();
    const r = await checkLicense("DEV-A", { fetchImpl: down, storage: s });
    expect(r).toMatchObject({ source: "cache", allowed: true });
  });
  it("offline cache respects known deadline and locked state", () => {
    const base = { allowed: true, status: "trial", mode: "trial", reason: null, plan: null, expiresAt: null, contact: { phone: "", email: "" } } as const;
    expect(evaluateCached({ ...base, trialEndsAt: "2020-01-01T00:00:00.000Z" })).toBe(false);
    expect(evaluateCached({ ...base, allowed: false, trialEndsAt: null })).toBe(false);
  });
  it("offline with no cache does not block", async () => {
    expect(await checkLicense("DEV-A", { fetchImpl: down, storage: mem() })).toEqual({ source: "offline-open", allowed: true });
  });
  it("activation surfaces server error and network failure", async () => {
    expect(await activateLicense("DEV-A", "k", { fetchImpl: ok({ ok: false, error: "bad" }) })).toEqual({ ok: false, error: "bad" });
    expect((await activateLicense("DEV-A", "k", { fetchImpl: down })).ok).toBe(false);
    expect(await activateLicense("DEV-A", "k", { fetchImpl: ok({ ok: true, status: "active", expiresAt: "x" }) })).toEqual({ ok: true, expiresAt: "x" });
  });
});

import { proxyLicense, UPSTREAM_BASE, UPSTREAM_ORIGIN } from "@/lib/license/proxy";

describe("license proxy", () => {
  const req = (body: unknown, method = "POST") =>
    new Request("https://ecu.afnes.com/api/license/check", method === "POST" ? { method, body: JSON.stringify(body) } : { method });
  it("forwards only whitelisted fields to upstream with the trusted Origin", async () => {
    const f = vi.fn(async () => new Response('{"allowed":true}', { status: 200 }));
    const res = await proxyLicense("check", req({ deviceId: "DEV-A", evil: "x" }), f as unknown as typeof fetch);
    expect(res.status).toBe(200);
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`${UPSTREAM_BASE}/api/public/license/check`);
    expect((init.headers as Record<string, string>)["origin"]).toBe(UPSTREAM_ORIGIN);
    expect(JSON.parse(init.body as string)).toEqual({ deviceId: "DEV-A" });
  });
  it("rejects unknown actions, bad methods, bad bodies; 502 when upstream is down", async () => {
    expect((await proxyLicense("other", req({}))).status).toBe(404);
    expect((await proxyLicense("check", req({}, "GET"))).status).toBe(405);
    expect((await proxyLicense("activate", req({ deviceId: "D" }))).status).toBe(400);
    expect((await proxyLicense("check", req({ deviceId: "D" }), down)).status).toBe(502);
  });
});
