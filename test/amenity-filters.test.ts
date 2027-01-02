import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { Prisma } from '@prisma/client';
import { CafeFilterDto } from '../src/cafes/dto/cafe-filter.dto';
import { CafeMapDto } from '../src/cafes/dto/cafe-map.dto';
import { addAmenityFilters, amenityAliases, amenityWhere } from '../src/cafes/amenity-filters';
import { addCafeListFilters } from '../src/cafes/cafe-list-filters.query';
import { catalogFields } from '../src/cafes/discovery-catalog';

test('amenity contract trims and deduplicates canonical keys for list and map DTOs', () => {
  const dto = plainToInstance(CafeFilterDto, { amenities: ' wifi,power_outlets,wifi ' });
  assert.deepEqual(validateSync(dto, { whitelist: true, forbidNonWhitelisted: true }), []);
  assert.deepEqual(dto.amenities, ['wifi', 'power_outlets']);
  const all = plainToInstance(CafeFilterDto, {
    amenities: 'wifi,power_outlets,air_conditioning,parking,pet_friendly,private_space,has_cats',
  });
  assert.deepEqual(validateSync(all), []);
  const map = plainToInstance(CafeMapDto, {
    amenities: 'wifi',
    west: '106',
    south: '10',
    east: '107',
    north: '11',
  });
  assert.deepEqual(validateSync(map, { whitelist: true, forbidNonWhitelisted: true }), []);
  assert.deepEqual(map.amenities, ['wifi']);
});

test('amenity contract rejects unknown, empty, malformed and oversized selections', () => {
  for (const amenities of [
    'WiFi',
    'unknown',
    '',
    'wifi,',
    [],
    [null],
    [1],
    {},
    Array(8).fill('wifi'),
  ]) {
    const dto = plainToInstance(CafeFilterDto, { amenities });
    assert.ok(validateSync(dto).length > 0, JSON.stringify(amenities));
  }
});

test('aliases include audited labels but never confuse a negative label for a positive', () => {
  const wifi = amenityAliases('wifi');
  assert.ok(wifi.positive.includes('WiFi'));
  assert.ok(wifi.positive.includes('wifi'));
  assert.ok(wifi.negative.includes('Không WiFi'));
  assert.equal(wifi.positive.includes('Không WiFi'), false);
  assert.ok(amenityAliases('has_cats').positive.includes('mèo'));
  assert.ok(amenityAliases('has_cats').negative.includes('No cats on site'));
  assert.ok(!amenityAliases('has_cats').positive.includes('Pet-friendly'));
  assert.ok(amenityAliases('power_outlets').positive.includes('Power outlets'));
  assert.ok(amenityAliases('air_conditioning').positive.includes('Máy lạnh'));
});

test('SQL and Prisma require each selected amenity and reject contradictory negatives', () => {
  const parts: Prisma.Sql[] = [];
  addAmenityFilters(parts, ['wifi', 'power_outlets']);
  assert.equal(parts.length, 2);
  for (const part of parts) {
    assert.match(part.text, /c\.amenities && ARRAY/);
    assert.match(part.text, /c\.amenities_en && ARRAY/);
    assert.match(part.text, /AND NOT/);
    assert.equal(part.text.includes('WiFi'), false);
  }
  const where = amenityWhere(['wifi', 'power_outlets']);
  assert.equal(where.length, 2);
  assert.ok(where.every((item) => item.OR && item.AND));
  const shared: Prisma.Sql[] = [];
  addCafeListFilters(shared, { amenities: ['wifi', 'power_outlets'] });
  assert.equal(shared.length, 2);
  assert.deepEqual(
    shared.map((part) => part.values),
    parts.map((part) => part.values),
  );
  assert.deepEqual(amenityWhere(), []);
});

test('cat catalog reads both arrays and excludes negatives, pets and empty data', () => {
  const base = {
    district: '',
    districtEn: null,
    vibes: [],
    vibesEn: [],
    purposes: [],
    purposesEn: [],
    tags: [],
    tagsEn: [],
  };
  for (const [amenities, amenitiesEn, expected] of [
    [['mèo'], [], true],
    [[], ['mèo'], true],
    [[], ['Cats on site'], true],
    [['Có mèo'], ['No cats on site'], false],
    [['Thú cưng'], ['Pet-friendly'], false],
    [[], [], false],
  ] as const) {
    assert.equal(
      catalogFields({ ...base, amenities, amenitiesEn } as any).amenities.includes('has_cats'),
      expected,
    );
  }
});
