import { Router } from 'express';
import { ROLES } from '#shared/constants/index.js';
import { authenticate, authorize, requireSelfOrAdmin } from '../../middleware/auth.js';
import { asyncHandler } from '../../shared/asyncHandler.js';
import { validate } from '../../shared/validate.js';
import { riderController } from './rider.controller.js';
import { locationPingSchema, offerActionParams, riderIdParam } from './rider.validation.js';

export const riderRoutes = Router();

riderRoutes.get(
  '/:id',
  authenticate,
  validate(riderIdParam, 'params'),
  requireSelfOrAdmin('id'),
  asyncHandler(riderController.get),
);

riderRoutes.post(
  '/:id/location',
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
