import { Prisma, PrismaClient } from '@prisma/client';

export class CafeSearchCatalog {
  private readonly remote = process.env.CAFE_AI_CATALOG_DATABASE_URL
    ? new PrismaClient({ datasourceUrl: process.env.CAFE_AI_CATALOG_DATABASE_URL })
    : undefined;

  constructor(private readonly local: PrismaClient) {}

  read<T>(query: (db: Prisma.TransactionClient) => Promise<T>) {
    if (!this.remote) return query(this.local);
    return this.remote.$transaction(async (db) => {
      await db.$executeRaw`SET TRANSACTION READ ONLY`;
      return query(db);
    });
  }

  async disconnect() {
    await this.remote?.$disconnect();
  }
}
