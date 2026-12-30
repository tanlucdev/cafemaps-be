import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type {} from 'multer';
import slugify from 'slugify';
import { PrismaService } from '../../prisma/prisma.service';
import { StorageService } from '../../storage/storage.service';
import { AdminCafeFilterDto } from './dto/admin-cafe-filter.dto';
import { CreateCafeDto } from './dto/create-cafe.dto';
import { UpdateCafeDto } from './dto/update-cafe.dto';
import { syncLocalizedArrays } from './localized-arrays';
import { CafeRevalidateService } from './cafe-revalidate.service';

type UploadedFile = Express.Multer.File;
const MAX_CAFE_IMAGES = 12;
const DEFAULT_COVER_IMAGE_CROP = { x: 50, y: 50 };

function parseTimeString(time: string | null | undefined): Date | null {
  if (!time) return null;
  const [hours, minutes] = time.split(':').map(Number);
  const d = new Date(0);
  d.setUTCHours(hours, minutes, 0, 0);
  return d;
}

function normalizeFeaturedFields<
  T extends { isFeatured?: boolean | null; featuredOrder?: number | null },
>(data: T) {
  if (data.isFeatured === false) {
    data.featuredOrder = null;
  }

  return data;
}

function normalizeCafeWriteData<T extends { coverImageCrop?: { x: number; y: number } | null }>(
  data: T,
) {
  if (data.coverImageCrop) {
    data.coverImageCrop = { x: data.coverImageCrop.x, y: data.coverImageCrop.y };
  }

  return syncLocalizedArrays(normalizeFeaturedFields(normalizeMenuFields(data as any)));
}

function normalizeMenuFields<T extends { menuImage?: string | null; menuImages?: string[] | null }>(
  data: T,
) {
  if (Object.prototype.hasOwnProperty.call(data, 'menuImages') && data.menuImages !== undefined) {
    data.menuImages = normalizeMenuImages(data.menuImages);
    data.menuImage = data.menuImages[0] ?? null;
  } else if (Object.prototype.hasOwnProperty.call(data, 'menuImage')) {
    const menuImage = typeof data.menuImage === 'string' ? data.menuImage.trim() : null;
    data.menuImage = menuImage || null;
    data.menuImages = menuImage ? [menuImage] : [];
  }

  return data;
}

function normalizeMenuImages(urls?: string[] | null) {
  return (urls ?? []).map((url) => url.trim()).filter(Boolean);
}

@Injectable()
export class AdminCafesService {
  constructor(
    private prisma: PrismaService,
    private storage: StorageService,
    private revalidate: CafeRevalidateService,
  ) {}

