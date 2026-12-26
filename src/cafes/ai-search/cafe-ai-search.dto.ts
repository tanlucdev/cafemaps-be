import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsIn, IsNumber, IsString, Length, Max, Min, ValidateIf } from 'class-validator';

const trimText = ({ obj }: { obj: { query?: unknown } }) =>
  typeof obj.query === 'string' ? obj.query.trim() : obj.query;

export class CafeAiSearchDto {
  @ApiProperty({ example: 'Quán gần tôi, giá nước 50–100k, yên tĩnh', maxLength: 400 })
  @Transform(trimText)
  @IsString()
  @Length(1, 400)
  query: string;

  @ApiPropertyOptional({
    description: 'Serialized summary of the last successful chat turn',
    maxLength: 1800,
  })
  @Transform(({ obj }) => obj.context)
  @ValidateIf((dto) => dto.context !== undefined)
  @IsString()
  @Length(1, 1800)
  context?: string;

  @ApiPropertyOptional({ description: 'Earlier turn summaries, oldest first', type: [String], maxItems: 6 })
  @ValidateIf((dto) => dto.history !== undefined)
  @IsArray()
  @ArrayMaxSize(6)
  @IsString({ each: true })
  @Length(1, 1800, { each: true })
  history?: string[];

  @ApiProperty({ enum: ['vi', 'en'] })
  @IsIn(['vi', 'en'])
  locale: 'vi' | 'en';

  @ApiPropertyOptional()
  @Transform(({ obj }) => obj.latitude)
  @ValidateIf((dto) => dto.latitude !== undefined || dto.longitude !== undefined)
  @IsNumber()
  @Min(-90)
  @Max(90)
  latitude?: number;

  @ApiPropertyOptional()
  @Transform(({ obj }) => obj.longitude)
  @ValidateIf((dto) => dto.latitude !== undefined || dto.longitude !== undefined)
  @IsNumber()
  @Min(-180)
  @Max(180)
  longitude?: number;

  @ApiPropertyOptional({ minimum: 0.1, maximum: 50 })
  @Transform(({ obj }) => obj.radiusKm)
  @ValidateIf((dto) => dto.radiusKm !== undefined)
  @IsNumber()
  @Min(0.1)
  @Max(50)
  radiusKm?: number;
}
