import type { Prisma } from '@prisma/client';

const LAUNCH_PRICE = 10_000;
const STANDARD_PRICE = 19_000;
const LAUNCH_LIMIT = 5;
export const ENGLISH_PRICE = { vnd: 26_000, displayUsd: 1 } as const;
export const MOCK_PREFIX = 'mock:';

function offerFilter(mock: boolean) {
  return {
    amount: LAUNCH_PRICE,
    ...(mock
      ? { paymentLinkId: { startsWith: MOCK_PREFIX } }
      : { OR: [{ paymentLinkId: null }, { paymentLinkId: { not: { startsWith: MOCK_PREFIX } } }] }),
    offerReleasedAt: null,
  };
}

function paidBuyers(db: Prisma.TransactionClient, mock: boolean) {
  return db.cafeDetailPayment.findMany({
    where: { ...offerFilter(mock), paidAt: { not: null } },
    distinct: ['userId'],
    select: { userId: true },
    take: LAUNCH_LIMIT,
  });
}

export async function getLaunchPricing(db: Prisma.TransactionClient, mock: boolean) {
  const buyers = await paidBuyers(db, mock);
  return {
    launchPrice: LAUNCH_PRICE,
    standardPrice: STANDARD_PRICE,
    launchLimit: LAUNCH_LIMIT,
    launchRemaining: LAUNCH_LIMIT - buyers.length,
  };
}

export async function getCheckoutAmount(
  tx: Prisma.TransactionClient,
  userId: string,
  mock: boolean,
) {
  if ((await paidBuyers(tx, mock)).length >= LAUNCH_LIMIT) return STANDARD_PRICE;

  const lock = mock ? 'cafe-detail-launch:mock' : 'cafe-detail-launch';
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lock}, 0)) IS NULL`;
  const buyers = await paidBuyers(tx, mock);
  if (buyers.length >= LAUNCH_LIMIT || buyers.some((buyer) => buyer.userId === userId)) {
    return STANDARD_PRICE;
  }

  const offer = offerFilter(mock);
  if (mock) {
    const now = new Date();
    await tx.cafeDetailPayment.updateMany({
      where: { ...offer, paidAt: null, expiresAt: { lte: now } },
      data: { offerReleasedAt: now },
    });
  }
  const reserved = await tx.cafeDetailPayment.count({ where: offer });
  if (reserved < LAUNCH_LIMIT) return LAUNCH_PRICE;
  if ((await paidBuyers(tx, mock)).length >= LAUNCH_LIMIT) return STANDARD_PRICE;
  return null;
}
