import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(process.cwd(), "src"),
    },
  },
  test: {
    environment: "node",
    env: {
      DATABASE_URL: "file:./test.db",
    },
    globalSetup: "./vitest.global-setup.ts",
    fileParallelism: false,
  },
});
