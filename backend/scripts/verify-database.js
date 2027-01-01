import { prisma, verifyDatabaseConnection } from '../src/database/prisma.js';

try {
  await verifyDatabaseConnection();
  console.log('Database connection verified.');
} catch {
  console.error('Database connection verification failed.');
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
