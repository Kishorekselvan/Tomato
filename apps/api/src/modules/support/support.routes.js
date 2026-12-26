import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { ROLES } from '#shared/constants/index.js';
import { isTest } from '../../config/env.js';
import { authenticate, authorize } from '../../middleware/auth.js';
import { asyncHandler } from '../../shared/asyncHandler.js';
import { validate } from '../../shared/validate.js';
import { supportController } from './support.controller.js';
import { askSupportSchema } from './support.validation.js';

export const supportRoutes = Router();

const supportLimiter = rateLimit({
  windowMs: 60_000,
  limit: 60,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  skip: () => isTest,
  handler: (_req, res) =>
    res.status(429).json({ success: false, error: { code: 'RATE_LIMITED', message: 'Too many support requests.' } }),
});

supportRoutes.post(
  '/ask',
  supportLimiter,
  authenticate,
  authorize(ROLES.CUSTOMER, ROLES.ADMIN),
  validate(askSupportSchema),
  asyncHandler(supportController.ask),
);
