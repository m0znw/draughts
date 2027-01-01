import express from 'express';
import { requestLogger } from './middleware/requestLogger.js';
import { notFound } from './middleware/notFound.js';
import { errorHandler } from './middleware/errorHandler.js';
import { healthRouter } from './routes/health.routes.js';
import { createAuthRouter } from './routes/auth.routes.js';
import { createAvatarStaticHandler, createProfileRouter } from './routes/profile.routes.js';
import { isAllowedFrontendOrigin } from './config/frontendOrigins.js';
import { env } from './config/env.js';
import { prisma } from './database/prisma.js';

export function createApp({ authDependencies, profileDependencies } = {}) {
  const app = express();
  app.use(requestLogger);
  app.use((request, response, next) => {
    const origin = request.get('origin');
    if (origin && !isAllowedFrontendOrigin(env, origin)) {
      return response.status(403).json({ success: false, message: 'Request origin could not be verified.' });
    }
    if (origin) {
      response.set('Access-Control-Allow-Origin', origin);
      response.set('Access-Control-Allow-Credentials', 'true');
      response.set('Vary', 'Origin');
    }
    if (request.method === 'OPTIONS') {
      response.set('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
      response.set('Access-Control-Allow-Headers', 'Content-Type, X-Requested-With');
      return response.status(204).end();
    }
    next();
  });

  // Serve validated uploaded avatars safely (before JSON parser)
  app.get(
    '/api/uploads/avatars/:filename',
    createAvatarStaticHandler({
      uploadsDir: profileDependencies?.uploadsDir,
    }),
  );

  // Skip JSON body parsing on the binary avatar upload endpoint
  const jsonParser = express.json({ limit: '16kb' });
  app.use((request, response, next) => {
    if (request.method === 'POST' && request.path === '/api/profile/me/avatar') {
      return next();
    }
    return jsonParser(request, response, next);
  });

  app.use('/api', healthRouter);
  app.use('/api/auth', createAuthRouter({ prisma, config: env, ...authDependencies }));
  app.use(
    '/api/profile',
    createProfileRouter({
      prisma,
      config: env,
      ...authDependencies,
      ...profileDependencies,
    }),
  );

  app.use(notFound);
  app.use(errorHandler);
  return app;
}

export const app = createApp();
