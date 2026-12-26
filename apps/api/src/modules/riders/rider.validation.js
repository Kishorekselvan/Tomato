import { z } from 'zod';
import { objectId, locationPing } from '#shared/schemas/index.js';

export const riderIdParam = z.object({ id: objectId });
export const offerActionParams = z.object({ id: objectId, offerId: objectId });
export const locationPingSchema = locationPing;
