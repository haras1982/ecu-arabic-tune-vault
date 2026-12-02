// Server-side proxy to the central licensing backend. The browser only ever talks to
// same-origin /api/license/*, so no cross-origin (CORS) request is made from the client.
// Public endpoints only: no secrets are used or forwarded.

export const UPSTREAM_BASE = "https://project-port-pixel-harbor.lovable.app";
// Origin the upstream already accepts; sent server-side only.
export const UPSTREAM_ORIGIN = "https://afnes.com";
const UPSTREAM_TIMEOUT_MS = 8000;
const MAX_BODY_BYTES = 4096;

const ACTIONS = {
  check: { path: "/api/public/license/check", fields: ["deviceId"] },
  activate: { path: "/api/public/license/activate", fields: ["deviceId", "licenseKey"] },
} as const;

const JSON_HEADERS = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" };

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), { status, headers: JSON_HEADERS });
}

export async function proxyLicense(
  action: string,
  request: Request,
  fetchImpl: typeof fetch = fetch,
): Promise<Response> {
  if (!Object.hasOwn(ACTIONS, action)) return json({ error: "not_found" }, 404);
  const spec = ACTIONS[action as keyof typeof ACTIONS];
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) return json({ error: "payload_too_large" }, 413);
  let input: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(text);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error();
    input = parsed as Record<string, unknown>;
  } catch {
    return json({ error: "invalid_json" }, 400);
  }
  // Forward only the documented string fields (not an open relay).
  const body: Record<string, string> = {};
  for (const f of spec.fields) {
    if (typeof input[f] !== "string" || !input[f]) return json({ error: `missing_${f}` }, 400);
    body[f] = input[f] as string;
  }

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), UPSTREAM_TIMEOUT_MS);
  try {
    const up = await fetchImpl(`${UPSTREAM_BASE}${spec.path}`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: UPSTREAM_ORIGIN },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    // Pass through status and JSON body only.
    return new Response(await up.text(), { status: up.status, headers: JSON_HEADERS });
  } catch {
    return json({ error: "upstream_unavailable" }, 502);
  } finally {
    clearTimeout(timer);
  }
}
