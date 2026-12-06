import {
  Body,
  Controller,
  Delete,
  FileValidator,
  Get,
  MaxFileSizeValidator,
  Param,
  ParseFilePipe,
  Patch,
  Post,
  Put,
  Query,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiExtraModels, ApiOkResponse, ApiOperation, ApiTags, getSchemaPath } from '@nestjs/swagger';
import type {} from 'multer';
import { Roles } from '../../common/decorators/roles.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { CafeGeographyDto } from '../../cafes/geography';
import { AdminCafesService } from './admin-cafes.service';
import { AdminCafeFilterDto } from './dto/admin-cafe-filter.dto';
import { CreateCafeDto } from './dto/create-cafe.dto';
import { DeleteCafeImageDto } from './dto/delete-cafe-image.dto';
import { ImportCafeImagesDto } from './dto/import-cafe-images.dto';

import { ReorderCafeImagesDto } from './dto/reorder-cafe-images.dto';
import { ToggleFeatureDto } from './dto/toggle-feature.dto';
import { UpdateCafeDto } from './dto/update-cafe.dto';
import { BulkHideDto } from '../dto/bulk-hide.dto';

type UploadedFile = Express.Multer.File;

const ACCEPTED_IMAGE_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif',
  'image/heic-sequence',
  'image/heif-sequence',
  'image/avif',
  'image/tiff',
]);

const ACCEPTED_IMAGE_EXTENSIONS = /\.(jpe?g|png|webp|heic|heics|heif|heifs|avif|tiff?)$/i;
const MAX_IMAGE_BYTES = 25 * 1024 * 1024;

export class ImageUploadFileValidator extends FileValidator<Record<string, never>> {
  isValid(file?: UploadedFile): boolean {
    if (!file) return false;
    return (
      ACCEPTED_IMAGE_MIME_TYPES.has(file.mimetype) ||
      ACCEPTED_IMAGE_EXTENSIONS.test(file.originalname)
    );
  }

  buildErrorMessage(): string {
    return 'File must be a JPEG, PNG, WebP, HEIC, HEIF, AVIF, or TIFF image';
  }
}

@ApiTags('Admin Cafes')
@ApiExtraModels(CafeGeographyDto)
@Controller('admin/cafes')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('ADMIN')
@ApiBearerAuth()
export class AdminCafesController {
  constructor(private readonly adminCafesService: AdminCafesService) {}

  @Get()
  @ApiOperation({ summary: 'List cafes with admin filters' })
  listCafes(@Query() filter: AdminCafeFilterDto) {
    return this.adminCafesService.listCafes(filter);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get single cafe detail' })
  @ApiOkResponse({
    description: 'Cafe detail, including all four geographic fields. Unset geographic fields are null.',
    schema: {
      allOf: [
        { $ref: getSchemaPath(CafeGeographyDto) },
        {
          type: 'object',
          required: ['id', 'isPublished', 'provinceCode', 'districtSlug', 'wardSlug', 'streetSlug'],
          properties: { id: { type: 'string', format: 'uuid' }, isPublished: { type: 'boolean' } },
        },
      ],
    },
  })
  getCafe(@Param('id') id: string) {
    return this.adminCafesService.getCafe(id);
  }

  @Post()
  @ApiOperation({ summary: 'Create a new cafe' })
  createCafe(@Body() dto: CreateCafeDto) {
    return this.adminCafesService.createCafe(dto);
  }

  @Patch('hide')
  @ApiOperation({ summary: 'Hide cafes' })
  hideCafes(@Body() dto: BulkHideDto) {
    return this.adminCafesService.hideCafes(dto.ids);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update cafe' })
  updateCafe(@Param('id') id: string, @Body() dto: UpdateCafeDto) {
    return this.adminCafesService.updateCafe(id, dto);
  }

  @Put(':id')
  @ApiOperation({ summary: 'Update cafe (legacy alias)' })
  replaceCafe(@Param('id') id: string, @Body() dto: UpdateCafeDto) {
    return this.adminCafesService.updateCafe(id, dto);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Delete cafe' })
  deleteCafe(@Param('id') id: string) {
    return this.adminCafesService.deleteCafe(id);
  }

  @Patch(':id/publish')
  @ApiOperation({ summary: 'Toggle cafe publish/unpublish' })
  togglePublish(@Param('id') id: string) {
    return this.adminCafesService.togglePublish(id);
  }

  @Patch(':id/feature')
  @ApiOperation({ summary: 'Toggle cafe featured state and featured order' })
  toggleFeature(@Param('id') id: string, @Body() dto: ToggleFeatureDto) {
    return this.adminCafesService.toggleFeature(id, dto.featuredOrder);
  }

  @Post(':id/images')
  @ApiOperation({ summary: 'Upload image for cafe' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } } },
  })
  @UseInterceptors(FileInterceptor('file'))
  uploadImage(
    @Param('id') id: string,
    @Query('cover') cover: string,
    @UploadedFile(
      new ParseFilePipe({
        validators: [
          new MaxFileSizeValidator({ maxSize: MAX_IMAGE_BYTES }),
          new ImageUploadFileValidator({}),
        ],
      }),
    )
    file: UploadedFile,
  ) {
    return this.adminCafesService.uploadCafeImage(id, file, cover === 'true');
  }

  @Post(':id/menu')
  @ApiOperation({ summary: 'Upload dedicated menu image for cafe' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } } },
  })
  @UseInterceptors(FileInterceptor('file'))
  uploadMenuImage(
    @Param('id') id: string,
    @UploadedFile(
      new ParseFilePipe({
        validators: [
          new MaxFileSizeValidator({ maxSize: MAX_IMAGE_BYTES }),
          new ImageUploadFileValidator({}),
        ],
      }),
    )
    file: UploadedFile,
  ) {
    return this.adminCafesService.uploadCafeMenuImage(id, file);
  }

  @Post(':id/images/import')
  @ApiOperation({ summary: 'Import cafe images from direct image URLs' })
  importImages(@Param('id') id: string, @Body() dto: ImportCafeImagesDto) {
    return this.adminCafesService.importCafeImagesFromUrls(id, dto.urls, dto.cover === true);
  }

  @Delete(':id/images')
  @ApiOperation({ summary: 'Delete image from cafe' })
  deleteImage(@Param('id') id: string, @Body() dto: DeleteCafeImageDto) {
    return this.adminCafesService.deleteCafeImage(id, dto.imageUrl);
  }

  @Patch(':id/images/reorder')
  @ApiOperation({ summary: 'Reorder cafe images' })
  reorderImages(@Param('id') id: string, @Body() dto: ReorderCafeImagesDto) {
    return this.adminCafesService.reorderCafeImages(id, dto.imageUrls);
  }
}
