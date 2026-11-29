import "dotenv/config";
import { readdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { runMigrations, type Migration } from "./migration-runner";
import { pool } from "./pool";

async function loadMigrations(): Promise<Migration[]> {
  const directory = resolve(process.cwd(), "DataBase", "migrations");
  const files = (await readdir(directory))
    .filter((file) => /^\d+_[a-z0-9_-]+\.sql$/i.test(file))
    .sort((left, right) => left.localeCompare(right, "en"));

  return Promise.all(
    files.map(async (file) => ({
      id: file.replace(/\.sql$/i, ""),
      sql: await readFile(resolve(directory, file), "utf8"),
    })),
  );
}

async function migrate(): Promise<void> {
  const seedSql = await readFile(
    resolve(process.cwd(), "DataBase", "seeds", "cs50p_demo.sql"),
    "utf8",
  );
  const summary = await runMigrations(pool, await loadMigrations(), {
    id: "seed_cs50p_demo",
    sql: seedSql,
  });
  if (summary.baselined.length > 0 || summary.seedBaselined) {
    console.log("Esquema heredado reconocido y registrado en el historial.", summary);
  } else if (summary.applied.length > 0 || summary.seedApplied) {
    console.log("Configuración de base de datos completada.", summary);
  } else {
    console.log("Base de datos al día; no se repitieron migraciones ni seeds.", summary);
  }
}

void migrate()
  .catch((error: unknown) => {
    console.error("No se pudo completar la inicialización de la base de datos:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });
