import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, TransformFnParams } from 'class-transformer';
import { IsIn, IsOptional, Matches, MaxLength } from 'class-validator';

const provinces = [
  ['01', 'Hà Nội', 'ha-noi'],
  ['04', 'Cao Bằng', 'cao-bang'],
  ['08', 'Tuyên Quang', 'tuyen-quang'],
  ['10', 'Lào Cai', 'lao-cai'],
  ['11', 'Điện Biên', 'dien-bien'],
  ['12', 'Lai Châu', 'lai-chau'],
  ['14', 'Sơn La', 'son-la'],
  ['20', 'Lạng Sơn', 'lang-son'],
  ['22', 'Quảng Ninh', 'quang-ninh'],
  ['19', 'Thái Nguyên', 'thai-nguyen'],
  ['24', 'Bắc Ninh', 'bac-ninh'],
  ['25', 'Phú Thọ', 'phu-tho'],
  ['31', 'Hải Phòng', 'hai-phong'],
  ['33', 'Hưng Yên', 'hung-yen'],
  ['35', 'Ninh Bình', 'ninh-binh'],
  ['38', 'Thanh Hóa', 'thanh-hoa'],
  ['40', 'Nghệ An', 'nghe-an'],
  ['42', 'Hà Tĩnh', 'ha-tinh'],
  ['45', 'Quảng Trị', 'quang-tri'],
  ['46', 'Huế', 'hue'],
  ['48', 'Đà Nẵng', 'da-nang'],
  ['51', 'Quảng Ngãi', 'quang-ngai'],
  ['52', 'Gia Lai', 'gia-lai'],
  ['56', 'Khánh Hòa', 'khanh-hoa'],
  ['66', 'Đắk Lắk', 'dak-lak'],
  ['68', 'Lâm Đồng', 'lam-dong'],
  ['75', 'Đồng Nai', 'dong-nai'],
  ['79', 'TP.HCM', 'ho-chi-minh'],
  ['80', 'Tây Ninh', 'tay-ninh'],
  ['86', 'Vĩnh Long', 'vinh-long'],
  ['87', 'Đồng Tháp', 'dong-thap'],
  ['89', 'An Giang', 'an-giang'],
  ['92', 'Cần Thơ', 'can-tho'],
  ['96', 'Cà Mau', 'ca-mau']
] as const;

export const provinceCatalog = provinces.map(([code, name, slug]) => ({
  code, name, slug, formerProvinces: [],
}));
export const provinceCodes = new Set<string>(provinces.map(([code]) => code));

const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const rawGeographyValue = ({ obj, key }: TransformFnParams) => obj[key];

export class CafeGeographyDto {
  @ApiPropertyOptional({ type: String, enum: [...provinceCodes], example: '01', nullable: true })
  @Transform(rawGeographyValue, { toClassOnly: true })
  @IsOptional()
  @IsIn([...provinceCodes])
  provinceCode?: string | null;

  @ApiPropertyOptional({ type: String, pattern: slugPattern.source, maxLength: 120, example: 'cau-giay', nullable: true })
  @Transform(rawGeographyValue, { toClassOnly: true })
  @IsOptional()
  @MaxLength(120)
  @Matches(slugPattern)
  districtSlug?: string | null;

  @ApiPropertyOptional({ type: String, pattern: slugPattern.source, maxLength: 120, example: 'dich-vong', nullable: true })
  @Transform(rawGeographyValue, { toClassOnly: true })
  @IsOptional()
  @MaxLength(120)
  @Matches(slugPattern)
  wardSlug?: string | null;

  @ApiPropertyOptional({ type: String, pattern: slugPattern.source, maxLength: 160, example: 'tran-thai-tong', nullable: true })
  @Transform(rawGeographyValue, { toClassOnly: true })
  @IsOptional()
  @MaxLength(160)
  @Matches(slugPattern)
  streetSlug?: string | null;
}
