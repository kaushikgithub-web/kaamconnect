import EmbeddedPostgres from "embedded-postgres";
import path from "path";
import fs from "fs";

const dbDir = path.resolve(__dirname, "../.db_data");

async function main() {
  const pg = new EmbeddedPostgres({
    databaseDir: dbDir,
    port: 5432,
    user: "postgres",
    password: "postgres",
    persistent: true,
    initdbFlags: ["-E", "UTF8", "--no-locale"],
  });

  const isInitialized = fs.existsSync(path.join(dbDir, "PG_VERSION"));
  if (!isInitialized) {
    console.log("[PostgreSQL] Initializing UTF-8 cluster at:", dbDir);
    await pg.initialise();
  }

  console.log("[PostgreSQL] Starting database daemon on port 5432...");
  await pg.start();
  console.log("[PostgreSQL] Daemon running on localhost:5432.");

  try {
    await pg.createDatabase("kaamconnect_dev");
    console.log("[PostgreSQL] Database 'kaamconnect_dev' verified/created.");
  } catch (err: any) {
    if (err.message && err.message.includes("already exists")) {
      console.log("[PostgreSQL] Database 'kaamconnect_dev' already exists.");
    } else {
      console.log("[PostgreSQL] Info:", err.message);
    }
  }

  console.log("🚀 [PostgreSQL] Local database server is ready at localhost:5432");

  // Keep process alive indefinitely
  await new Promise(() => {});
}

main().catch((err) => {
  console.error("[PostgreSQL] Failed to start:", err);
  process.exit(1);
});
