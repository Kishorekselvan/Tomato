import { Router } from 'express';
import { ROLES } from '#shared/constants/index.js';
import { authenticate, authorize } from '../../middleware/auth.js';
import { asyncHandler } from '../../shared/asyncHandler.js';
import { validate } from '../../shared/validate.js';
import { orderIdParam } from '../orders/order.validation.js';
import { analyticsController } from './analytics.controller.js';

export const analyticsRoutes = Router();

analyticsRoutes.use(authenticate, authorize(ROLES.ADMIN));
analyticsRoutes.get('/overview', asyncHandler(analyticsController.overview));
analyticsRoutes.get('/orders/:id/delay', validate(orderIdParam, 'params'), asyncHandler(analyticsController.orderDelay));
analyticsRoutes.get('/orders/:id/delay/ai', validate(orderIdParam, 'params'), asyncHandler(analyticsController.orderDelayAI));
analyticsRoutes.post('/delays/scan', asyncHandler(analyticsController.scanDelays));
