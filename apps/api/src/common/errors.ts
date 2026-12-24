import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { ApiErrorCode, ApiErrorEnvelope } from '@vidora/contracts';
import type { Request, Response } from 'express';

export class AppError extends HttpException {
  readonly code: ApiErrorCode;
  readonly retryable: boolean;
  readonly details?: Record<string, unknown>;

  constructor(
    code: ApiErrorCode,
    message: string,
    status: number,
    options: { retryable?: boolean; details?: Record<string, unknown> } = {},
  ) {
    super(message, status);
    this.code = code;
    this.retryable = options.retryable ?? false;
    this.details = options.details;
  }
}

@Catch()
export class GlobalExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(GlobalExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const res = ctx.getResponse<Response>();
    const req = ctx.getRequest<Request & { requestId?: string }>();
    const requestId = req.requestId ?? 'unknown';

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let code: ApiErrorCode = 'INTERNAL_ERROR';
    let message = 'An unexpected error occurred. Please try again.';
    let retryable = true;
    let details: Record<string, unknown> | undefined;

    if (exception instanceof AppError) {
      status = exception.getStatus();
      code = exception.code;
      message = exception.message;
      retryable = exception.retryable;
      details = exception.details;
    } else if (exception instanceof HttpException) {
      status = exception.getStatus();
      if (status === HttpStatus.TOO_MANY_REQUESTS) {
        code = 'RATE_LIMITED';
        message = 'Too many requests. Please slow down and try again shortly.';
        retryable = true;
      } else if (status === HttpStatus.UNAUTHORIZED) {
        code = 'UNAUTHORIZED';
        message = 'Authentication is required.';
        retryable = false;
      } else if (status === HttpStatus.FORBIDDEN) {
        code = 'FORBIDDEN';
        message = 'You do not have permission to access this resource.';
        retryable = false;
      } else if (status === HttpStatus.NOT_FOUND) {
        code = 'NOT_FOUND';
        message = 'Requested resource was not found.';
        retryable = false;
      } else if (status === HttpStatus.BAD_REQUEST) {
        code = 'VALIDATION_ERROR';
        message = exception.message;
        retryable = false;
      } else {
        message = exception.message;
        retryable = status >= 500;
      }
    } else {
      this.logger.error(
        JSON.stringify({
          event: 'unhandled_exception',
          requestId,
          method: req.method,
          path: req.url,
          error: exception instanceof Error ? exception.message : String(exception),
        }),
      );
    }

    const envelope: ApiErrorEnvelope = {
      code,
      message,
      requestId,
      retryable,
      ...(details ? { details } : {}),
    };

    res.status(status).json(envelope);
  }
}

