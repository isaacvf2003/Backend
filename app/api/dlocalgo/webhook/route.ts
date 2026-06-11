import { NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { prisma } from "@/app/lib/prisma";

export const dynamic = "force-dynamic";
export const revalidate = 0;

async function ensureDlocalWebhookEventsTable() {
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS dlocalgo_webhook_events (
      id TEXT PRIMARY KEY,
      event_type TEXT NULL,
      reference_id TEXT NULL,
      payload JSONB NOT NULL,
      received_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await prisma.$executeRawUnsafe(`
    CREATE INDEX IF NOT EXISTS dlocalgo_webhook_events_reference_idx
    ON dlocalgo_webhook_events (reference_id, received_at DESC)
  `);
}

export async function POST(req: Request) {
  try {
    const payload = await req.json().catch(() => ({}));
    await ensureDlocalWebhookEventsTable();

    const eventType = String(
      (payload && typeof payload === "object"
        ? (payload as Record<string, unknown>).type ??
          (payload as Record<string, unknown>).event ??
          (payload as Record<string, unknown>).status
        : "") ?? "",
    ).trim() || null;

    const referenceId = String(
      (payload && typeof payload === "object"
        ? (payload as Record<string, unknown>).reference_id ??
          (payload as Record<string, unknown>).external_reference ??
          (payload as Record<string, unknown>).plan_token ??
          (payload as Record<string, unknown>).id
        : "") ?? "",
    ).trim() || null;

    await prisma.$executeRawUnsafe(
      `
        INSERT INTO dlocalgo_webhook_events (id, event_type, reference_id, payload)
        VALUES ($1, $2, $3, $4::jsonb)
      `,
      randomUUID(),
      eventType,
      referenceId,
      JSON.stringify(payload ?? {}),
    );

    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : "unknown" },
      { status: 500 },
    );
  }
}
