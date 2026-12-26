import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { ROLES } from '#shared/constants/index.js';
import { isTest } from '../../config/env.js';
import { authenticate, authorize, requireSelfOrAdmin } from '../../middleware/auth.js';
import { asyncHandler } from '../../shared/asyncHandler.js';
import { validate } from '../../shared/validate.js';
import { riderController } from './rider.controller.js';
import { locationPingSchema, offerActionParams, riderIdParam } from './rider.validation.js';

export const riderRoutes = Router();

const locationLimiter = rateLimit({
  windowMs: 60_000,
  limit: 6000,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  skip: () => isTest,
  handler: (_req, res) =>
    res.status(429).json({ success: false, error: { code: 'RATE_LIMITED', message: 'Too many location pings.' } }),
});

riderRoutes.get(
  '/:id',
  authenticate,
  validate(riderIdParam, 'params'),
  requireSelfOrAdmin('id'),
  asyncHandler(riderController.get),
);

riderRoutes.post(
  '/:id/location',
  locationLimiter,
  authenticate,
  authorize(ROLES.RIDER, ROLES.ADMIN),
  validate(riderIdParam, 'params'),
  requireSelfOrAdmin('id'),
  validate(locationPingSchema),
  asyncHandler(riderController.updateLocation),
);

riderRoutes.get(
  '/:id/offers',
  authenticate,
  authorize(ROLES.RIDER, ROLES.ADMIN),
  validate(riderIdParam, 'params'),
  requireSelfOrAdmin('id'),
  asyncHandler(riderController.listOffers),
);

riderRoutes.post(
  '/:id/offers/:offerId/accept',
  authenticate,
  authorize(ROLES.RIDER, ROLES.ADMIN),
  validate(offerActionParams, 'params'),
  requireSelfOrAdmin('id'),
  asyncHandler(riderController.acceptOffer),
);

riderRoutes.post(
  '/:id/offers/:offerId/reject',
  authenticate,
  authorize(ROLES.RIDER, ROLES.ADMIN),
  validate(offerActionParams, 'params'),
  requireSelfOrAdmin('id'),
  asyncHandler(riderController.rejectOffer),
);
