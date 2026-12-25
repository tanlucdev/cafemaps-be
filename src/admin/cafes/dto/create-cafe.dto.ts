import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
  Max,
  Min,
  ValidateNested,
  ValidateIf,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { cafeProvinceCodes, type CafeProvinceCode } from '../../../cafes/dto/cafe-province-filter.dto';

function parseOptionalBoolean({ obj, key, value }: any) {
  const raw = obj?.[key] ?? value;

  if (raw === undefined || raw === null || raw === '') return undefined;
  if (raw === true || raw === 'true' || raw === 1 || raw === '1') return true;
  if (raw === false || raw === 'false' || raw === 0 || raw === '0') return false;

  return raw;
}

function emptyTextToNull({ value }: any) {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

class CafeImageCropDto {
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(100)
  x: number;

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(100)
  y: number;
}

export class CreateCafeDto {
  @ApiPropertyOptional({ enum: ['community', 'owner'] })
  @IsOptional()
  @IsIn(['community', 'owner'])
  submissionType?: 'community' | 'owner';

  @ApiPropertyOptional({ description: 'Submission draft payload; ignored by cafe writes' })
  @IsOptional()
  @IsObject()
  payload?: Record<string, unknown> | null;

  @ApiProperty({ example: 'The Workshop Coffee' })
  @IsString()
  @MaxLength(200)
  name: string;

  @ApiPropertyOptional({ example: 'Morning Coffee' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  nameEn?: string | null;

  @ApiPropertyOptional({ description: 'Auto-generated from name if not provided' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  slug?: string;

  @ApiPropertyOptional({ example: '27 Ngo Duc Ke, District 1' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  address?: string;

  @ApiPropertyOptional({ example: '27 Ngo Duc Ke, Ben Nghe Ward, District 1' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  addressEn?: string | null;

  @ApiPropertyOptional({
    type: String,
    enum: cafeProvinceCodes,
    nullable: true,
    description: 'Province code as a string. Omit in PATCH to keep the value or send null to clear it.',
  })
  @Transform(({ obj, key }) => obj[key], { toClassOnly: true })
  @IsOptional()
  @IsIn(cafeProvinceCodes)
  provinceCode?: CafeProvinceCode | null;

  @ApiPropertyOptional({ example: 'District 1' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  district?: string;

  @ApiPropertyOptional({ example: 'District 1' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  districtEn?: string | null;

  @ApiPropertyOptional({ example: 10.7761, description: 'Latitude used to set PostGIS location' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  lat?: number;

  @ApiPropertyOptional({ example: 106.7026, description: 'Longitude used to set PostGIS location' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  lng?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  googlePlaceId?: string;

  @ApiPropertyOptional({ example: 'https://maps.google.com/...' })
  @IsOptional()
  @IsString()
  googleMapsUrl?: string;

  @ApiPropertyOptional({ example: '07:00' })
  @IsOptional()
  @IsString()
  openingTime?: string;

  @ApiPropertyOptional({ example: '22:00' })
  @IsOptional()
  @IsString()
  closingTime?: string;

  @ApiPropertyOptional({ example: 50000, description: 'Minimum price (VND)' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  priceMin?: number;

  @ApiPropertyOptional({
    example: 100000,
    description: 'Maximum price (VND), null = above this range',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  priceMax?: number;

  @ApiPropertyOptional({ example: 1234, description: 'Cafe detail view count' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  viewCount?: number;

  @ApiPropertyOptional({ example: 'Impressive industrial space' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  oneLiner?: string;

  @ApiPropertyOptional({ example: 'A striking industrial space for specialty coffee' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  oneLinerEn?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  descriptionEn?: string | null;

  @ApiPropertyOptional({ example: 'Cold Brew' })
  @IsOptional()
  @Transform(emptyTextToNull)
  @IsString()
  signatureDrink?: string | null;

  @ApiPropertyOptional({ example: 'Cold Brew' })
  @IsOptional()
  @Transform(emptyTextToNull)
  @IsString()
  signatureDrinkEn?: string | null;

  @ApiPropertyOptional({ type: [String], example: ['quiet', 'vintage'] })
  @IsOptional()
  @IsArray()
  vibes?: string[];

  @ApiPropertyOptional({ type: [String], example: ['quiet', 'vintage'] })
  @IsOptional()
  @IsArray()
  vibesEn?: string[];

  @ApiPropertyOptional({ type: [String], example: ['work', 'study'] })
  @IsOptional()
  @IsArray()
  purposes?: string[];

  @ApiPropertyOptional({ type: [String], example: ['work', 'study'] })
  @IsOptional()
  @IsArray()
  purposesEn?: string[];

  @ApiPropertyOptional({ type: [String], example: ['wifi', 'power outlets'] })
  @IsOptional()
  @IsArray()
  amenities?: string[];

  @ApiPropertyOptional({ type: [String], example: ['wifi', 'power outlets'] })
  @IsOptional()
  @IsArray()
  amenitiesEn?: string[];

  @ApiPropertyOptional({ type: [String], example: ['outdoor', 'smoking'] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  tags?: string[];

  @ApiPropertyOptional({ type: [String], example: ['outdoor', 'smoking'] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  tagsEn?: string[];

  @ApiPropertyOptional({ example: 'Basement parking available' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  parkingLocation?: string | null;

  @ApiPropertyOptional({ example: 'Basement parking available' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  parkingLocationEn?: string | null;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  images?: string[];

  @ApiPropertyOptional({ type: [String], example: ['landscape', 'portrait'] })
  @IsOptional()
  @IsArray()
  imageOrientations?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  coverImage?: string;

  @ApiPropertyOptional({ example: { x: 50, y: 50 }, nullable: true })
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => CafeImageCropDto)
  coverImageCrop?: CafeImageCropDto | null;

  @ApiPropertyOptional({ description: 'Dedicated cafe menu image URL' })
  @IsOptional()
  @IsString()
  menuImage?: string | null;

  @ApiPropertyOptional({ type: [String], nullable: true })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  menuImages?: string[] | null;

  @ApiPropertyOptional({ example: 'https://instagram.com/...' })
  @IsOptional()
  @IsString()
  instagramUrl?: string;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @Transform(parseOptionalBoolean)
  @IsBoolean()
  isFeatured?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => {
    if (value === null || value === '' || value === undefined || value === 0 || value === '0') {
      return null;
    }
    const n = Number(value);
    return isNaN(n) ? null : n;
  })
  @ValidateIf((_, value) => value !== null && value !== undefined)
  @IsInt()
  @Min(1)
  featuredOrder?: number | null;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @Transform(parseOptionalBoolean)
  @IsBoolean()
  isPublished?: boolean;
}
