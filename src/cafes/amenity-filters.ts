import { Prisma } from '@prisma/client';

export const AMENITY_KEYS = [
  'wifi',
  'power_outlets',
  'air_conditioning',
  'parking',
  'pet_friendly',
  'has_cats',
  'private_space',
] as const;
export type AmenityKey = (typeof AMENITY_KEYS)[number];

const definitions: Record<AmenityKey, { positive: string[]; negative: string[] }> = {
  wifi: {
    positive: ['WiFi', 'Wi-Fi', 'wifi', 'wi-fi', 'Wi Fi'],
    negative: ['Không WiFi', 'No WiFi', 'không có wifi', 'no wi-fi'],
  },
  power_outlets: {
    positive: ['Ổ cắm', 'ổ cắm điện', 'Power outlets', 'power outlet', 'outlets'],
    negative: ['không có ổ cắm', 'không ổ cắm', 'no power outlets', 'no outlets'],
  },
  air_conditioning: {
    positive: ['điều hoà', 'điều hòa', 'Máy lạnh', 'Air conditioning', 'air-conditioned'],
    negative: ['không điều hoà', 'không điều hòa', 'no air conditioning'],
  },
  parking: {
    positive: ['Chỗ đậu xe', 'chỗ gửi xe', 'Parking'],
    negative: ['không có chỗ đậu xe', 'không có chỗ gửi xe', 'no parking'],
  },
  pet_friendly: {
    positive: ['Thú cưng', 'Pet-friendly', 'pet friendly', 'cho mang thú cưng'],
    negative: ['không cho thú cưng', 'no pets', 'pets not allowed'],
  },
  has_cats: {
    positive: ['mèo', 'Có mèo', 'Cats on site'],
    negative: ['Không có mèo', 'No cats on site'],
  },
  private_space: {
    positive: ['Không gian riêng', 'Private space', 'Phòng riêng', 'private room'],
    negative: ['không có phòng riêng', 'no private space', 'no private room'],
  },
};

function variants(values: string[]) {
  return [
    ...new Set(
      values.flatMap((value) => [
        value,
        value.toLowerCase(),
        value.toUpperCase(),
        value.charAt(0).toUpperCase() + value.slice(1),
      ]),
    ),
  ];
}

export function amenityAliases(key: AmenityKey) {
  return {
    positive: variants(definitions[key].positive),
    negative: variants(definitions[key].negative),
  };
}

export function amenityWhere(keys: AmenityKey[] = []): Prisma.CafeWhereInput[] {
  return keys.map((key) => {
    const { positive, negative } = amenityAliases(key);
    return {
      OR: [{ amenities: { hasSome: positive } }, { amenitiesEn: { hasSome: positive } }],
      // SQL NULL && array is NULL, so a bare NOT would drop cafes with one NULL column.
      AND: [
        { OR: [{ amenities: { equals: null } }, { NOT: { amenities: { hasSome: negative } } }] },
        {
          OR: [{ amenitiesEn: { equals: null } }, { NOT: { amenitiesEn: { hasSome: negative } } }],
        },
      ],
    };
  });
}

export function addAmenityFilters(parts: Prisma.Sql[], keys: AmenityKey[] = []) {
  for (const key of keys) {
    const { positive, negative } = amenityAliases(key);
    parts.push(Prisma.sql`(
      (c.amenities && ARRAY[${Prisma.join(positive)}]::text[] OR c.amenities_en && ARRAY[${Prisma.join(positive)}]::text[])
      AND NOT (COALESCE(c.amenities && ARRAY[${Prisma.join(negative)}]::text[], false) OR COALESCE(c.amenities_en && ARRAY[${Prisma.join(negative)}]::text[], false))
    )`);
  }
}
