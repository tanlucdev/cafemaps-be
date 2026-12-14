import {
  ExceptionFilter,
  Catch,
  ArgumentsHost,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { RateLimitException } from '../rate-limit/rate-limit';
import { Prisma } from '@prisma/client';

@Catch()
export class GlobalExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(GlobalExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse();
    const request = ctx.getRequest();

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let message: unknown = 'Internal server error, please try again';

    if (exception instanceof HttpException) {
      status = exception.getStatus();
      const res = exception.getResponse();
      if (typeof res === 'string') {
        message = res;
      } else if (typeof res === 'object' && res !== null) {
        message = (res as any).message ?? exception.message;
      }
    } else if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      this.logger.error(`Prisma error ${exception.code} on ${request.path}`, exception.message);
      if (exception.code === 'P2002') {
        status = HttpStatus.CONFLICT;
        message = 'Data already exists';
      } else if (exception.code === 'P2025') {
        status = HttpStatus.NOT_FOUND;
        message = 'Data not found';
      }
    } else if (exception instanceof Prisma.PrismaClientInitializationError) {
      this.logger.error(`Prisma init error on ${request.path}`, (exception as Error).message);
    } else {
      this.logger.error(`Unhandled exception on ${request.path}`, exception);
    }

    if (exception instanceof RateLimitException) {
      response.setHeader('Retry-After', exception.retryAfter);
      response.setHeader('Cache-Control', 'no-store');
    }

    response.status(status).json({
      statusCode: status,
      timestamp: new Date().toISOString(),
      // OAuth callback URLs contain a one-time authorization code. Keep query
      // parameters out of client responses and logs to prevent code disclosure.
      path: request.path,
      message,
    });
  }
}
