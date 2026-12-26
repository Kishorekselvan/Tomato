import { Router } from 'express';
import { ROLES } from '#shared/constants/index.js';
import { authenticate, authenticateAllowQuery, authorize } from '../../middleware/auth.js';
import { asyncHandler } from '../../shared/asyncHandler.js';
import { validate } from '../../shared/validate.js';
import { orderController } from './order.controller.js';
import { trackingController } from '../tracking/tracking.controller.js';
import { createOrderSchema, orderIdParam, transitionStatusSchema } from './order.validation.js';

export const orderRoutes = Router();

orderRoutes.post('/', authenticate, authorize(ROLES.CUSTOMER, ROLES.ADMIN), validate(createOrderSchema), asyncHandler(orderController.create));
orderRoutes.get('/:id', authenticate, validate(orderIdParam, 'params'), asyncHandler(orderController.get));
orderRoutes.get('/:id/track', authenticateAllowQuery, validate(orderIdParam, 'params'), asyncHandler(trackingController.streamOrder));
orderRoutes.get('/:id/timeline', authenticate, validate(orderIdParam, 'params'), asyncHandler(orderController.timeline));
orderRoutes.post(
  '/:id/status',
  authenticate,
  validate(orderIdParam, 'params'),
  validate(transitionStatusSchema),
  asyncHandler(orderController.transitionStatus),
);
