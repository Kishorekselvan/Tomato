import { Router } from 'express';
import { authenticate } from '../../middleware/auth.js';
import { asyncHandler } from '../../shared/asyncHandler.js';
import { userController } from './user.controller.js';

export const userRoutes = Router();

userRoutes.get('/me', authenticate, asyncHandler(userController.me));
