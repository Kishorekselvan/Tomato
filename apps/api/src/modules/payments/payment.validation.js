import { z } from 'zod';
import { objectId } from '#shared/schemas/index.js';

export const webhookSchema = z.object({
  id: z.string().min(1).max(200),
  type: z.enum(['payment.succeeded', 'payment.failed']),
  data: z.object({
    order_id: objectId,
    amount: z.number().nonnegative(),
    currency: z.string().trim().min(3).max(5).optional(),
  }),
});
