import type { PrismaClient } from '@prisma/client';
import type { CafeSearchCatalog } from './cafe-search-catalog';
import { profileText, publicCafeSql } from './cafe-search.query';
import { embedCafeText } from './embeddings';
import { getEmbeddingModel } from './inference';

const batchSize = 8;

export async function syncCafeSearchEmbeddings(prisma: PrismaClient, catalog: CafeSearchCatalog) {
  const embeddingModel = getEmbeddingModel();
  const profiles = await catalog.read(
    (db) => db.$queryRaw<{ id: string; source: string }[]>`
    SELECT c.id, ${profileText} AS source FROM cafes c
    WHERE ${publicCafeSql}
    ORDER BY c.id
  `,
  );
  const withText = profiles.filter(({ source }) => source.trim());
  const [index] = await prisma.$transaction([
    prisma.cafeSearchEmbedding.findMany({
      where: { model: embeddingModel },
      select: { cafeId: true, source: true },
    }),
    prisma.cafeSearchEmbedding.deleteMany({
      where: { cafeId: { notIn: withText.map(({ id }) => id) } },
    }),
  ]);
  const indexed = new Map(index.map(({ cafeId, source }) => [cafeId, source]));
  const pending = withText.filter(({ id, source }) => indexed.get(id) !== source);
  console.log(
    `Cafe search profiles: ${withText.length}/${profiles.length} have indexable text, ${pending.length} need indexing`,
  );
  for (let offset = 0; offset < pending.length; offset += batchSize) {
    const batch = pending.slice(offset, offset + batchSize);
    const vectors = await embedCafeText(
      batch.map(({ source }) => source),
      60_000,
    );
    await prisma.$transaction(
      batch.map(({ id, source }, i) => {
        const data = { model: embeddingModel, source, embedding: vectors[i] };
        return prisma.cafeSearchEmbedding.upsert({
          where: { cafeId: id },
          create: { cafeId: id, ...data },
          update: data,
        });
      }),
    );
    console.log(`Cafe search profiles indexed: ${offset + batch.length}/${pending.length}`);
  }
}
