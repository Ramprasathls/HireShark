export type Env = Record<string, string | undefined>;

export function json(data: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", ...headers },
  });
}

export async function readJson(request: Request, maxChars: number): Promise<unknown> {
  const raw = await request.text();
  if (raw.length > maxChars) throw new Error("Request body too large.");
  try {
    return JSON.parse(raw);
  } catch {
    throw new Error("Invalid JSON body");
  }
}

/**
 * Best-effort, per-instance rate limit (serverless instances don't share memory).
 * Good enough to stop casual abuse of a portfolio demo; use Vercel Firewall
 * rules or Upstash for a hard global limit.
 */
const WINDOW_MS = 10 * 60 * 1000;
const buckets = new Map<string, number[]>();

export function rateLimit(request: Request, scope: string, maxPerWindow: number): Response | null {
  if (!Number.isFinite(maxPerWindow) || maxPerWindow <= 0) return null;
  const ip =
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    request.headers.get("x-real-ip") ||
    "local";
  const key = `${scope}:${ip}`;
  const now = Date.now();
  const recent = (buckets.get(key) ?? []).filter(t => now - t < WINDOW_MS);
  if (recent.length >= maxPerWindow) {
    const retryAfter = Math.ceil((WINDOW_MS - (now - recent[0])) / 1000);
    return json({ error: "Too many requests. Please wait a few minutes." }, 429, {
      "retry-after": String(retryAfter),
    });
  }
  recent.push(now);
  buckets.set(key, recent);
  return null;
}
