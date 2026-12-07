import { rateLimitShared, rateLimitSharedGlobal, rejectLargeRequest } from "@/app/api/_lib/security";
import { requireAdmin } from "@/app/api/_lib/guard";
import { NextResponse } from "next/server";
import { getDashboardHistoryPayload, recordPassportSelection } from "@/app/api/_lib/dashboardHistory";
import { z } from "zod";

const PassportSelectionSchema = z.object({
  country: z.string().trim().min(1).max(120),
  source: z.string().trim().max(120).optional().default("ui"),
});

export async function GET() {
  const { error } = await requireAdmin();
  if (error) return error;
  try {
    const payload = await getDashboardHistoryPayload();
    return NextResponse.json({ ok: true, items: payload.passportSelections });
  } catch {
    return NextResponse.json({ok:false,error:"No se pudieron cargar los datos."},{status:503});
  }
}

export async function POST(req: Request) {
  try {
    const large=rejectLargeRequest(req,4096);if(large)return large;
    const limited=await rateLimitShared(req,"passport-selection",40,60000)??await rateLimitSharedGlobal("passport-selection",4000,60000);if(limited)return limited;
    const raw=await req.text();if(raw.length>4096)return NextResponse.json({ok:false},{status:413});
    const body=JSON.parse(raw);
    const parsed = PassportSelectionSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ ok: false, error: "Datos de solicitud inválidos" }, { status: 400 });
    }

    const { country, source } = parsed.data;
    await recordPassportSelection(country, source);
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ok:false,error:"No se pudo registrar la selección."},{status:503});
  }
}
