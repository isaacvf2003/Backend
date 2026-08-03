const net = require("node:net");
const { spawn, spawnSync } = require("node:child_process");

const DEFAULT_DATABASE_URL =
  "postgresql://postgres:postgres@localhost:5432/travelgrin_local?schema=public";

const localDatabaseUrl = process.env.DATABASE_URL || DEFAULT_DATABASE_URL;
const env = {
  ...process.env,
  DEPLOY_TARGET: process.env.DEPLOY_TARGET || "backend",
  DATABASE_URL: localDatabaseUrl,
};

function run(command, args) {
  const result = spawnSync(command, args, {
    env,
    shell: true,
    stdio: "inherit",
  });

  if (result.status !== 0) {
    process.exit(result.status || 1);
  }
}

function getDatabaseAddress(databaseUrl) {
  const url = new URL(databaseUrl);

  return {
    host: url.hostname || "localhost",
    port: Number(url.port || 5432),
  };
}

function canConnect({ host, port }) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port, timeout: 1_000 });

    socket.on("connect", () => {
      socket.destroy();
      resolve(true);
    });

    socket.on("timeout", () => {
      socket.destroy();
      resolve(false);
    });

    socket.on("error", () => {
      resolve(false);
    });
  });
}

async function waitForDatabase() {
  const address = getDatabaseAddress(localDatabaseUrl);

  for (let attempt = 1; attempt <= 30; attempt += 1) {
    if (await canConnect(address)) {
      return;
    }

    console.log(
      `Esperando PostgreSQL local en ${address.host}:${address.port} (${attempt}/30)...`,
    );
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }

  console.error(
    "No se pudo conectar a PostgreSQL local. Corré `docker compose up -d postgres` desde la raíz del repo y volvé a intentar.",
  );
  process.exit(1);
}

async function main() {
  console.log(`Usando DATABASE_URL local: ${localDatabaseUrl}`);

  run("npx", ["--no-install", "prisma", "generate", "--schema=prisma/schema.prisma"]);
  await waitForDatabase();
  run("npx", ["--no-install", "prisma", "migrate", "deploy", "--schema=prisma/schema.prisma"]);

  const next = spawn("npx", ["--no-install", "next", "dev", "-p", "3001"], {
    env,
    shell: true,
    stdio: "inherit",
  });

  next.on("exit", (code, signal) => {
    if (signal) {
      process.kill(process.pid, signal);
    }

    process.exit(code || 0);
  });
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
