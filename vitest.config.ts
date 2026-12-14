import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: { alias: { "@": path.resolve(__dirname, "src") } },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
    env: {
      DATABASE_URL: process.env.TEST_DATABASE_URL ?? "postgres://postgres@localhost:5432/kautions_test",
      OUTBOX_INLINE_FLUSH: "false",
      OBJECT_STORE: "local",
      OBJECT_STORE_LOCAL_DIR: ".data/test-objects",
      APP_SECRET: "test-app-secret-not-for-production",
      KAUTIONS_OPS_API_KEY: "kt_ops_test_key",
      DEMO_TENANT_API_KEY: "kt_test_demo_tenant_key",
      LOG_LEVEL: "silent",
      CRON_SECRET: "test-cron-secret-0123456789",
    },
  },
});
