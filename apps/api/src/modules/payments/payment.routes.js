import { Router } from 'express';
import { asyncHandler } from '../../shared/asyncHandler.js';
import { validate } from '../../shared/validate.js';
import { paymentController } from './payment.controller.js';
import { webhookSchema } from './payment.validation.js';

export const paymentRoutes = Router();

paymentRoutes.post('/webhook', validate(webhookSchema), asyncHandler(paymentController.webhook));
