import { execSync } from "node:child_process";

/**
 * Push the Prisma schema into the separate test database before any test runs.
 * Uses DATABASE_URL="file:./test.db" so dev data (dev.db) is never touched.
 */
export default async function setup(): Promise<void> {
  execSync("npx prisma db push --skip-generate --accept-data-loss", {
    cwd: process.cwd(),
    stdio: "inherit",
    env: {
      ...process.env,
      DATABASE_URL: "file:./test.db",
    },
  });
}