  async listCafes(filter: AdminCafeFilterDto) {
    const { district, districts, vibes, priceMin, priceMax, sort, is_published, is_featured, search, page = 1, limit = 10 } = filter;

    const and: any[] = [];
    if (district !== undefined) {
      and.push({ OR: [{ district }, { districtEn: district }] });
    }
    const districtList = districts?.split(',').map((value) => value.trim()).filter(Boolean) ?? [];
    const vibeList = vibes?.split(',').map((value) => value.trim()).filter(Boolean) ?? [];
    if (districtList.length) and.push({ district: { in: districtList } });
    if (vibeList.length) and.push({ vibes: { hasSome: vibeList } });
    if (priceMin !== undefined) and.push(priceMin === 0 ? { OR: [{ priceMin: { gte: 0 } }, { priceMin: null }] } : { priceMin: { gte: priceMin } });
    if (priceMax !== undefined) and.push({ OR: [{ priceMax: { lte: priceMax } }, { priceMax: null }] });
    if (search) {
      and.push({
        OR: [
          { name: { contains: search, mode: 'insensitive' } },
          { nameEn: { contains: search, mode: 'insensitive' } },
          { district: { contains: search, mode: 'insensitive' } },
          { address: { contains: search, mode: 'insensitive' } },
          { addressEn: { contains: search, mode: 'insensitive' } },
          { oneLiner: { contains: search, mode: 'insensitive' } },
          { oneLinerEn: { contains: search, mode: 'insensitive' } },
        ],
      });
    }

    const where: any = {
      isHidden: false,
      ...(filter.provinceCode && { provinceCode: filter.provinceCode }),
      ...(is_published !== undefined && { isPublished: is_published }),
      ...(is_featured !== undefined && { isFeatured: is_featured }),
      ...(and.length && { AND: and }),
    };

    const orderBy: any = {
      oldest: [{ createdAt: 'asc' }, { id: 'asc' }],
      alpha: [{ name: 'asc' }, { id: 'asc' }],
      alpha_z: [{ name: 'desc' }, { id: 'desc' }],
      price_asc: [{ priceMin: { sort: 'asc', nulls: 'first' } }, { id: 'asc' }],
      price_desc: [{ priceMin: { sort: 'desc', nulls: 'last' } }, { id: 'desc' }],
    };
    const [data, total] = await Promise.all([
      this.prisma.cafe.findMany({
        where,
        skip: (page - 1) * limit,
        take: limit,
        orderBy: orderBy[sort ?? ''] ?? [{ createdAt: 'desc' }, { id: 'desc' }],
        select: {
          id: true,
          name: true,
          nameEn: true,
          slug: true,
          address: true,
          addressEn: true,
          provinceCode: true,
          district: true,
          districtEn: true,
          priceMin: true,
          priceMax: true,
          oneLiner: true,
          oneLinerEn: true,
          parkingLocation: true,
          parkingLocationEn: true,
          vibes: true,
          vibesEn: true,
          purposes: true,
          purposesEn: true,
          amenities: true,
          amenitiesEn: true,
          tags: true,
          tagsEn: true,
          isFeatured: true,
          featuredOrder: true,
          isPublished: true,
          viewCount: true,
          coverImage: true,
          coverImageCrop: true,
          menuImage: true,
          menuImages: true,
          createdAt: true,
          updatedAt: true,
        },
      }),
      this.prisma.cafe.count({ where }),
    ]);

    return {
      data,
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
    };
  }

  async getCafe(id: string) {
    return this.findCafeOrThrow(id);
  }

  async createCafe(dto: CreateCafeDto) {
    const {
      lat,
      lng,
      slug: dtoSlug,
      openingTime,
      closingTime,
      submissionType: _submissionType,
      payload: _payload,
      ...cafeData
    } = dto;
    const slug = dtoSlug || slugify(dto.name, { lower: true, locale: 'vi', strict: true });

    const cafe = await this.prisma.cafe.create({
      data: {
        ...normalizeCafeWriteData(cafeData),
        slug,
        ...(openingTime !== undefined && { openingTime: parseTimeString(openingTime) }),
        ...(closingTime !== undefined && { closingTime: parseTimeString(closingTime) }),
      },
    });

    if (lat != null && lng != null) {
      await this.prisma.$executeRaw`
        UPDATE cafes
        SET location = ST_SetSRID(ST_MakePoint(${lng}, ${lat}), 4326)::geography
        WHERE id = ${cafe.id}::uuid
      `;
    }

    await this.revalidate.trigger();
    return cafe;
  }

  async updateCafe(id: string, dto: UpdateCafeDto) {
    const existing = await this.findCafeOrThrow(id);

    const {
      lat,
      lng,
      slug: dtoSlug,
      name,
      openingTime,
      closingTime,
      submissionType: _submissionType,
      payload: _payload,
      ...rest
    } = dto;
    const data: any = normalizeCafeWriteData({ ...rest });

    if (name) {
      data.name = name;
      if (!dtoSlug) {
        data.slug = slugify(name, { lower: true, locale: 'vi', strict: true });
      }
    }
    if (dtoSlug) data.slug = dtoSlug;
    if (openingTime !== undefined) data.openingTime = parseTimeString(openingTime);
    if (closingTime !== undefined) data.closingTime = parseTimeString(closingTime);

    const cafe = await this.prisma.cafe.update({ where: { id }, data });

    if (lat != null && lng != null) {
      await this.prisma.$executeRaw`
        UPDATE cafes
        SET location = ST_SetSRID(ST_MakePoint(${lng}, ${lat}), 4326)::geography
        WHERE id = ${cafe.id}::uuid
      `;
    }

    await this.revalidate.trigger(cafe.slug || existing.slug,
      !cafe.isPublished || cafe.slug !== existing.slug ? 'remove' : 'refresh');
    return cafe;
  }

