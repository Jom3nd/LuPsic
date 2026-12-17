import { Router } from 'express';
import { autenticarToken } from '../auth/auth.middleware';
import { exportar } from './google-sheets.controller';
import {
  callbackOAuth,
  desconectar,
  gerarTokenPicker,
  historico,
  iniciarOAuth,
  listarAbas,
  obterStatus,
  requireGoogleSheetsRole,
  salvarConfiguracao,
  selecionarPlanilha,
  sincronizar,
  testarConexao,
} from './google-sheets-oauth.controller';
import {
  googleSheetsLimiter,
  googleSheetsOAuthLimiter,
  googleSheetsSyncLimiter,
} from '../middleware/rateLimiter';

const router = Router();

router.post('/exportar', autenticarToken, exportar);
router.get('/oauth/callback', googleSheetsOAuthLimiter, callbackOAuth);

router.use(autenticarToken, requireGoogleSheetsRole, googleSheetsLimiter);

router.get('/', obterStatus);
router.get('/oauth/iniciar', googleSheetsOAuthLimiter, iniciarOAuth);
router.post('/picker-token', gerarTokenPicker);
router.post('/planilha', selecionarPlanilha);
router.get('/planilha/abas', listarAbas);
router.put('/configuracao', salvarConfiguracao);
router.post('/testar', testarConexao);
router.post('/sincronizar', googleSheetsSyncLimiter, sincronizar);
router.get('/historico', historico);
router.delete('/conexao', desconectar);

export default router;
