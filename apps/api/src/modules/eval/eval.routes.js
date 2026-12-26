import { Router } from 'express';
import { evalActorsRequest } from '#shared/schemas/index.js';
import { env } from '../../config/env.js';
import { Errors } from '../../shared/errors.js';
import { asyncHandler } from '../../shared/asyncHandler.js';
import { validate } from '../../shared/validate.js';
import { evalController } from './eval.controller.js';

export const evalRoutes = Router();

evalRoutes.use((req, _res, next) => {
  if (!env.ENABLE_EVAL_ENDPOINT) {
    return next(Errors.notFound('Evaluation endpoint'));
  }
  if (env.EVAL_API_KEY) {
    const provided = req.get('X-Eval-Key') || (req.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    if (provided !== env.EVAL_API_KEY) {
      return next(Errors.unauthorized('Invalid or missing evaluation key.', 'INVALID_EVAL_KEY'));
    }
  }
  return next();
});

evalRoutes.post('/actors', validate(evalActorsRequest), asyncHandler(evalController.createActors));
