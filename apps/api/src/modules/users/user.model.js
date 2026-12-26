import mongoose from 'mongoose';
import { ROLES } from '#shared/constants/index.js';

/**
 * Authentication identity. Role-specific profiles (Customer, Restaurant, Rider) share
 * the same _id as the user, so a JWT `sub` directly identifies the profile too.
 */
const userSchema = new mongoose.Schema(
  {
    email: { type: String, required: true, lowercase: true, trim: true },
    passwordHash: { type: String, required: true, select: false },
    role: { type: String, enum: Object.values(ROLES), required: true },
    name: { type: String, required: true, trim: true },
    active: { type: Boolean, default: true },
  },
  { timestamps: true, versionKey: false },
);

userSchema.index({ email: 1 }, { unique: true });
userSchema.index({ role: 1 });

export const User = mongoose.models.User || mongoose.model('User', userSchema);
