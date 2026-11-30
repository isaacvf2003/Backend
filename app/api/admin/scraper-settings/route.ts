import { NextResponse } from "next/server";
import { prisma } from "@/app/lib/prisma";
import { ensureSameOriginRequest } from "@/app/api/_lib/auth";
import { requireAdmin } from "@/app/api/_lib/guard";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const SETTINGS_KEY = "ai_scraper_prompts";

export type ScraperPromptSettings = {
  customTitlePrompt: string;
  customDescPrompt: string;
  customScraperBlocks: Array<{ title: string; prompt?: string }>;
  updatedAt?: string;
};

let tableReadyPromise: Promise<void> | null = null;

async function ensureAdminSettingsTable() {
  if (!tableReadyPromise) {
    tableReadyPromise = prisma
      .$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS admin_settings (
          key TEXT PRIMARY KEY,
          value JSONB NOT NULL,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `)
      .then(() => undefined)
      .catch((err) => {
        tableReadyPromise = null;
        throw err;
      });
  }
  await tableReadyPromise;
}

function sanitizeSettings(input: unknown): ScraperPromptSettings {
  const obj = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
  const customTitlePrompt = typeof obj.customTitlePrompt === "string" ? obj.customTitlePrompt.trim().slice(0, 4000) : "";
  const customDescPrompt = typeof obj.customDescPrompt === "string" ? obj.customDescPrompt.trim().slice(0, 8000) : "";
  const rawBlocks = Array.isArray(obj.customScraperBlocks) ? obj.customScraperBlocks : [];
  const customScraperBlocks = rawBlocks
    .slice(0, 25)
    .map((entry) => {
      const b = entry && typeof entry === "object" ? (entry as Record<string, unknown>) : {};
      const title = typeof b.title === "string" ? b.title.trim().slice(0, 200) : "";
      const prompt = typeof b.prompt === "string" ? b.prompt.trim().slice(0, 4000) : "";
      return title ? { title, ...(prompt ? { prompt } : {}) } : null;
    })
    .filter((b): b is { title: string; prompt?: string } => Boolean(b));

  return {
    customTitlePrompt,
    customDescPrompt,
    customScraperBlocks,
  };
}

export async function GET(req: Request) {
  const guard = await requireAdmin(req);
  if (guard.error) return guard.error;

  try {
    await ensureAdminSettingsTable();
    const rows = await prisma.$queryRaw<Array<{ value: unknown; updated_at: Date | string }>>`
      SELECT value, updated_at
      FROM admin_settings
      WHERE key = ${SETTINGS_KEY}
      LIMIT 1
    `;
    if (!rows.length) {
      return NextResponse.json({
        ok: true,
        hasServerData: false,
        settings: {
          customTitlePrompt: "",
          customDescPrompt: "",
          customScraperBlocks: [],
        },
      });
    }
    const row = rows[0];
    const parsed = sanitizeSettings(row.value);
    return NextResponse.json({
      ok: true,
      hasServerData: true,
      settings: {
        ...parsed,
        updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : undefined,
      },
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "No se pudieron leer los prompts del servidor.";
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}

export async function PUT(req: Request) {
  try {
    const guard = await requireAdmin(req);
    if (guard.error) return guard.error;
    if (!guard.isAutomation) {
      await ensureSameOriginRequest();
    }

    const body = await req.json();
    const sanitized = sanitizeSettings(body?.settings ?? body);
    const serialized = JSON.stringify(sanitized);

    await ensureAdminSettingsTable();
    await prisma.$executeRaw`
      INSERT INTO admin_settings (key, value, updated_at)
      VALUES (${SETTINGS_KEY}, CAST(${serialized} AS jsonb), NOW())
      ON CONFLICT (key)
      DO UPDATE SET value = CAST(${serialized} AS jsonb), updated_at = NOW()
    `;

    return NextResponse.json({
      ok: true,
      settings: {
        ...sanitized,
        updatedAt: new Date().toISOString(),
      },
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "No se pudieron guardar los prompts en el servidor.";
    return NextResponse.json({ ok: false, error: message }, { status: 400 });
  }
}

