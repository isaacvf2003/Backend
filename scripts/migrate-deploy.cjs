const { spawnSync } = require("node:child_process");
const { setTimeout: sleep } = require("node:timers/promises");

// Keep migrations on a direct connection so session advisory locks work.
function migrationUrl(value) {
  if (!value) throw new Error("DATABASE_URL is required for migrations");
  const url = new URL(value);
  if (url.hostname.endsWith(".neon.tech")) {
    if (url.hostname.includes("-pooler.")) {
      url.hostname = url.hostname.replace("-pooler.", ".");
      url.searchParams.delete("pgbouncer");
    }
    // Allow a suspended Neon compute to resume, without changing the stored URL.
    const configured = url.searchParams.get("connect_timeout");
    if (configured === null || (/^\d+$/.test(configured) && Number(configured) > 0 && Number(configured) < 15)) {
      url.searchParams.set("connect_timeout", "15");
    }
  }
  return url.toString();
}

async function runMigrations({run, wait = sleep, log = console.warn}){
  const delays = [2000, 5000];
  for (let attempt = 0; ; attempt++) {
    const result = run();
    if (result.error) throw result.error;
    if (result.stdout) process.stdout.write(result.stdout);
    if (result.stderr) process.stderr.write(result.stderr);
    if (result.status === 0) return 0;
    const output = String(result.stdout || "") + "\n" + String(result.stderr || "");
    const codes = [...output.matchAll(/\bP\d{4}\b/g)].map(match => match[0]);
    // Retry only an unreachable database, not failed or partially applied migrations.
    if (attempt >= delays.length || result.signal || !codes.includes("P1001") || codes.some(code=>code !== "P1001")) return result.status ?? 1;
    log("[migrate] P1001: retrying connection to the same database (" + (attempt+2) + "/3)");
    await wait(delays[attempt]);
  }
}

async function main() {
  const url = migrationUrl(process.env.DATABASE_URL_UNPOOLED || process.env.DIRECT_URL || process.env.DATABASE_URL);
  const prisma = require.resolve("prisma/build/index.js");
  process.exitCode = await runMigrations({
    run: () => spawnSync(process.execPath, [prisma, "migrate", "deploy", "--schema=prisma/schema.prisma"], {
      encoding: "utf8",
      maxBuffer: 8 * 1024 * 1024,
      env: { ...process.env, DATABASE_URL: url },
    })
  });
}

if (require.main === module) {
  main().catch(() => {
    console.error("[migrate] Unable to execute migrations. Check the configured database connection.");
    process.exitCode = 1;
  });
}

module.exports = { migrationUrl, runMigrations };
