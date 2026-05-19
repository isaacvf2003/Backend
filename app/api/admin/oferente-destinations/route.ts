import { NextResponse } from "next/server";
import { requireAdmin } from "@/app/api/_lib/guard";
import {
  readOferenteDestinationConfig,
  writeOferenteDestinationConfig,
} from "@/app/api/_lib/oferenteDestinations";

export async function GET() {
  const { error } = await requireAdmin();
  if (error) return error;
  const config = await readOferenteDestinationConfig();
  return NextResponse.json({ ok: true, ...config });
}

export async function PUT(req: Request) {
  const { error } = await requireAdmin();
  if (error) return error;

  try {
    const body = await req.json().catch(() => ({}));
    const saved = await writeOferenteDestinationConfig({
      mode: body?.mode === "some" ? "some" : "all",
      countries: Array.isArray(body?.countries) ? body.countries : [],
    });
    return NextResponse.json({ ok: true, ...saved });
  } catch (e: any) {
    return NextResponse.json(
      { ok: false, error: e?.message ?? "No se pudo guardar la configuración." },
      { status: 400 }
    );
  }
}

