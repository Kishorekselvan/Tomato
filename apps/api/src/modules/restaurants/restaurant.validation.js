import { z } from 'zod';
import { geoPoint, objectId } from '#shared/schemas/index.js';
import { ORDER_STATUS } from '#shared/constants/index.js';

export const idParam = z.object({ id: objectId });

export const listQuery = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  skip: z.coerce.number().int().min(0).default(0),
});

export const ordersQuery = z.object({
  status: z.enum(Object.values(ORDER_STATUS)).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

export const updateRestaurantSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    location: geoPoint.optional(),
    address: z.string().max(300).optional(),
    avgPrepMinutes: z.number().int().min(1).max(180).optional(),
    isOpen: z.boolean().optional(),
    menu: z
      .array(
        z.object({
          name: z.string().trim().min(1).max(120),
          price: z.number().positive().max(100000),
          available: z.boolean().default(true),
        }),
      )
      .max(500)
      .optional(),
  })
  .refine((v) => Object.keys(v).length > 0, 'at least one field is required');
