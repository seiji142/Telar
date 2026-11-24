import EmbeddedPostgres from "embedded-postgres";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const databaseDir = path.join(root, ".pgdata");

const port = Number(process.env.PGD_PORT ?? 5432);
const database = process.env.PGD_DATABASE ?? "app_db";
const user = process.env.PGD_USER ?? "postgres";
const password = process.env.PGD_PASSWORD ?? "postgres";

const pg = new EmbeddedPostgres({
  databaseDir,
  user,
  password,
  port,
  persistent: true,
  autoRehydrateSymlinks: true,
  // Force UTF8: the Windows default locale makes initdb pick WIN1252, which
  // cannot store the arrows/box-drawing characters used by the seed data.
  initdbFlags: ["--encoding=UTF8", "--locale=C"],
});

const clusterInitialised = existsSync(path.join(databaseDir, "PG_VERSION"));

if (clusterInitialised) {
  console.log(`[dev-db] reusing existing cluster at ${databaseDir}`);
} else {
  console.log(`[dev-db] initialising cluster at ${databaseDir}`);
  await pg.initialise();
}

console.log(`[dev-db] starting server on 127.0.0.1:${port}`);
await pg.start();

try {
  await pg.createDatabase(database);
  console.log(`[dev-db] created database "${database}"`);
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  console.log(`[dev-db] database "${database}" not created (${message.trim()})`);
}

console.log(
  `[dev-db] ready -> postgresql://${user}:${password}@127.0.0.1:${port}/${database}`
);
console.log("[dev-db] press Ctrl+C to stop the cluster");

let stopping = false;

async function shutdown(signal) {
  if (stopping) return;
  stopping = true;
  console.log(`[dev-db] received ${signal}, stopping cluster`);
  try {
    await pg.stop();
  } finally {
    process.exit(0);
  }
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
