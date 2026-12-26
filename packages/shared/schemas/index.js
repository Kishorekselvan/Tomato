import { z } from 'zod';

/** Reusable Zod schemas shared between API validation, scripts and the dashboard. */

export const objectId = z.string().regex(/^[a-f0-9]{24}$/i, 'must be a valid id');

export const latitude = z.number().finite().min(-90).max(90);
export const longitude = z.number().finite().min(-180).max(180);

export const geoPoint = z.object({ lat: latitude, lng: longitude });

export const locationPing = z.object({
  lat: latitude,
  lng: longitude,
  heading: z.number().finite().min(0).max(360).optional(),
  speed: z.number().finite().min(0).max(200).optional(),
  timestamp: z.string().datetime({ offset: true }).optional(),
});

export const evalActorsRequest = z.object({
  riders: z.number().int().min(0).max(5000).default(0),
  restaurants: z.number().int().min(0).max(1000).default(0),
  customers: z.number().int().min(0).max(5000).default(0),
  near: geoPoint.default({ lat: 13.0827, lng: 80.2707 }),
  rider_capacity: z.number().int().min(1).max(10).default(2),
});
