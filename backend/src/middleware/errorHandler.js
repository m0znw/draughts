import { AppError } from '../utils/AppError.js';

export function errorHandler(error, request, response, next) {
  if (response.headersSent) return next(error);

  const status = error instanceof AppError
    ? error.statusCode
    : error.type === 'entity.parse.failed'
      ? 400
      : error.type === 'entity.too.large'
        ? 413
        : 500;
  const message = error instanceof AppError
    ? error.message
    : status === 400
      ? 'Invalid JSON body.'
      : status === 413
        ? 'Uploaded file exceeds the maximum allowed size.'
        : 'Internal server error.';

  response.status(status).json({ success: false, message });
}
