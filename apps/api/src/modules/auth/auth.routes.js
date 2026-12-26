import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { asyncHandler } from '../../shared/asyncHandler.js';
import { validate } from '../../shared/validate.js';
import { isTest } from '../../config/env.js';
import { authController } from './auth.controller.js';
import { registerSchema, loginSchema } from './auth.validation.js';

export const authRoutes = Router();

// Stricter limiter for credential endpoints (brute-force protection).
const credentialLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 100,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  skip: () => isTest,
  handler: (_req, res) =>
    res.status(429).json({ success: false, error: { code: 'RATE_LIMITED', message: 'Too many attempts, try later.' } }),
});

authRoutes.post('/register', credentialLimiter, validate(registerSchema), asyncHandler(authController.register));
authRoutes.post('/login', credentialLimiter, validate(loginSchema), asyncHandler(authController.login));
