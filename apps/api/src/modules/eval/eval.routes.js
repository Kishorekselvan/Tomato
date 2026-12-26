import { Router } from 'express';
import { evalActorsRequest } from '#shared/schemas/index.js';
import { env } from '../../config/env.js';
import { Errors } from '../../shared/errors.js';
import { asyncHandler } from '../../shared/asyncHandler.js';
import { validate } from '../../shared/validate.js';
import { evalController } from './eval.controller.js';

export const evalRoutes = Router();

evalRoutes.use((_req, _res, next) => {
  if (!env.ENABLE_EVAL_ENDPOINT) {
    return next(Errors.notFound('Evaluation endpoint'));
  }
  return next();
});

evalRoutes.post('/actors', validate(evalActorsRequest), asyncHandler(evalController.createActors));
