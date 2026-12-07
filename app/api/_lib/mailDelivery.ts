import { prisma } from "@/app/lib/prisma";
import type { Prisma } from "@prisma/client";

type Receipt = { email: string; locale?: string | null; recipientName?: string | null; isFeaturedPayment?: boolean; isFreePromo?: boolean };
let init: Promise<void> | undefined;
export function ensureMailDelivery() {
  if (!init) init = (async () => {
    await prisma.$executeRaw`CREATE TABLE IF NOT EXISTS travelgrin_mail_delivery (
      event_key TEXT PRIMARY KEY, kind TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending',
      payload JSONB, attempts INTEGER NOT NULL DEFAULT 0, next_attempt TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`;
    await prisma.$executeRaw`CREATE INDEX IF NOT EXISTS travelgrin_mail_delivery_due_idx ON travelgrin_mail_delivery(status,next_attempt)`;
  })().catch(error => { init = undefined; throw error; });
  return init;
}
// Receipt payloads contain no authentication credentials or payment secrets.
// Use the same transaction as the business event; an email failure cannot undo a payment.
export async function queueReceipt(tx: Prisma.TransactionClient, serviceId: string, payload: Receipt) {
  if (!payload.email) return;
  const key = "receipt:" + serviceId;
  await tx.$executeRaw`INSERT INTO travelgrin_mail_delivery(event_key,kind,payload)
    VALUES(${key},'receipt',${JSON.stringify(payload)}::jsonb) ON CONFLICT(event_key) DO NOTHING`;
}
export async function deliverMailEvent(key: string, kind: string, send: () => Promise<void>) {
  await ensureMailDelivery();
  await prisma.$executeRaw`INSERT INTO travelgrin_mail_delivery(event_key,kind) VALUES(${key},${kind}) ON CONFLICT DO NOTHING`;
  // No concurrent deliveries. An interrupted send is kept for manual reconciliation:
  // SMTP cannot guarantee exactly-once delivery after a network interruption.
  const claimed = await prisma.$queryRaw<Array<{ attempts: number }>>`
    UPDATE travelgrin_mail_delivery SET status='sending', attempts=attempts+1, updated_at=NOW()
    WHERE event_key=${key} AND kind=${kind} AND status IN ('pending','failed')
      AND next_attempt <= NOW() AND attempts < 5 RETURNING attempts
  `;
  if (!claimed.length) {
    const existing = await prisma.$queryRaw<Array<{status:string}>>`SELECT status FROM travelgrin_mail_delivery WHERE event_key=${key}`;
    return existing[0]?.status === "sent" ? "sent" : "deferred";
  }
  try {
    await send();
  } catch (error) {
    // Retry only a known rejection before acceptance. Unknown/timeout outcomes need review.
    const retryable = error instanceof Error && error.name === "MailRejected";
    await prisma.$executeRaw`UPDATE travelgrin_mail_delivery
      SET status=${retryable ? "failed" : "uncertain"}, next_attempt=NOW()+INTERVAL '15 minutes', updated_at=NOW()
      WHERE event_key=${key} AND status='sending'`;
    return "deferred";
  }
  await prisma.$executeRaw`UPDATE travelgrin_mail_delivery SET status='sent', payload=NULL, updated_at=NOW()
    WHERE event_key=${key} AND status='sending'`;
  return "sent";
}
export async function deliverReceipt(serviceId: string) {
  await ensureMailDelivery();
  const key = "receipt:" + serviceId;
  const rows = await prisma.$queryRaw<Array<{payload:Receipt|null}>>`SELECT payload FROM travelgrin_mail_delivery WHERE event_key=${key} AND kind='receipt'`;
  if (!rows[0]?.payload) return;
  const payload = rows[0].payload;
  const {sendTravelServiceReceivedEmail} = await import("@/app/api/_lib/adminMail");
  return deliverMailEvent(key, "receipt", () => sendTravelServiceReceivedEmail(payload));
}
export async function retryReceipts() {
  await ensureMailDelivery();
  // Do not automatically repeat an ambiguous SMTP/provider transmission.
  await prisma.$executeRaw`UPDATE travelgrin_mail_delivery SET status='uncertain',updated_at=NOW()
    WHERE status='sending' AND updated_at < NOW()-INTERVAL '10 minutes'`;
  const rows = await prisma.$queryRaw<Array<{event_key:string}>>`SELECT event_key FROM travelgrin_mail_delivery
    WHERE kind='receipt' AND status IN ('pending','failed') AND attempts < 5 AND next_attempt <= NOW()
    ORDER BY next_attempt LIMIT 10`;
  let sent=0, failed=0;
  for(const row of rows) {
    try { if(await deliverReceipt(row.event_key.slice(8))==="sent") sent++; else failed++; } catch { failed++; }
  }
  // Limit retention of personal payloads for unresolved deliveries.
  await prisma.$executeRaw`UPDATE travelgrin_mail_delivery SET payload=NULL, status='expired', updated_at=NOW()
    WHERE kind='receipt' AND status <> 'sent' AND created_at < NOW()-INTERVAL '7 days' AND payload IS NOT NULL`;
  return {sent,failed};
}
