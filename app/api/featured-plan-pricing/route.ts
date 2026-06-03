import { NextResponse } from "next/server";
import { resolveFeaturedPlanPriceByCountry } from "@/app/api/_lib/featuredPlanPricing";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const country = String(url.searchParams.get("country") ?? "").trim();
    const planType = String(url.searchParams.get("planType") ?? "featured_120d").trim();
    const item = await resolveFeaturedPlanPriceByCountry(country, planType);
    return NextResponse.json({
      ok: true,
      route: "backend-featured-plan-pricing",
      version: "2026-06-03-api-pure",
      item,
    });
  } catch (error) {
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : "unknown" },
      { status: 500 },
    );
  }
}
