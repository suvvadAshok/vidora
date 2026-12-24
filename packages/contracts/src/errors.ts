import { z } from 'zod';

export const ApiErrorCodeSchema = z.enum([
  'VALIDATION_ERROR',
  'UNAUTHORIZED',
  'FORBIDDEN',
  'NOT_FOUND',
  'UNSUPPORTED_URL',
  'PRIVATE_OR_RESTRICTED',
  'NO_TRANSCRIPT',
  'QUOTA_EXCEEDED',
  'RATE_LIMITED',
  'CONFLICT',
  'PROVIDER_UNAVAILABLE',
  'INTERNAL_ERROR',
]);

export type ApiErrorCode = z.infer<typeof ApiErrorCodeSchema>;

export const ApiErrorEnvelopeSchema = z.object({
  code: ApiErrorCodeSchema,
  message: z.string(),
  requestId: z.string(),
  retryable: z.boolean(),
  details: z.record(z.unknown()).optional(),
});

export type ApiErrorEnvelope = z.infer<typeof ApiErrorEnvelopeSchema>;

