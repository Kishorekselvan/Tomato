/**
 * Application error carrying an HTTP status and a stable, machine readable code.
 * Rendered by the central error handler as:
 *   { success: false, error: { code, message, details? } }
 */
export class AppError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    if (details !== undefined) this.details = details;
  }
}

export const Errors = {
  badRequest: (code, message, details) => new AppError(400, code, message, details),
  validation: (details) => new AppError(400, 'VALIDATION_ERROR', 'Request validation failed.', details),
  unauthorized: (message = 'Authentication is required.', code = 'UNAUTHORIZED') => new AppError(401, code, message),
  forbidden: (message = 'You are not allowed to perform this action.', code = 'FORBIDDEN') =>
    new AppError(403, code, message),
  notFound: (what = 'Resource', code = 'NOT_FOUND') => new AppError(404, code, `${what} not found.`),
  conflict: (code, message, details) => new AppError(409, code, message, details),
  unprocessable: (code, message, details) => new AppError(422, code, message, details),
  unavailable: (code, message) => new AppError(503, code, message),
};

/** Thrown inside transactions to abort them deliberately (never retried). */
export class TransactionAbort extends Error {
  constructor(reason, meta = {}) {
    super(reason);
    this.name = 'TransactionAbort';
    this.reason = reason;
    this.meta = meta;
  }
}
