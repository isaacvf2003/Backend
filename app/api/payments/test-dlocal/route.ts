import { NextResponse } from "next/server";
import { requireAdmin } from "@/app/api/_lib/guard";

export const dynamic = "force-dynamic";
export const revalidate = 0;

function mask(str: string): string {
  const clean = String(str ?? "").trim();
  if (!clean) return "(vacio/missing)";
  if (clean.length <= 8) return `${clean.substring(0, 2)}*** (len: ${clean.length})`;
  return `${clean.substring(0, 4)}...${clean.substring(clean.length - 4)} (len: ${clean.length})`;
}

export async function GET() {
  if (process.env.NODE_ENV === "production") return NextResponse.json({ ok: false, error: "Not found" }, { status: 404 });
  const { error } = await requireAdmin();
  if (error) return error;

  const apiKey = String(
    process.env.DLOCALGO_API_KEY ||
    process.env.DLOCAL_API_KEY ||
    process.env.DLOCALGO_KEY ||
    ""
  ).trim();
  const apiSecret = String(
    process.env.DLOCALGO_SECRET_KEY ||
    process.env.DLOCALGO_API_SECRET ||
    process.env.DLOCAL_SECRET_KEY ||
    ""
  ).trim();

  const envSummary = {
    DLOCALGO_API_KEY: mask(process.env.DLOCALGO_API_KEY ?? ""),
    DLOCALGO_API_SECRET: mask(process.env.DLOCALGO_API_SECRET ?? ""),
    DLOCALGO_SECRET_KEY: mask(process.env.DLOCALGO_SECRET_KEY ?? ""),
    DLOCALGO_API_BASE_URL: process.env.DLOCALGO_API_BASE_URL ?? "(not set)",
    DLOCALGO_CHECKOUT_URL: process.env.DLOCALGO_CHECKOUT_URL ?? "(not set)",
    resolvedApiKey: mask(apiKey),
    resolvedApiSecret: mask(apiSecret),
  };

  const payload = {
    currency: "USD",
    amount: 10,
    country: "AR",
    order_id: `test_${Date.now()}`,
    description: "Prueba Diagnostico dLocal Go",
    success_url: "https://www.travelgrin.com/featured-payment-return?status=success",
    back_url: "https://www.travelgrin.com/featured-payment-return?status=cancel",
  };

  const endpoints = [
    "https://api-sbx.dlocalgo.com/v1/payments",
  ];

  const headersToTest = [
    { name: "Bearer apiKey:apiSecret", val: `Bearer ${apiKey}:${apiSecret}` },
    { name: "Bearer apiSecret", val: `Bearer ${apiSecret}` },
    { name: "Bearer apiKey", val: `Bearer ${apiKey}` },
  ];

  const results: Array<Record<string, unknown>> = [];

  for (const endpoint of endpoints) {
    for (const h of headersToTest) {
      try {
        const res = await fetch(endpoint, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: h.val,
          },
          body: JSON.stringify(payload),
        });
        const body = await res.json().catch(() => ({}));
        results.push({
          endpoint,
          headerType: h.name,
          httpStatus: res.status,
          ok: res.ok,
          responseBody: body,
        });
        if (res.ok) {
          break; // Found working combination!
        }
      } catch (err) {
        results.push({
          endpoint,
          headerType: h.name,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  }

  return NextResponse.json({
    ok: true,
    timestamp: new Date().toISOString(),
    envSummary,
    testResults: results,
  });
}
