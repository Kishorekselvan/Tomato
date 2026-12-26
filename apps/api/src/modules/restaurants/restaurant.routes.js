import { Router } from 'express';
import { ROLES } from '#shared/constants/index.js';
import { authenticate, authorize } from '../../middleware/auth.js';
import { asyncHandler } from '../../shared/asyncHandler.js';
import { validate } from '../../shared/validate.js';
import { restaurantController } from './restaurant.controller.js';
import { idParam, listQuery, ordersQuery, updateRestaurantSchema } from './restaurant.validation.js';

export const restaurantRoutes = Router();

restaurantRoutes.get('/', validate(listQuery, 'query'), asyncHandler(restaurantController.list));
restaurantRoutes.get('/:id', validate(idParam, 'params'), asyncHandler(restaurantController.get));
restaurantRoutes.patch(
  '/:id',
  authenticate,
  authorize(ROLES.RESTAURANT, ROLES.ADMIN),
  validate(idParam, 'params'),
  validate(updateRestaurantSchema),
  asyncHandler(restaurantController.update),
);
restaurantRoutes.get(
  '/:id/orders',
  authenticate,
  authorize(ROLES.RESTAURANT, ROLES.ADMIN),
  validate(idParam, 'params'),
  validate(ordersQuery, 'query'),
  asyncHandler(restaurantController.orders),
);
