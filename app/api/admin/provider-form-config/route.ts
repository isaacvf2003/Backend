import { NextResponse } from "next/server";
import { requireAdmin } from "@/app/api/_lib/guard";
import { ensureSameOriginRequest } from "@/app/api/_lib/auth";
import { parseProviderQuestions, readProviderFormConfig, saveProviderFormConfig } from "@/app/lib/providerFormSettings";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store" };
const respond = (data: object, status = 200) => NextResponse.json(data, { status, headers });
export async function GET(req: Request) {
  const guard = await requireAdmin(req);
  if (guard.error) return guard.error;
  try { return respond({ ok: true, ...await readProviderFormConfig() }); }
  catch { return respond({ ok: false, error: "No se pudo cargar la configuración." }, 503); }
}
export async function PUT(req: Request) {
  const guard = await requireAdmin(req);
  if (guard.error) return guard.error;
  if (!guard.isAutomation) {
    try { await ensureSameOriginRequest(); } catch { return respond({ok:false,error:"Origen no autorizado."},403); }
  }
  try {
    if (Number(req.headers.get("content-length") || 0) > 131072) return respond({ ok: false, error: "Configuración demasiado extensa." }, 413);
    const raw = await req.text();
    if (new TextEncoder().encode(raw).byteLength > 131072) return respond({ ok: false, error: "Configuración demasiado extensa." }, 413);
    const body = JSON.parse(raw);
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("invalid_config");
    const revision = body.revision;
    if (revision !== null && (typeof revision !== "string" || !/^[a-f0-9-]{36}$/.test(revision))) throw new Error("invalid_config");
    const questions = parseProviderQuestions(body.questions);
    return respond({ ok: true, ...await saveProviderFormConfig(questions, revision) });
  } catch (error) {
    const reason = error instanceof Error ? error.message : "";
    if (reason === "stale_catalog") return respond({ok:false,error:"El catálogo cambió o contiene opciones no elegibles. Recargá y revisá las asignaciones."},409);
    if (reason === "stale_revision") return respond({ok:false,error:"Otro administrador guardó cambios. Recargá la configuración antes de volver a guardar."},409);
    if (reason === "invalid_config" || error instanceof SyntaxError) return respond({ok:false,error:"Configuración inválida."},400);
    return respond({ok:false,error:"No se pudo guardar la configuración."},503);
  }
}