  async deleteCafe(id: string) {
    return this.hideCafes([id]);
  }

  async hideCafes(ids: string[]) {
    const result = await this.prisma.$transaction(async (tx) => {
      const visible = await tx.cafe.count({ where: { id: { in: ids }, isHidden: false } });
      if (visible !== ids.length) throw new ConflictException('Cafe selection changed');
      const result = await tx.cafe.updateMany({
        where: { id: { in: ids }, isHidden: false },
        data: { isHidden: true },
      });
      if (result.count !== ids.length) throw new ConflictException('Cafe selection changed');
      return { count: result.count };
    });
    await this.revalidate.trigger(undefined, 'remove');
    return result;
  }

  async togglePublish(id: string) {
    const cafe = await this.findCafeOrThrow(id);
    const updated = await this.prisma.cafe.update({
      where: { id },
      data: { isPublished: !cafe.isPublished },
    });
    await this.revalidate.trigger(updated.slug || cafe.slug, updated.isPublished ? 'refresh' : 'remove');
    return updated;
  }

  async toggleFeature(id: string, featuredOrder?: number | null) {
    const cafe = await this.findCafeOrThrow(id);
    const isFeatured = !cafe.isFeatured;

    const updated = await this.prisma.cafe.update({
      where: { id },
      data: {
        isFeatured,
        ...(isFeatured && featuredOrder != null ? { featuredOrder } : {}),
        ...(!isFeatured ? { featuredOrder: null } : {}),
      },
    });
    await this.revalidate.trigger(updated.slug || cafe.slug);
    return updated;
  }

  async uploadCafeImage(id: string, file: UploadedFile, setCover = false) {
    const cafe = await this.findCafeOrThrow(id);
    const url = await this.storage.uploadImage(file, `cafes/${id}`);

    const newImages = setCover ? [url, ...cafe.images] : [...cafe.images, url];
    const newOrientations = setCover
      ? ['unknown', ...(cafe.imageOrientations ?? [])]
      : [...(cafe.imageOrientations ?? []), 'unknown'];

    const updated = await this.prisma.cafe.update({
      where: { id },
      data: {
        images: newImages,
        imageOrientations: newOrientations,
        coverImage: setCover ? url : (cafe.coverImage ?? url),
        ...(setCover || !cafe.coverImage ? { coverImageCrop: DEFAULT_COVER_IMAGE_CROP } : {}),
      },
    });

    await this.revalidate.trigger(updated.slug || cafe.slug);
    return {
      url,
      images: updated.images,
      imageOrientations: updated.imageOrientations,
      coverImage: updated.coverImage,
      coverImageCrop: updated.coverImageCrop,
    };
  }

  async uploadCafeMenuImage(id: string, file: UploadedFile) {
    const cafe = await this.findCafeOrThrow(id);
    const url = await this.storage.uploadImage(file, `cafes/${id}/menu`);
    const existingMenuImages = normalizeMenuImages(
      cafe.menuImages?.length ? cafe.menuImages : cafe.menuImage ? [cafe.menuImage] : [],
    );
    const menuImages = [...existingMenuImages, url];

    const updated = await this.prisma.cafe.update({
      where: { id },
      data: { menuImage: cafe.menuImage?.trim() || menuImages[0] || null, menuImages },
    });

    await this.revalidate.trigger(updated.slug);
    return { url, menuImage: updated.menuImage, menuImages: updated.menuImages };
  }

