import { defineConfig } from "drizzle-kit";

// Used for `npm run db:studio` (inspection only). Migrations are plain SQL in db/migrations
// and are applied by scripts/migrate.ts so the DDL stays byte-for-byte reviewable.
export default defineConfig({
  dialect: "postgresql",
  schema: "./src/core/db/schema.ts",
  dbCredentials: { url: process.env.DATABASE_URL ?? "postgres://kautions:kautions@localhost:5432/kautions" },
});
