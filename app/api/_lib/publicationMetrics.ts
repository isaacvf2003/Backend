import { createHash } from "node:crypto";
import { prisma } from "@/app/lib/prisma";
import type { Prisma } from "@prisma/client";

export const metricKeys = { view: "views", lead: "leads", favorite: "favorites", share: "shares" } as const;
export type MetricType = keyof typeof metricKeys;
let init: Promise<void> | undefined;
export function ensurePublicationMetrics() {
  if (!init) init = (async () => {
    await prisma.$executeRaw`CREATE TABLE IF NOT EXISTS publication_metric_totals (
      publication_id TEXT NOT NULL REFERENCES publications(id) ON DELETE CASCADE,
      metric TEXT NOT NULL CHECK(metric IN ('views','leads','favorites','shares')),
      total BIGINT NOT NULL DEFAULT 0, last_event_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY(publication_id,metric)
    )`;
    await prisma.$executeRaw`CREATE TABLE IF NOT EXISTS publication_metric_dedup (
      publication_id TEXT NOT NULL REFERENCES publications(id) ON DELETE CASCADE,
      metric TEXT NOT NULL, visitor_hash TEXT NOT NULL, bucket BIGINT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY(publication_id,metric,visitor_hash,bucket)
    )`;
    await prisma.$executeRaw`CREATE INDEX IF NOT EXISTS publication_metric_dedup_created_idx ON publication_metric_dedup(created_at)`;
  })().catch(error => { init = undefined; throw error; });
  return init;
}

export function metricBucket(type: MetricType, now: number) {
  return Math.floor(now / (type === "share" ? 60000 : 30 * 86400000));
}
export async function recordPublicationMetric(publicationId: string, type: MetricType, visitorId: string) {
  await ensurePublicationMetrics();
  const metric = metricKeys[type];
  const visitorHash = createHash("sha256").update(publicationId + ":" + visitorId).digest("hex");
  const bucket = metricBucket(type, Date.now());
  const rows = await prisma.$queryRaw<Array<{ counted: boolean }>>`
    WITH eligible AS (
      SELECT id FROM publications WHERE id = ${publicationId} AND status = 'active'
        AND (expiration IS NULL OR expiration > NOW())
    ), inserted AS (
      INSERT INTO publication_metric_dedup (publication_id,metric,visitor_hash,bucket)
      SELECT id,${metric},${visitorHash},${bucket}::bigint FROM eligible
      ON CONFLICT DO NOTHING RETURNING publication_id
    ), counted AS (
      INSERT INTO publication_metric_totals(publication_id,metric,total,last_event_at)
      SELECT publication_id,${metric},1,NOW() FROM inserted
      ON CONFLICT(publication_id,metric) DO UPDATE
      SET total = publication_metric_totals.total + 1, last_event_at = NOW()
      RETURNING publication_id
    )
    SELECT EXISTS(SELECT 1 FROM counted) AS counted FROM eligible
  `;
  return rows[0] ?? null;
}
function object(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
export function mergePublicationMetrics(fieldsValue: unknown, deltas: Array<{ metric: string; total: bigint | number; last_event_at: Date }>) {
  const fields = object(fieldsValue);
  const legacy = object(fields.analytics);
  const analytics: Record<string, unknown> = {};
  for (const key of Object.values(metricKeys)) {
    const aliases: Record<string,unknown[]> = {views:[legacy.visits,fields.views,fields.visitCount,fields.visits],leads:[legacy.leadCount,fields.leads,fields.leadCount,fields.contractCount],favorites:[legacy.favoriteCount,fields.favorites,fields.favoriteCount],shares:[legacy.shareCount,fields.shares,fields.shareCount,fields.sharedCount]};
    const base = [legacy[key],...aliases[key]].map(Number).find(value=>Number.isFinite(value)&&value>0) ?? 0;
    analytics[key] = base;
  }
  let last = typeof legacy.lastEventAt === "string" ? legacy.lastEventAt : "";
  for (const row of deltas) {
    if (!Object.values(metricKeys).includes(row.metric as typeof metricKeys[MetricType])) continue;
    analytics[row.metric] = Number(analytics[row.metric]) + Number(row.total);
    const iso = row.last_event_at.toISOString();
    if (iso > last) last = iso;
  }
  if (last) analytics.lastEventAt = last;
  // Never expose the legacy per-visitor dictionary or new visitor hashes.
  return { ...fields, analytics } as Prisma.JsonObject;
}
export async function attachPublicationMetrics<T extends { id: string; fields: unknown }>(rows: T[]) {
  if (!rows.length) return rows;
  await ensurePublicationMetrics();
  const result: Array<T> = [];
  for (let i = 0; i < rows.length; i += 500) {
    const batch = rows.slice(i, i + 500);
    const totals = await prisma.$queryRaw<Array<{ publication_id: string; metric: string; total: bigint; last_event_at: Date }>>`
      SELECT publication_id, metric, total, last_event_at FROM publication_metric_totals
      WHERE publication_id = ANY(${batch.map(row => row.id)}::text[])
    `;
    const byId = new Map<string, typeof totals>();
    for (const row of totals) { const current = byId.get(row.publication_id) ?? []; current.push(row); byId.set(row.publication_id, current); }
    for (const row of batch) result.push({ ...row, fields: mergePublicationMetrics(row.fields, byId.get(row.id) ?? []) });
  }
  return result;
}
export async function prunePublicationMetricDedup() {
  await ensurePublicationMetrics();
  return prisma.$executeRaw`DELETE FROM publication_metric_dedup WHERE ctid IN (
    SELECT ctid FROM publication_metric_dedup WHERE created_at < NOW() - INTERVAL '31 days' LIMIT 10000
  )`;
}
