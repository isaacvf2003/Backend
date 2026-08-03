const fs = require("node:fs");
const path = require("node:path");
const { spawnSync, spawn } = require("node:child_process");

const ENV_FILES = [
  { label: "../.env", path: path.join(process.cwd(), "..", ".env") },
  { label: "../.env.local", path: path.join(process.cwd(), "..", ".env.local") },
  { label: ".env", path: path.join(process.cwd(), ".env") },
  { label: ".env.local", path: path.join(process.cwd(), ".env.local") },
];

function stripQuotes(value) {
  const trimmed = value.trim();
  const first = trimmed.at(0);
  const last = trimmed.at(-1);

  if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
    return trimmed.slice(1, -1);
  }

  return trimmed;
}

function parseEnvFile(filePath) {
  const env = {};
  const content = fs.readFileSync(filePath, "utf8");

  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();

    if (!line || line.startsWith("#")) {
      continue;
    }

    const separatorIndex = line.indexOf("=");

    if (separatorIndex === -1) {
      continue;
    }

    const key = line.slice(0, separatorIndex).trim();
    const value = stripQuotes(line.slice(separatorIndex + 1));

    if (key) {
      env[key] = value;
    }
  }

  return env;
}

function loadEnvFiles() {
  const loadedFiles = [];
  const fileEnv = {};

  for (const envFile of ENV_FILES) {
    if (!fs.existsSync(envFile.path)) {
      continue;
    }

    Object.assign(fileEnv, parseEnvFile(envFile.path));
    loadedFiles.push(envFile.label);
  }

  return { fileEnv, loadedFiles };
}

function isPlaceholderDatabaseUrl(value) {
  if (!value) {
    return true;
  }

  const normalized = value.toLowerCase();
  const placeholderParts = [
    "...",
    "user:password",
    "usuario:password",
    "@host",
    "@localhost/",
    "pegá_acá",
    "pega_aca",
    "tu_database_url",
  ];

  return placeholderParts.some((part) => normalized.includes(part));
}

function isPostgresUrl(value) {
  if (!value || isPlaceholderDatabaseUrl(value)) {
    return false;
  }

  try {
    const url = new URL(value);

    return ["postgresql:", "postgres:"].includes(url.protocol) && Boolean(url.hostname);
  } catch {
    return false;
  }
}

function maskDatabaseUrl(value) {
  if (!value) {
    return "<vacía>";
  }

  try {
    const url = new URL(value);

    if (url.password) {
      url.password = "***";
    }

    return url.toString();
  } catch {
    return value;
  }
}

function prepareEnv() {
  const { fileEnv, loadedFiles } = loadEnvFiles();
  const env = { ...process.env };

  for (const [key, value] of Object.entries(fileEnv)) {
    if (key === "DATABASE_URL") {
      continue;
    }

    if (!env[key]) {
      env[key] = value;
    }
  }

  if (!env.DEPLOY_TARGET) {
    env.DEPLOY_TARGET = "backend";
  }

  if (!isPostgresUrl(env.DATABASE_URL) && isPostgresUrl(fileEnv.DATABASE_URL)) {
    env.DATABASE_URL = fileEnv.DATABASE_URL;
  }

  return { env, loadedFiles };
}

function assertDatabaseUrl(env, loadedFiles) {
  if (isPostgresUrl(env.DATABASE_URL)) {
    console.log(`DATABASE_URL: ${maskDatabaseUrl(env.DATABASE_URL)}`);
    return;
  }

  console.error("\nNo se puede iniciar el backend porque DATABASE_URL no es una URL real de PostgreSQL.");
  console.error(`Valor actual: ${maskDatabaseUrl(env.DATABASE_URL)}`);
  console.error("\nSolución rápida en Git Bash:");
  console.error("  cd backend");
  console.error('  export DEPLOY_TARGET=backend');
  console.error('  export DATABASE_URL="postgresql://usuario:password@host:5432/postgres?sslmode=require"');
  console.error("  npm run dev");
  console.error("\nTambién podés crear backend/.env.local con:");
  console.error("  DEPLOY_TARGET=backend");
  console.error("  DATABASE_URL=postgresql://usuario:password@host:5432/postgres?sslmode=require");

  if (loadedFiles.length > 0) {
    console.error(`\nArchivos de entorno leídos: ${loadedFiles.join(", ")}`);
  } else {
    console.error("\nNo se encontró .env/.env.local en la raíz ni en backend/.");
  }

  process.exit(1);
}

function run(command, args, env) {
  const result = spawnSync(command, args, {
    env,
    shell: true,
    stdio: "inherit",
  });

  if (result.status !== 0) {
    process.exit(result.status || 1);
  }
}

function main() {
  const { env, loadedFiles } = prepareEnv();

  if (loadedFiles.length > 0) {
    console.log(`Archivos de entorno cargados: ${loadedFiles.join(", ")}`);
  }

  assertDatabaseUrl(env, loadedFiles);
  run("npx", ["--no-install", "prisma", "generate", "--schema=prisma/schema.prisma"], env);
  run("npx", ["--no-install", "prisma", "migrate", "deploy", "--schema=prisma/schema.prisma"], env);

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

main();
