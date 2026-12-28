import { Prisma } from '@prisma/client';
import { AMENITY_KEYS, amenityAliases } from './amenity-filters';
import { cafeListSelect } from './cafes.helpers';
import { NOISE_LEVELS, noiseAliases } from './noise-filters';

type ListCafe = Prisma.CafeGetPayload<{ select: typeof cafeListSelect }>;

export function catalogFields(cafe: ListCafe) {
  const vibes = [...new Set([...cafe.vibes, ...cafe.vibesEn])];
  const amenities = new Set([...cafe.amenities, ...cafe.amenitiesEn]);
  return {
    districts: [...new Set([cafe.district, cafe.districtEn].filter(Boolean))],
    vibes,
    purposes: [...new Set([...cafe.purposes, ...cafe.purposesEn])],
    tags: [...new Set([...cafe.tags, ...cafe.tagsEn])],
    amenities: AMENITY_KEYS.filter((key) => {
      const { positive, negative } = amenityAliases(key);
      return positive.some((value) => amenities.has(value)) && !negative.some((value) => amenities.has(value));
    }),
    noise: NOISE_LEVELS.filter((level) => noiseAliases(level).some((value) => vibes.includes(value))),
  };
}
