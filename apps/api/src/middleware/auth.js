import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { Errors } from '../shared/errors.js';
import { ROLES } from '#shared/constants/index.js';

export function signAccessToken({ id, role }, expiresIn = env.JWT_EXPIRES_IN) {
  return jwt.sign({ role }, env.JWT_SECRET, { subject: String(id), expiresIn, algorithm: 'HS256', issuer: 'tomato-live' });
}

/** Verifies a JWT and returns `{ id, role }`; throws AppError(401) on any failure. */
export function verifyAccessToken(token) {
  try {
    const payload = jwt.verify(token, env.JWT_SECRET, { algorithms: ['HS256'], issuer: 'tomato-live' });
    if (!payload.sub || !Object.values(ROLES).includes(payload.role)) throw new Error('malformed claims');
    return { id: payload.sub, role: payload.role };
  } catch (err) {
    if (err.name === 'TokenExpiredError') throw Errors.unauthorized('Access token has expired.', 'TOKEN_EXPIRED');
    throw Errors.unauthorized('Access token is invalid.', 'INVALID_TOKEN');
  }
}

function extractToken(req, { allowQuery = false } = {}) {
  const header = req.headers.authorization || '';
  if (header.startsWith('Bearer ')) return header.slice(7).trim();
  // EventSource (SSE) cannot set headers, so the tracking stream accepts ?token=.
  if (allowQuery && typeof req.query.token === 'string') return req.query.token;
  return null;
}

export const authenticate = (req, _res, next) => {
  const token = extractToken(req);
  if (!token) return next(Errors.unauthorized());
  try {
    req.user = verifyAccessToken(token);
    return next();
  } catch (err) {
    return next(err);
  }
};

export const authenticateAllowQuery = (req, _res, next) => {
  const token = extractToken(req, { allowQuery: true });
  if (!token) return next(Errors.unauthorized());
  try {
    req.user = verifyAccessToken(token);
    return next();
  } catch (err) {
    return next(err);
  }
};

export const authorize =
  (...roles) =>
  (req, _res, next) => {
    if (!req.user) return next(Errors.unauthorized());
    if (!roles.includes(req.user.role)) {
      return next(Errors.forbidden(`This action requires one of the roles: ${roles.join(', ')}.`, 'INSUFFICIENT_ROLE'));
    }
    return next();
  };

/** Ownership guard for `/:param` routes: the caller must be that principal or an ADMIN. */
export const requireSelfOrAdmin =
  (param = 'id') =>
  (req, _res, next) => {
    if (req.user.role === ROLES.ADMIN || req.user.id === String(req.params[param])) return next();
    return next(Errors.forbidden('You can only access your own resources.', 'NOT_RESOURCE_OWNER'));
  };
