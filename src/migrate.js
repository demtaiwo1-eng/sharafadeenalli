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
    // Apply additive, idempotent KPI migrations only. Existing production records are preserved.\n    for (const version of ["008_auditable_presence_kpi.sql", "009_automatic_presence_kpi.sql"]) {\n      const migrationPath = path.join(__dirname, "..", "migrations", version);\n      const migrationSql = fs.readFileSync(migrationPath, "utf8");\n      await pool.query("BEGIN");\n      try {\n        await pool.query(migrationSql);\n        await pool.query("COMMIT");\n      } catch (error) {\n        await pool.query("ROLLBACK").catch(() => {});\n        throw error;\n      }\n    }\n    console.log("Automatic public presence KPI schema is ready (migrations 008 and 009).");\n  } catch (error) {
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
