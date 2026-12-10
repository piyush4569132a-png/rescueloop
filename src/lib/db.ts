import { PrismaClient } from "@prisma/client";

// Cache the client on globalThis in development so hot reloads do not
// open a new connection pool on every module reload.
const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

export const prisma: PrismaClient =
  globalForPrisma.prisma ?? new PrismaClient();

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = prisma;
}
