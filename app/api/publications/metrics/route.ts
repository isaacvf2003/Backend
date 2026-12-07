import { NextResponse } from "next/server";
import { metricKeys, recordPublicationMetric, type MetricType } from "@/app/api/_lib/publicationMetrics";
import { rateLimitShared, rateLimitSharedGlobal, rejectLargeRequest } from "@/app/api/_lib/security";

export async function POST(req: Request) {
  try {
    const oversized = rejectLargeRequest(req, 4096);
    if (oversized) return oversized;
    const limited = await rateLimitShared(req, "publication-metric", 60, 60000) ?? await rateLimitSharedGlobal("publication-metric", 6000, 60000);
    if (limited) return limited;
    const raw = await req.text();
    if (raw.length > 4096) return NextResponse.json({ ok: false }, { status: 413 });
    const body = JSON.parse(raw);
    const publicationId = typeof body?.publicationId === "string" ? body.publicationId.trim() : "";
    const metricType = body?.metricType as MetricType;
    const visitorId = typeof body?.visitorId === "string" ? body.visitorId.trim() : "";
    if (!/^[A-Za-z0-9_-]{1,120}$/.test(publicationId) || !Object.prototype.hasOwnProperty.call(metricKeys, metricType) || !/^[A-Za-z0-9_-]{8,128}$/.test(visitorId)) return NextResponse.json({ ok: false, error: "Evento inválido." }, { status: 400 });
    const result = await recordPublicationMetric(publicationId, metricType, visitorId);
    if (!result) return NextResponse.json({ ok: false }, { status: 404 });
    return NextResponse.json({ ok: true, counted: result.counted });
  } catch {
    return NextResponse.json({ ok: false, error: "No se pudo registrar el evento." }, { status: 500 });
  }
}
