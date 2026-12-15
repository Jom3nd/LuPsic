import { Router } from 'express';
import { autenticarToken } from '../auth/auth.middleware';
import { exportar } from './google-sheets.controller';

const router = Router();
router.post('/exportar', autenticarToken, exportar);

export default router;
