import { Router } from 'express';
import { ROLES } from '#shared/constants/index.js';
import { authenticate, authorize } from '../../middleware/auth.js';
import { asyncHandler } from '../../shared/asyncHandler.js';
import { validate } from '../../shared/validate.js';
import { supportController } from './support.controller.js';
import { askSupportSchema } from './support.validation.js';

export const supportRoutes = Router();

supportRoutes.post(
  '/ask',
  authenticate,
  authorize(ROLES.CUSTOMER, ROLES.ADMIN),
  validate(askSupportSchema),
  asyncHandler(supportController.ask),
);
