import { Router } from 'express';
import { asyncHandler } from '../../shared/asyncHandler.js';
import { paymentController } from './payment.controller.js';

export const paymentRoutes = Router();

// Signature verification runs inside paymentController.webhook before payload schema validation.
paymentRoutes.post('/webhook', asyncHandler(paymentController.webhook));
