import { z } from 'zod';
import { objectId } from '#shared/schemas/index.js';

export const askSupportSchema = z.object({
  question: z.string().trim().min(2).max(500),
  order_id: objectId,
  conversation_id: z.string().trim().min(1).max(120).optional(),
});