  async importCafeImagesFromUrls(id: string, urls: string[], setCover = false) {
    const cafe = await this.findCafeOrThrow(id);
    const normalizedUrls = urls.map((url) => url.trim()).filter(Boolean);
    if (!normalizedUrls.length) {
      throw new BadRequestException('At least one image URL is required');
    }

    const availableSlots = Math.max(MAX_CAFE_IMAGES - cafe.images.length, 0);
    if (availableSlots === 0) {
      throw new BadRequestException('Cafe image gallery already has 12 images');
    }

    const urlsToImport = normalizedUrls.slice(0, availableSlots);
    const failed = normalizedUrls.slice(availableSlots).map((url) => ({
      url,
      reason: 'Cafe image gallery already has 12 images',
    }));
    const imported: string[] = [];

    for (const url of urlsToImport) {
      try {
        imported.push(await this.storage.uploadImageFromUrl(url, `cafes/${id}`));
      } catch (error) {
        failed.push({ url, reason: (error as Error).message });
      }
    }

    if (!imported.length) {
      return {
        imported,
        failed,
        images: cafe.images,
        imageOrientations: cafe.imageOrientations ?? [],
        coverImage: cafe.coverImage,
        coverImageCrop: cafe.coverImageCrop,
      };
    }

    const images = setCover ? [...imported, ...cafe.images] : [...cafe.images, ...imported];
    const importedOrientations = imported.map(() => 'unknown');
    const imageOrientations = setCover
      ? [...importedOrientations, ...(cafe.imageOrientations ?? [])]
      : [...(cafe.imageOrientations ?? []), ...importedOrientations];

    const updated = await this.prisma.cafe.update({
      where: { id },
      data: {
        images,
        imageOrientations,
        coverImage: setCover ? imported[0] : (cafe.coverImage ?? imported[0]),
        ...(setCover || !cafe.coverImage ? { coverImageCrop: DEFAULT_COVER_IMAGE_CROP } : {}),
      },
    });

    await this.revalidate.trigger(updated.slug || cafe.slug);
    return {
      imported,
      failed,
      images: updated.images,
      imageOrientations: updated.imageOrientations,
      coverImage: updated.coverImage,
      coverImageCrop: updated.coverImageCrop,
    };
  }

  async deleteCafeImage(id: string, imageUrl: string) {
    const cafe = await this.findCafeOrThrow(id);

    if (!cafe.images.includes(imageUrl)) {
      throw new BadRequestException('Image URL not found in this cafe');
    }

    await this.storage.deleteImage(imageUrl);

    const images = cafe.images.filter((url) => url !== imageUrl);
    const imageOrientations = (cafe.imageOrientations ?? []).filter(
      (_, index) => cafe.images[index] !== imageUrl,
    );
    const coverImage = cafe.coverImage === imageUrl ? (images[0] ?? null) : cafe.coverImage;
    const coverChanged = coverImage !== cafe.coverImage;

    const updated = await this.prisma.cafe.update({
      where: { id },
      data: {
        images,
        imageOrientations,
        coverImage,
        ...(coverChanged ? { coverImageCrop: coverImage ? DEFAULT_COVER_IMAGE_CROP : null } : {}),
      },
    });
    await this.revalidate.trigger(updated.slug || cafe.slug);
    return updated;
  }

  async reorderCafeImages(id: string, imageUrls: string[]) {
    const cafe = await this.findCafeOrThrow(id);

    if (imageUrls.length !== cafe.images.length) {
      throw new BadRequestException('Image order must include every existing image exactly once');
    }

    const requestedUrls = new Set(imageUrls);
    if (requestedUrls.size !== imageUrls.length) {
      throw new BadRequestException('Image order cannot contain duplicate URLs');
    }

    const existingUrls = new Set(cafe.images);
    const hasOnlyExistingImages = imageUrls.every((url) => existingUrls.has(url));
    if (!hasOnlyExistingImages) {
      throw new BadRequestException('Image order contains URLs that do not belong to this cafe');
    }

    const orientationsByUrl = new Map(
      cafe.images.map((url, index) => [url, cafe.imageOrientations?.[index] ?? 'unknown']),
    );
    const imageOrientations = imageUrls.map((url) => orientationsByUrl.get(url) ?? 'unknown');

    const coverImage = imageUrls[0] ?? null;
    const coverChanged = coverImage !== cafe.coverImage;

    const updated = await this.prisma.cafe.update({
      where: { id },
      data: {
        images: imageUrls,
        imageOrientations,
        coverImage,
        ...(coverChanged ? { coverImageCrop: coverImage ? DEFAULT_COVER_IMAGE_CROP : null } : {}),
      },
    });
    await this.revalidate.trigger(updated.slug || cafe.slug);
    return updated;
  }

  private async findCafeOrThrow(id: string) {
    const cafe = await this.prisma.cafe.findUnique({ where: { id } });
    if (!cafe || cafe.isHidden) throw new NotFoundException(`Cafe not found: ${id}`);
    return cafe;
  }
}
