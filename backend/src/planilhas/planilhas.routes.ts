import express, { NextFunction, Request, Response, Router } from 'express';
import { autenticarToken } from '../auth/auth.middleware';
import { planilhasLimiter } from '../middleware/rateLimiter';
import {
  confirmarImportacao,
  criarPlanilha,
  exportarGoogle,
  importarArquivo,
  importarGoogle,
  requirePlanilhasRole,
} from './planilhas.controller';

const router = Router();
const jsonBody = express.json({ limit: '8mb' });
const rawFileBody = express.raw({ type: () => true, limit: '8mb' });

router.use(autenticarToken, requirePlanilhasRole, planilhasLimiter);

router.post('/google', jsonBody, criarPlanilha);
router.post('/exportar/google', jsonBody, exportarGoogle);
router.post('/importar/google', jsonBody, importarGoogle);
router.post('/importar/arquivo', rawFileBody, importarArquivo);
router.post('/importar/confirmar', jsonBody, confirmarImportacao);

router.use((error: unknown, _req: Request, res: Response, next: NextFunction) => {
  const typed = error as { type?: string; status?: number };
  if (typed?.type === 'entity.too.large' || typed?.status === 413) {
    return res.status(413).json({ error: 'Arquivo maior que o limite de 8 MB', code: 'FILE_TOO_LARGE' });
  }
  return next(error);
});

export default router;
