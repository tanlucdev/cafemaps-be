import { Prisma } from '@prisma/client';

export const NOISE_LEVELS = ['quiet', 'moderate', 'lively'] as const;
export type NoiseLevel = (typeof NOISE_LEVELS)[number];
const labels: Record<NoiseLevel, string[]> = {
  quiet: ['yên tĩnh', 'quiet'],
  moderate: ['vừa phải', 'moderate'],
  lively: ['nhộn nhịp', 'sôi động', 'lively'],
};

export function noiseAliases(level: NoiseLevel): string[] {
  return [
    ...new Set(
      labels[level].flatMap((label) => [
        label,
        label[0].toUpperCase() + label.slice(1),
        label.toUpperCase(),
      ]),
    ),
  ];
}

export function noiseWhere(level?: NoiseLevel): Prisma.CafeWhereInput[] {
  if (!level) return [];
  const values = noiseAliases(level);
  return [{ OR: [{ vibes: { hasSome: values } }, { vibesEn: { hasSome: values } }] }];
}

export function addNoiseFilter(parts: Prisma.Sql[], level?: NoiseLevel) {
  if (!level) return;
  const values = Prisma.join(noiseAliases(level));
  parts.push(
    Prisma.sql`(c.vibes && ARRAY[${values}]::text[] OR c.vibes_en && ARRAY[${values}]::text[])`,
  );
}
