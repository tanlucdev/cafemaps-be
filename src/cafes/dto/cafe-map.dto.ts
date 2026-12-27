import { ApiProperty, ApiPropertyOptional, PickType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsNumberString, IsOptional, IsUUID, Max, Min } from 'class-validator';

import { CafeFilterDto } from './cafe-filter.dto';

export class CafeMapDto extends PickType(CafeFilterDto, [
  'locale',
  'search',
  'purposes',
  'vibes',
  'tags',
  'amenities',
  'noiseLevel',
  'district',
  'districts',
  'provinceCode',
  'priceRange',
  'openNow',
  'hours',
  'lat',
  'lng',
  'radius',
] as const) {
  @ApiProperty({ example: '106.65' })
  @IsNumberString()
  west!: string;

  @ApiProperty({ example: '10.72' })
  @IsNumberString()
  south!: string;

  @ApiProperty({ example: '106.78' })
  @IsNumberString()
  east!: string;

  @ApiProperty({ example: '10.85' })
  @IsNumberString()
  north!: string;

  @ApiPropertyOptional({ description: 'The previous page’s nextCursor' })
  @IsOptional()
  @IsUUID()
  cursor?: string;

  @ApiPropertyOptional({ default: 100, minimum: 1, maximum: 200 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit = 100;
}
