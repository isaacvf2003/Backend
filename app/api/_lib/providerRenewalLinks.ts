import crypto from "node:crypto";
import { prisma } from "@/app/lib/prisma";
import { getFrontendBaseUrl } from "@/app/api/_lib/providerPortal";

export type RenewalAction = "renew_free" | "renew_featured";
export type RenewalLink = { email: string; service_id: string; publication_id: string; action: RenewalAction };
function tokenHash(token: string) { return crypto.createHash("sha256").update(token).digest("hex"); }
export async function ensureRenewalLinksTable() {
  await prisma.$executeRaw`
    CREATE TABLE IF NOT EXISTS provider_renewal_links (
      token_hash TEXT PRIMARY KEY, email TEXT NOT NULL, service_id TEXT NOT NULL,
      publication_id TEXT NOT NULL, action TEXT NOT NULL CHECK (action IN ('renew_free','renew_featured')),
      expires_at TIMESTAMPTZ NOT NULL, used_at TIMESTAMPTZ, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
}
export async function createRenewalLinks(email: string, serviceId: string, publicationId: string) {
  await ensureRenewalLinksTable();
  const urls = await prisma.$transaction(async tx => {
    const result = {} as Record<RenewalAction, string>;
    for (const action of ["renew_free","renew_featured"] as const) {
      const token = crypto.randomBytes(32).toString("base64url");
      await tx.$executeRaw`INSERT INTO provider_renewal_links (token_hash,email,service_id,publication_id,action,expires_at)
        VALUES (${tokenHash(token)},${email.trim().toLowerCase()},${serviceId},${publicationId},${action},NOW() + INTERVAL '7 days')`;
      const url = new URL("/api/provider-portal/renewal", getFrontendBaseUrl());
      url.searchParams.set("token", token);
      result[action] = url.toString();
    }
    return result;
  });
  return urls;
}
export async function consumeRenewalLink(token: string): Promise<RenewalLink | null> {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  await ensureRenewalLinksTable();
  // Atomic one-time consumption; verify the current owner and exact publication association.
  const rows = await prisma.$queryRaw<RenewalLink[]>`
    UPDATE provider_renewal_links r SET used_at = NOW()
    WHERE r.token_hash = ${tokenHash(token)} AND r.used_at IS NULL AND r.expires_at > NOW()
      AND EXISTS (SELECT 1 FROM travel_services s WHERE s.id = r.service_id
        AND LOWER(TRIM(s.email)) = r.email
        AND LOWER(COALESCE(NULLIF(s."whatStop",''), s.status,'')) IN ('aprobado','approved','accepted','active','activo'))
      AND EXISTS (SELECT 1 FROM publications p WHERE p.id = r.publication_id
        AND LOWER(TRIM(COALESCE(p.fields->>'providerEmail',''))) = r.email
        AND p.status IN ('active','expired')
        AND (p.fields->>'sourceServiceId' = r.service_id OR p.fields->>'relatedSubmissionId' = r.service_id OR p.fields->>'serviceId' = r.service_id OR p.id = r.service_id
          OR EXISTS (SELECT 1 FROM travel_services s WHERE s.id = r.service_id AND s."whatSearching"::jsonb->>'sourcePublicationId' = p.id)))
    RETURNING r.email,r.service_id,r.publication_id,r.action
  `;
  return rows[0] ?? null;
}
