import { AppError } from '../utils/AppError.js';

export function notFound(request, response, next) {
  next(new AppError('Route not found.', 404));
}
