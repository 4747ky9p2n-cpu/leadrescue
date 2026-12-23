import { PrismaClient } from "@prisma/client";

// Serverless functions reuse the module between warm invocations, so one client
// per process is enough. The global cache only keeps `tsx watch` from opening a
// new pool on every reload during local development.
const globalForPrisma = globalThis as unknown as { missedleadPrisma?: PrismaClient };

export const prisma = globalForPrisma.missedleadPrisma ?? new PrismaClient();

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.missedleadPrisma = prisma;
}

export async function disconnectPrisma(): Promise<void> {
  await prisma.$disconnect();
}
