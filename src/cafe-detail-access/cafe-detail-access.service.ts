import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

const vietnamMonth = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Ho_Chi_Minh',
  year: 'numeric',
  month: '2-digit',
});

@Injectable()
export class CafeDetailAccessService {
  constructor(private readonly prisma: PrismaService) {}

  async pass(user: { id: string }) {
    const entitlement = await this.prisma.cafeDetailEntitlement.findUnique({
      where: { userId: user.id },
      select: { expiresAt: true },
    });
    return entitlement && entitlement.expiresAt.getTime() > Date.now()
      ? entitlement.expiresAt
      : null;
  }

  async quota(user?: { id: string }) {
    const [year, month] = vietnamMonth.format(new Date()).split('-').map(Number);
    const resetAt = new Date(Date.UTC(year, month, 1, -7));
    const expiresAt = user ? await this.pass(user) : null;

    // ponytail: preserve the old wire statuses until clients use the profile entitlement.
    return expiresAt
      ? { status: 'unlimited', expiresAt, openedCafeIds: [], resetAt }
      : { status: 'measure', openedCafeIds: [], resetAt };
  }
}
