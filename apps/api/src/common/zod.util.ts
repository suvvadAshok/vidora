import { HttpStatus } from '@nestjs/common';
import type { z } from 'zod';
import { AppError } from './errors';

export function parseOrThrow<S extends z.ZodTypeAny>(schema: S, input: unknown): z.output<S> {
  const result = schema.safeParse(input);
  if (!result.success) {
    const firstIssue = result.error.issues[0];
    const field = firstIssue?.path.join('.') || 'request';
    throw new AppError(
      'VALIDATION_ERROR',
      `${field}: ${firstIssue?.message ?? 'Invalid input'}`,
      HttpStatus.BAD_REQUEST,
      { retryable: false },
    );
  }
  return result.data;
}
