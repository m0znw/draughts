import { Router } from 'express';

export const healthRouter = Router();
healthRouter.get('/health', (request, response) => {
  response.json({ success: true, status: 'healthy', service: 'DRAUGHTS Backend' });
});
