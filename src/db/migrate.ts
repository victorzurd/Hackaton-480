import "dotenv/config";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pool } from "./pool";

async function migrate(): Promise<void> {
  const migrationSql = await readFile(
    resolve(process.cwd(), "DataBase/migrations/001_auth_fields.sql"),
    "utf8",
  );
  const itineraryMigrationSql = await readFile(
    resolve(process.cwd(), "DataBase/migrations/002_itinerarios_personalizados.sql"),
    "utf8",
  );
  const initialAssessmentMigrationSql = await readFile(
    resolve(process.cwd(), "DataBase/migrations/003_examen_inicial_curso.sql"),
    "utf8",
  );
  const podcastsMigrationSql = await readFile(
    resolve(process.cwd(), "DataBase/migrations/004_podcasts_unicos.sql"),
    "utf8",
  );
  const seedSql = await readFile(
    resolve(process.cwd(), "DataBase/seeds/cs50p_demo.sql"),
    "utf8",
  );
  const interactiveVideoAssessmentMigrationSql = await readFile(
    resolve(process.cwd(), "DataBase/migrations/004_tests_interactivos_video.sql"),
    "utf8",
  );
  const interactiveActivitiesMigrationSql = await readFile(
    resolve(process.cwd(), "DataBase/migrations/005_actividades_sin_opcion_multiple.sql"),
    "utf8",
  );
  const finalExamMigrationSql = await readFile(
    resolve(process.cwd(), "DataBase/migrations/006_examen_final_curso.sql"),
    "utf8",
  );
  // Después de la 005, que reescribe la configuración de las actividades.
  const activityKeywordsMigrationSql = await readFile(
    resolve(process.cwd(), "DataBase/migrations/007_palabras_clave_actividades.sql"),
    "utf8",
  );
  // Cuestionarios sincronizados con el vídeo: al final, porque redefine restricciones que
  // también tocan 003 y 006. Todas admiten el tipo `cuestionario_video`.
  const videoQuizzesMigrationSql = await readFile(
    resolve(process.cwd(), "DataBase/migrations/008_cuestionarios_video.sql"),
    "utf8",
  );
  const catalogMetadataMigrationSql = await readFile(
    resolve(process.cwd(), "DataBase/migrations/009_catalog_metadata.sql"),
    "utf8",
  );
  // Pódcast ya generado de la lección «Condicionales» (el MP3 está en media/podcasts/).
  const demoPodcastMigrationSql = await readFile(
    resolve(process.cwd(), "DataBase/migrations/010_podcast_demo_condicionales.sql"),
    "utf8",
  );
  const certificatesMigrationSql = await readFile(
    resolve(process.cwd(), "DataBase/migrations/010_certificados.sql"),
    "utf8",
  );
  // Caducidad de los certificados: validez en meses por curso y fecha en cada certificado.
  const certificateExpiryMigrationSql = await readFile(
    resolve(process.cwd(), "DataBase/migrations/011_caducidad_certificados.sql"),
    "utf8",
  );
  // Alumna de demostración con el curso superado y su certificado (credenciales en LOCAL.md).
  // Va la última: necesita el curso, las evaluaciones y la tabla de certificados.
  const demoStudentSeedSql = await readFile(
    resolve(process.cwd(), "DataBase/seeds/usuario_demo.sql"),
    "utf8",
  );
  const client = await pool.connect();

  try {
    await client.query("BEGIN");
    await client.query(migrationSql);
    await client.query(itineraryMigrationSql);
    await client.query(initialAssessmentMigrationSql);
    await client.query(podcastsMigrationSql);
    await client.query(seedSql);
    await client.query(interactiveVideoAssessmentMigrationSql);
    await client.query(interactiveActivitiesMigrationSql);
    await client.query(finalExamMigrationSql);
    await client.query(activityKeywordsMigrationSql);
    await client.query(videoQuizzesMigrationSql);
    await client.query(catalogMetadataMigrationSql);
    await client.query(demoPodcastMigrationSql);
    await client.query(certificatesMigrationSql);
    await client.query(certificateExpiryMigrationSql);
    await client.query(demoStudentSeedSql);
    // El seed establece search_path para sus consultas; no lo dejamos
    // modificado en la conexión que vuelve al pool.
    await client.query("RESET search_path");
    await client.query("COMMIT");
    console.log("Migraciones aplicadas y catálogo preparado con metadatos de presentación.");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}

migrate().catch((error: unknown) => {
  console.error("No se pudo aplicar la migración:", error);
  process.exitCode = 1;
});
