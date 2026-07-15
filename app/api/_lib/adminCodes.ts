import { randomUUID } from "crypto";
import { prisma } from "@/app/lib/prisma";

export async function ensureAdminCodeTable() {
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "admin_password_reset_codes" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "adminId" TEXT NOT NULL,
      "codeHash" TEXT NOT NULL,
      "expiresAt" TIMESTAMP NOT NULL,
      "consumedAt" TIMESTAMP,
      "createdAt" TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "admin_password_reset_codes_adminId_fkey"
        FOREIGN KEY ("adminId") REFERENCES "admins" ("id")
        ON DELETE CASCADE ON UPDATE CASCADE
    )
  `);

  await prisma.$executeRawUnsafe(`
    CREATE INDEX IF NOT EXISTS "admin_password_reset_codes_adminId_expiresAt_idx"
      ON "admin_password_reset_codes" ("adminId", "expiresAt")
  `);
}

export async function consumeActiveAdminCodes(adminId: string) {
  await ensureAdminCodeTable();
  await prisma.$executeRawUnsafe(
    `
      UPDATE "admin_password_reset_codes"
      SET "consumedAt" = NOW()
      WHERE "adminId" = $1 AND "consumedAt" IS NULL
    `,
    adminId,
  );
}

export async function createAdminCode(input: { adminId: string; codeHash: string; expiresAt: Date }) {
  await ensureAdminCodeTable();
  const id = randomUUID();
  await prisma.$executeRawUnsafe(
    `
      INSERT INTO "admin_password_reset_codes" ("id", "adminId", "codeHash", "expiresAt")
      VALUES ($1, $2, $3, $4)
    `,
    id,
    input.adminId,
    input.codeHash,
    input.expiresAt,
  );
  return id;
}

export async function findValidAdminCode(input: { adminId: string; codeHash: string }) {
  await ensureAdminCodeTable();
  const rows = await prisma.$queryRawUnsafe<Array<{ id: string }>>(
    `
      SELECT "id"
      FROM "admin_password_reset_codes"
      WHERE "adminId" = $1
        AND "codeHash" = $2
        AND "consumedAt" IS NULL
        AND "expiresAt" > NOW()
      ORDER BY "createdAt" DESC
      LIMIT 1
    `,
    input.adminId,
    input.codeHash,
  );
  return rows[0] ?? null;
}

export async function consumeAdminCode(id: string) {
  await ensureAdminCodeTable();
  await prisma.$executeRawUnsafe(
    `
      UPDATE "admin_password_reset_codes"
      SET "consumedAt" = NOW()
      WHERE "id" = $1
    `,
    id,
  );
}
