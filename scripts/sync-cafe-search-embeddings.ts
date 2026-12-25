import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { CafeSearchCatalog } from '../src/cafes/ai-search/cafe-search-catalog';
import { syncCafeSearchEmbeddings } from '../src/cafes/ai-search/sync-embeddings';

const prisma = new PrismaClient();

const catalog = new CafeSearchCatalog(prisma);

syncCafeSearchEmbeddings(prisma, catalog)
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : 'Cafe search indexing failed');
    process.exitCode = 1;
  })
  .finally(() => Promise.all([prisma.$disconnect(), catalog.disconnect()]));
