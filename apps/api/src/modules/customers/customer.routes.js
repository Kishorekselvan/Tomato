import { Router } from 'express';
import { ROLES } from '#shared/constants/index.js';
import { authenticate, authorize } from '../../middleware/auth.js';
import { asyncHandler } from '../../shared/asyncHandler.js';
import { validate } from '../../shared/validate.js';
import { customerController } from './customer.controller.js';
import { updateCustomerSchema } from './customer.validation.js';

export const customerRoutes = Router();

customerRoutes.use(authenticate, authorize(ROLES.CUSTOMER));
customerRoutes.get('/me', asyncHandler(customerController.me));
customerRoutes.patch('/me', validate(updateCustomerSchema), asyncHandler(customerController.updateMe));
