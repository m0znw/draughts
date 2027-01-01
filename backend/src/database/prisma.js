import dotenv from 'dotenv';
import { fileURLToPath } from 'node:url';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';

dotenv.config({ path: fileURLToPath(new URL('../../.env', import.meta.url)), quiet: true });

if (!process.env.DATABASE_URL) {
  throw new Error('DATABASE_URL is required.');
}

const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL });
export const prisma = new PrismaClient({ adapter });

export async function verifyDatabaseConnection() {
  await prisma.$queryRaw`SELECT 1`;
  return true;
}
