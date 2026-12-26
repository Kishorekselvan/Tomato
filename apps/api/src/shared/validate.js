import { Errors } from './errors.js';

/**
 * Validates `req[source]` with a Zod schema and replaces it with the parsed value.
 * Usage: router.post('/', validate(schema), handler)
 */
export const validate =
  (schema, source = 'body') =>
  (req, _res, next) => {
    const result = schema.safeParse(req[source] ?? {});
    if (!result.success) {
      return next(
        Errors.validation(result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }))),
      );
    }
    if (source === 'query') {
      req.validatedQuery = result.data;
    } else {
      req[source] = result.data;
    }
    return next();
  };
