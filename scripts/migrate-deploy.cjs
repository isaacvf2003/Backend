const { spawnSync } = require("node:child_process");

// Migrations use session-level advisory locks; Neon transaction pooling cannot
// guarantee that those locks are released when the migration process exits.
function migrationUrl(value) {
  if (!value) throw new Error("DATABASE_URL is required for migrations");
  const url = new URL(value);
  if (url.hostname.endsWith(".neon.tech") && url.hostname.includes("-pooler.")) {
    url.hostname = url.hostname.replace("-pooler.", ".");
    url.searchParams.delete("pgbouncer");
  }
  return url.toString();
}

if (require.main === module) {
  const url = migrationUrl(process.env.DATABASE_URL_UNPOOLED || process.env.DIRECT_URL || process.env.DATABASE_URL);
  const prisma = require.resolve("prisma/build/index.js");
  const result = spawnSync(process.execPath, [prisma, "migrate", "deploy", "--schema=prisma/schema.prisma"], {
    stdio: "inherit",
    env: { ...process.env, DATABASE_URL: url },
  });
  if (result.error) throw result.error;
  process.exit(result.status ?? 1);
}

module.exports = { migrationUrl };
