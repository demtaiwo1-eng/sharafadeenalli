const { Pool } = require("pg");
const fs = require("node:fs");
const path = require("node:path");
if (!process.env.DATABASE_URL) { console.error("DATABASE_URL is required"); process.exit(1); }
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: process.env.PGSSLMODE === "disable" ? false : { rejectUnauthorized: true } });
(async () => {
  try {
    const result = await pool.query(
      "SELECT to_regclass('public.public_updates') AS updates_table, to_regclass('public.projects') AS projects_table"
    );
    if (!result.rows[0].updates_table || !result.rows[0].projects_table) {
      throw new Error("Initial schema is not provisioned. Apply migrations/001_initial.sql using the database owner before starting the API.");
    }
    // Apply this additive, idempotent migration only. Existing production records are never dropped or rewritten.
    const migrationPath = path.join(__dirname, "..", "migrations", "008_auditable_presence_kpi.sql");
    const migrationSql = fs.readFileSync(migrationPath, "utf8");
    await pool.query("BEGIN");
    try {
      await pool.query(migrationSql);
      await pool.query("COMMIT");
    } catch (error) {
      await pool.query("ROLLBACK").catch(() => {});
      throw error;
    }
    console.log("Auditable public presence KPI schema is ready (migration 008).");
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
})();
