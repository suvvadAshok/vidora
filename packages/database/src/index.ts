import { PrismaClient } from '@prisma/client';

const globalForPrisma = globalThis as unknown as {
  vidoraPrisma?: PrismaClient;
};

export const prisma =
  globalForPrisma.vidoraPrisma ??
  new PrismaClient({
    log: process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
  });

if (process.env.NODE_ENV !== 'production') {
  globalForPrisma.vidoraPrisma = prisma;
}

export * from '@prisma/client';
export * from './vector.js';

