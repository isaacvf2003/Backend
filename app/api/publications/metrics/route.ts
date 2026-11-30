import { NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/app/lib/prisma";

type MetricType = "view" | "lead" | "favorite" | "share";

const ALLOWED: MetricType[] = ["view", "lead", "favorite", "share"];

export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}));
    const publicationId = String(body?.publicationId ?? "").trim();
    const metricType = String(body?.metricType ?? "").trim() as MetricType;
    const visitorId = String(body?.visitorId ?? "").trim();

    if (!publicationId || !ALLOWED.includes(metricType)) {
      return NextResponse.json({ ok: false, error: "publicationId and valid metricType are required" }, { status: 400 });
    }

    const publication = await prisma.publication.findUnique({
      where: { id: publicationId },
      select: { id: true, fields: true },
    });
    if (!publication) return NextResponse.json({ ok: false, error: "Publication not found" }, { status: 404 });

    const fields = (publication.fields && typeof publication.fields === "object")
      ? (publication.fields as Record<string, unknown>)
      : {};
    const analytics = (fields.analytics && typeof fields.analytics === "object")
      ? (fields.analytics as Record<string, unknown>)
      : {};

    const keyByType: Record<MetricType, string> = {
      view: "views",
      lead: "leads",
      favorite: "favorites",
      share: "shares",
    };
    const metricKey = keyByType[metricType];
    const current = Number(analytics[metricKey] ?? 0);

    if (metricType === "share") {
      analytics[metricKey] = Number.isFinite(current) ? current + 1 : 1;
    } else if (visitorId) {
      const uniqRoot = (analytics.uniqueByMetricVisitor && typeof analytics.uniqueByMetricVisitor === "object")
        ? (analytics.uniqueByMetricVisitor as Record<string, unknown>)
        : {};
      const key = `${metricKey}::${visitorId}`;
      if (!uniqRoot[key]) {
        analytics[metricKey] = Number.isFinite(current) ? current + 1 : 1;
        uniqRoot[key] = new Date().toISOString();
      }
      analytics.uniqueByMetricVisitor = uniqRoot;
    } else {
      analytics[metricKey] = Number.isFinite(current) ? current + 1 : 1;
    }

    analytics.lastEventAt = new Date().toISOString();

    await prisma.publication.update({
      where: { id: publicationId },
      data: {
        fields: {
          ...fields,
          analytics,
        } as Prisma.InputJsonValue,
      },
    });

    return NextResponse.json({ ok: true, publicationId, metricType, analytics });
  } catch (error) {
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : "unknown" }, { status: 500 });
  }
}
