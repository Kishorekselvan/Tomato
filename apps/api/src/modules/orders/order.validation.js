import { z } from 'zod';
import { ORDER_STATUS } from '#shared/constants/index.js';
import { geoPoint, objectId } from '#shared/schemas/index.js';

export const orderIdParam = z.object({ id: objectId });

export const idempotencyKeySchema = z
  .string()
  .trim()
  .min(1, 'Idempotency-Key cannot be empty')
  .max(128, 'Idempotency-Key cannot exceed 128 characters')
  .regex(/^[a-zA-Z0-9._:-]+$/, 'Idempotency-Key may only contain alphanumeric characters, ., _, :, and -');

export const createOrderSchema = z.object({
  restaurant_id: objectId,
  items: z
    .array(
      z.object({
        menu_item_id: z.string().optional(),
        name: z.string().trim().min(1).max(120),
        price: z.number().positive().max(100000).optional(),
        quantity: z.number().int().min(1).max(50).default(1),
      }),
    )
    .min(1)
    .max(100),
  delivery_location: geoPoint,
});

export const transitionStatusSchema = z.object({
  status: z.enum(Object.values(ORDER_STATUS)),
  reason: z.string().trim().max(300).optional(),
});
