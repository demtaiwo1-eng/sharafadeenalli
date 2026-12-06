const { Pool } = require("pg");
const { secureDatabaseUrl } = require("./config/database-url");
const fs = require("node:fs");
const path = require("node:path");

if (!process.env.DATABASE_URL) {
  console.error("DATABASE_URL is required");
  process.exit(1);
}

const pool = new Pool({
  connectionString: secureDatabaseUrl(process.env.DATABASE_URL, process.env.PGSSLMODE),
  ssl: process.env.PGSSLMODE === "disable" ? false : { rejectUnauthorized: true }
});

(async () => {
  try {
    const result = await pool.query(
      "SELECT to_regclass('public.public_updates') AS updates_table, to_regclass('public.projects') AS projects_table"
    );
    if (!result.rows[0].updates_table || !result.rows[0].projects_table) {
      throw new Error("Initial schema is not provisioned. Apply migrations/001_initial.sql using the database owner before starting the API.");
    }

    // Both migrations are additive/idempotent; the existing production records are preserved.
    for (const version of ["008_auditable_presence_kpi.sql", "009_automatic_presence_kpi.sql", "010_monitoring_url_submissions.sql", "011_private_workforce_centre.sql", "012_persistent_field_reports.sql", "013_workforce_mfa.sql"]) {
      const migrationPath = path.join(__dirname, "..", "migrations", version);
      const migrationSql = fs.readFileSync(migrationPath, "utf8");
      await pool.query("BEGIN");
      try {
        await pool.query(migrationSql);
        await pool.query("COMMIT");
      } catch (error) {
        await pool.query("ROLLBACK").catch(() => {});
        throw error;
      }
    }
    console.log("Automatic public presence KPI, monitoring URL submission, private workforce, persistent field-report and MFA schemas are ready (migrations 008–013).");
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
})();
