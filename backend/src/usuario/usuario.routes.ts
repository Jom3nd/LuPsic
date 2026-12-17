import {Router} from 'express';
import * as usuarioController from './usuario.controller';
import { autenticarToken, requireMaster } from '../auth/auth.middleware';

const router = Router();

router.post('/',autenticarToken, usuarioController.criarUsuario);
router.get('/',autenticarToken, usuarioController.listarUsuarios);
router.get('/admin', autenticarToken, requireMaster, usuarioController.listarUsuariosAdmin);
router.patch('/admin/:id', autenticarToken, requireMaster, usuarioController.atualizarUsuarioAdmin);
router.get('/profissionais', autenticarToken, usuarioController.listarProfissionais);
router.delete('/:id',autenticarToken, usuarioController.deletarUsuario);
router.put('/:id',autenticarToken, usuarioController.atualizarUsuario);

export default router;