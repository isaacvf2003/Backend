import { prisma } from "@/app/lib/prisma";
import { emptyFormConfig, sanitizeFormConfig } from "./providerFormConfig";
const KEY="provider_form_config_v1";
export async function readProviderFormSettings() {
  const exists=await prisma.$queryRaw<Array<{present:boolean}>>`SELECT to_regclass('public.admin_settings') IS NOT NULL AS present`;
  if(!exists[0]?.present) return {settings:emptyFormConfig,revision:null};
  const rows=await prisma.$queryRaw<Array<{value:unknown;updated_at:Date}>>`SELECT value,updated_at FROM admin_settings WHERE key=${KEY}`;
  const row=rows[0];
  return {settings:sanitizeFormConfig(row?.value),revision:row?new Date(row.updated_at).toISOString():null};
}
export async function saveProviderFormSettings(settings:ReturnType<typeof sanitizeFormConfig>,revision:string|null) {
  await prisma.$executeRaw`CREATE TABLE IF NOT EXISTS admin_settings (key TEXT PRIMARY KEY,value JSONB NOT NULL,updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`;
  const data=JSON.stringify(settings);
  const rows=revision===null
    ?await prisma.$queryRaw<Array<{updated_at:Date}>>`INSERT INTO admin_settings(key,value,updated_at) VALUES(${KEY},CAST(${data} AS jsonb),NOW()) ON CONFLICT(key) DO NOTHING RETURNING updated_at`
    :await prisma.$queryRaw<Array<{updated_at:Date}>>`UPDATE admin_settings SET value=CAST(${data} AS jsonb),updated_at=NOW() WHERE key=${KEY} AND date_trunc('milliseconds',updated_at)=CAST(${revision} AS timestamptz) RETURNING updated_at`;
  return rows[0]?new Date(rows[0].updated_at).toISOString():null;
}
