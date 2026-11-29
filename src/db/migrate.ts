import "dotenv/config";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { runMigrations, type Migration } from "./migration-runner";
import { pool } from "./pool";

const migrationFiles = [
  "001_auth_fields.sql",
  "002_itinerarios_personalizados.sql",
  "003_examen_inicial_curso.sql",
  "004_tests_interactivos_video.sql",
  "005_actividades_sin_opcion_multiple.sql",
  "006_examen_final_curso.sql",
  "007_palabras_clave_actividades.sql",
  "008_cuestionarios_video.sql",
];

async function loadSqlFile(directory: string, file: string): Promise<string> {
  return readFile(resolve(process.cwd(), directory, file), "utf8");
}

async function migrate(): Promise<void> {
  const migrations: Migration[] = await Promise.all(
    migrationFiles.map(async (file) => ({
      id: file.replace(/\.sql$/i, ""),
      sql: await loadSqlFile("DataBase/migrations", file),
    })),
  );
  const seed = {
    id: "seed_cs50p_demo",
    sql: await loadSqlFile("DataBase/seeds", "cs50p_demo.sql"),
  };
  const summary = await runMigrations(pool, migrations, seed);

  if (summary.baselined.length > 0 || summary.seedBaselined) {
    console.log("Se reconoció el seed CS50P existente y se registró su baseline.", summary);
  } else if (summary.applied.length > 0 || summary.seedApplied) {
    console.log("Migraciones secuenciales aplicadas correctamente.", summary);
  } else {
    console.log("Base de datos al día; no se repitieron migraciones ni el seed.", summary);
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
