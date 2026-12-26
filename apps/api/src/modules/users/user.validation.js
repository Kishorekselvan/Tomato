import { z } from 'zod';

export const emailSchema = z.string().trim().toLowerCase().email().max(200);
export const passwordSchema = z.string().min(8, 'password must be at least 8 characters').max(128);
export const nameSchema = z.string().trim().min(1).max(120);
