import { RateLimit } from '../common/rate-limit/rate-limit';
import { Body, Controller, Post, Req } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Request } from 'express';
import { CreateFeedbackDto } from './dto/create-feedback.dto';
import { FeedbackService } from './feedback.service';

@ApiTags('Feedback')
@Controller('feedback')
export class FeedbackController {
  constructor(private readonly feedbackService: FeedbackService) {}

  @Post()
  @RateLimit('feedback')
  @ApiOperation({ summary: 'Submit public feedback' })
  create(@Body() dto: CreateFeedbackDto, @Req() request: Request) {
    return this.feedbackService.create(dto, request.header('user-agent'));
  }
}
