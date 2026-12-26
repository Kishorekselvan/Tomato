import { z } from 'zod';
import { emailSchema, passwordSchema, nameSchema } from '../users/user.validation.js';
import { geoPoint } from '#shared/schemas/index.js';

export const registerSchema = z.discriminatedUnion('role', [
  z.object({
    role: z.literal('CUSTOMER'),
    email: emailSchema,
    password: passwordSchema,
    name: nameSchema,
    phone: z.string().trim().max(20).optional(),
    address: geoPoint.extend({ line: z.string().max(300).optional() }).optional(),
  }),
  z.object({
    role: z.literal('RESTAURANT'),
    email: emailSchema,
    password: passwordSchema,
    name: nameSchema,
    location: geoPoint,
    address: z.string().max(300).optional(),
    avgPrepMinutes: z.number().int().min(1).max(180).default(15),
    menu: z
      .array(z.object({ name: z.string().trim().min(1).max(120), price: z.number().positive().max(100000) }))
      .max(500)
      .default([]),
  }),
  z.object({
    role: z.literal('RIDER'),
    email: emailSchema,
    password: passwordSchema,
    name: nameSchema,
    capacity: z.number().int().min(1).max(10).default(2),
  }),
]);

export const loginSchema = z.object({ email: emailSchema, password: z.string().min(1).max(128) });
