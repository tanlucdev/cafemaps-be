import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional } from 'class-validator';

// ponytail: three supported cities; use a managed catalog when codes need to change independently.
export const cafeProvinces = [
  { code: '79', name: 'Hồ Chí Minh', slug: 'ho-chi-minh' },
  { code: '01', name: 'Hà Nội', slug: 'ha-noi' },
  { code: '48', name: 'Đà Nẵng', slug: 'da-nang' },
] as const;

export const cafeProvinceCodes = cafeProvinces.map(({ code }) => code);
export type CafeProvinceCode = (typeof cafeProvinceCodes)[number];

export class CafeProvinceFilterDto {
  @ApiPropertyOptional({
    type: String,
    enum: cafeProvinceCodes,
    description:
      'Filter by one city. Omit to include cafes in all areas and cafes without a province.',
  })
  @IsOptional()
  @IsIn(cafeProvinceCodes)
  provinceCode?: CafeProvinceCode;
}
