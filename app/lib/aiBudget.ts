import { prisma } from "@/app/lib/prisma";

// Optional shared, fail-closed quota across serverless instances. When explicitly
// configured, conservative reservations are charged before each provider attempt.
let ready: Promise<unknown> | undefined;
function ensureBudgetTable() {
  if (!ready) {
    ready = prisma.$executeRaw`
      CREATE TABLE IF NOT EXISTS ai_budget_counters (
        bucket TEXT PRIMARY KEY,
        reserved_tokens BIGINT NOT NULL DEFAULT 0,
        expires_at TIMESTAMPTZ NOT NULL
      )
    `.catch(error => { ready = undefined; throw error; });
  }
  return ready;
}
function configuredLimit(name: string, fallback: number) {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === "") return fallback;
  const number = Number(raw);
  return Number.isSafeInteger(number) && number >= 0 ? number : 0;
}

// Optional bounded allowance, configured only in the backend environment.
export function qaBudgetTopUp(env: NodeJS.ProcessEnv, now: Date): number {
  const amount = Number(env.AI_QA_RESERVED_TOKEN_TOP_UP || "0");
  const expires = Date.parse(env.AI_QA_TOP_UP_EXPIRES_AT || "");
  if (!Number.isSafeInteger(amount) || amount <= 0 || amount > 1000000 || !Number.isFinite(expires)) return 0;
  return now.getTime() < expires ? amount : 0;
}
// Provider quotas are the default, matching the original deployment configuration.
// Explicit budget values (including zero or malformed values) still enforce the
// shared budget. No new environment variables are required.
export function sharedBudgetEnabled(env: NodeJS.ProcessEnv): boolean {
  return env.AI_ENFORCE_SHARED_BUDGET === "true" ||
    [env.AI_DAILY_RESERVED_TOKEN_LIMIT, env.AI_MONTHLY_RESERVED_TOKEN_LIMIT]
      .some(value => value !== undefined && value.trim() !== "");
}

type BudgetFailure = "paid_disabled" | "request_exceeds_limit" | "limit_exhausted" | "storage_error";
export async function reserveAiBudget(prompt: string, maxOutputTokens: number, onFailure?: (reason: BudgetFailure) => void): Promise<boolean> {
  if (process.env.AI_PAID_DISABLED === "true") { onFailure?.("paid_disabled"); return false; }
  if (!sharedBudgetEnabled(process.env)) return true;
  // UTF-8 bytes are a conservative input proxy, not a provider billing measurement.
  const cost = Buffer.byteLength(prompt, "utf8") + maxOutputTokens + 1024;
  const configuredDaily = configuredLimit("AI_DAILY_RESERVED_TOKEN_LIMIT", 1000000);
  const configuredMonthly = configuredLimit("AI_MONTHLY_RESERVED_TOKEN_LIMIT", 15000000);
  // Explicit zero limits remain disabled, including in the QA environment.
  const topUp = configuredDaily > 0 && configuredMonthly > 0 ? qaBudgetTopUp(process.env, new Date()) : 0;
  const daily = Math.min(Number.MAX_SAFE_INTEGER, configuredDaily + topUp);
  const monthly = Math.min(Number.MAX_SAFE_INTEGER, configuredMonthly + topUp);
  if (cost > daily || cost > monthly) { onFailure?.("request_exceeds_limit"); return false; }
  try {
    await ensureBudgetTable();
    const now = new Date();
    const day = now.toISOString().slice(0, 10);
    const month = day.slice(0, 7);
    const nextDay = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
    const nextMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
    await prisma.$transaction(async tx => {
      for (const [bucket, limit, expires] of [
        ["day:" + day, daily, nextDay],
        ["month:" + month, monthly, nextMonth],
      ] as const) {
        const count = await tx.$executeRaw`
          INSERT INTO ai_budget_counters (bucket, reserved_tokens, expires_at)
          VALUES (${bucket}, ${BigInt(cost)}, ${expires})
          ON CONFLICT (bucket) DO UPDATE SET reserved_tokens = ai_budget_counters.reserved_tokens + EXCLUDED.reserved_tokens
          WHERE ai_budget_counters.reserved_tokens + EXCLUDED.reserved_tokens <= ${BigInt(limit)}
        `;
        if (count !== 1) throw new Error("AI_BUDGET_EXHAUSTED");
      }
    });
    return true;
  } catch (error) {
    onFailure?.(error instanceof Error && error.message === "AI_BUDGET_EXHAUSTED" ? "limit_exhausted" : "storage_error");
    // No paid provider calls when the shared budget is unavailable.
    return false;
  }
}

/** Admin AI requests retain provider allowlists, size limits and optional shared quotas. */
export async function budgetedAiFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const endpoint = new URL(url);
  if (endpoint.protocol !== "https:" || !["api.openai.com", "generativelanguage.googleapis.com"].includes(endpoint.hostname)) throw new Error("AI_PROVIDER_NOT_ALLOWED");
  if (typeof init.body !== "string") throw new Error("AI_INVALID_REQUEST");
  if (Buffer.byteLength(init.body, "utf8") > 240000) throw new Error("AI_INPUT_LIMIT");
  const body = JSON.parse(init.body);
  const maxOutputTokens = 8192;
  if (endpoint.hostname === "generativelanguage.googleapis.com") {
    body.generationConfig = { ...body.generationConfig, maxOutputTokens };
    // Search grounding may have separate per-search costs, so disable it unless explicitly enabled.
    if (process.env.AI_ALLOW_PAID_GROUNDING !== "true") delete body.tools;
  } else {
    body.max_tokens = maxOutputTokens;
  }
  const serialized = JSON.stringify(body);
  if (!await reserveAiBudget(serialized, maxOutputTokens, reason => console.warn("[ai-budget]", { result: reason }))) throw new Error("AI_BUDGET_EXHAUSTED");
  return fetch(url, { ...init, body: serialized, signal: init.signal ?? AbortSignal.timeout(20000), redirect: "error" });
}
