import { Body, Controller, ForbiddenException, Header, HttpCode, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { CafeDetailAccessService } from '../../cafe-detail-access/cafe-detail-access.service';
import { CafeAiSearchDto } from './cafe-ai-search.dto';
import { CafeAiSearchService } from './cafe-ai-search.service';

@ApiTags('Cafes')
@Controller('cafes/ai-search')
export class CafeAiSearchController {
  constructor(
    private readonly service: CafeAiSearchService,
    private readonly detailAccess: CafeDetailAccessService,
  ) {}

  @Post()
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  @ApiOperation({ summary: 'Chat with CafeMaps Plus and search the public catalog' })
  @ApiResponse({
    status: 200,
    description:
      'Chat reply, results, count, needs_location or clarify. Shows at most five public cafe previews.',
  })
  @ApiResponse({ status: 400, description: 'Invalid query, coordinates or radius' })
  @ApiResponse({ status: 401, description: 'Sign-in required' })
  @ApiResponse({ status: 403, description: 'Active CafeMaps Plus pass required' })
  @ApiResponse({ status: 404, description: 'Feature disabled' })
  @ApiResponse({ status: 429, description: 'Search rate limit exceeded' })
  @ApiResponse({ status: 503, description: 'Query interpretation unavailable' })
  async search(@Body() dto: CafeAiSearchDto, @CurrentUser() user: { id: string }) {
    if (!(await this.detailAccess.pass(user))) {
      throw new ForbiddenException('CAFE_AI_PLUS_REQUIRED');
    }
    return this.service.search(dto);
  }
}
