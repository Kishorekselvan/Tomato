import { z } from 'zod';
import { geoPoint } from '#shared/schemas/index.js';

export const updateCustomerSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    phone: z.string().trim().max(20).optional(),
    address: geoPoint.extend({ line: z.string().max(300).optional() }).optional(),
  })
  .refine((v) => Object.keys(v).length > 0, 'at least one field is required');
