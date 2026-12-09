import { NextResponse } from "next/server";
import { readProviderFormConfig } from "@/app/lib/providerFormSettings";
export const dynamic = "force-dynamic";
export async function GET() {
  try {
    const { questions } = await readProviderFormConfig();
    return NextResponse.json({ ok: true, questions }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ ok: false, error: "Configuración no disponible." }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
