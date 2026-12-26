import { Body, Controller, Header, HttpCode, Post } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { CafeAiSearchDto } from './cafe-ai-search.dto';
import { CafeAiSearchService } from './cafe-ai-search.service';

@ApiTags('Cafes')
@Controller('cafes/ai-search')
export class CafeAiSearchController {
  constructor(private readonly service: CafeAiSearchService) {}

  @Post()
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  @ApiOperation({ summary: 'Chat with CafeMaps or look up public cafes' })
  @ApiResponse({
    status: 200,
    description:
      'Chat reply, results, count, needs_location or clarify. Shows at most five public cafe previews.',
  })
  @ApiResponse({ status: 400, description: 'Invalid query, coordinates or radius' })
  @ApiResponse({ status: 404, description: 'Feature disabled' })
  @ApiResponse({ status: 429, description: 'Search rate limit exceeded' })
  @ApiResponse({ status: 503, description: 'Query interpretation unavailable' })
  search(@Body() dto: CafeAiSearchDto) {
    return this.service.search(dto);
  }
}
