import { runMigrations } from "../src/db/migrate.js";
import { startMockAi } from "./mock-ai.js";

// Tests run against a real PostgreSQL. DATABASE_URL (role mtai_app) and
// MIGRATION_DATABASE_URL (admin role) must point at a database created by db/init.
export default async function setup() {
  await runMigrations();
  return await startMockAi(); // returned function runs after all tests
}
