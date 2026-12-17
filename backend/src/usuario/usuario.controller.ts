import { Request, Response } from 'express';
import * as usuarioService from './usuario.service';
import { AuthRequest } from '../types';

export async function criarUsuario(req: Request, res: Response) {
    const { nome, email, senha, especialidade } = req.body;

    if (!nome || !email || !senha) {
        return res.status(400).json({ error: 'Nome, email e senha são obrigatórios' });
    }

    try {
        const usuario = await usuarioService.criarUsuario({ nome, email, senha, especialidade });
        return res.status(201).json(usuario);
    } catch (error: any) {
        if (error.code === 'P2002') {
            return res.status(400).json({ error: 'Email já cadastrado' });
        }
        return res.status(500).json({ error: 'Erro ao criar usuário' });
    }
}


export async function listarUsuarios(req: AuthRequest, res: Response) {
    try {
        const userId = req.user?.id;
        
        if (!userId) {
            return res.status(401).json({ error: 'Usuário não autenticado' });
        }

        const usuario = await usuarioService.buscarUsuarioPorId(userId);
        
        if (!usuario) {
            return res.status(404).json({ error: 'Usuário não encontrado' });
        }

        return res.status(200).json(usuario);
    } catch (error) {
        return res.status(500).json({ error: 'Erro ao buscar perfil do usuário' });
    }
}

export async function deletarUsuario(req: AuthRequest, res: Response) {
    const id = Number(req.params.id);
    const userId = req.user?.id;

    if (!userId) {
        return res.status(401).json({ error: 'Usuário não autenticado' });
    }

    if (id !== userId) {
        return res.status(403).json({ error: 'Acesso negado: você só pode deletar sua própria conta' });
    }

    try {
        await usuarioService.deletarUsuario(id);
        return res.status(204).send();
    } catch (error: any) {
        if (error.code === 'P2025') {
            return res.status(404).json({ error: 'Usuário não encontrado' });
        }
        return res.status(500).json({ error: 'Erro ao deletar usuário' });
    }
}

export async function atualizarUsuario(req: AuthRequest, res: Response) {
    const id = Number(req.params.id);
    const userId = req.user?.id;
    const { nome, email, senha, especialidade } = req.body;

    if (!userId) {
        return res.status(401).json({ error: 'Usuário não autenticado' });
    }

    if (id !== userId) {
        return res.status(403).json({ error: 'Acesso negado: você só pode atualizar sua própria conta' });
    }

    try {
        const usuario = await usuarioService.atualizarUsuario(id, { nome, email, senha, especialidade });
        return res.status(200).json(usuario);
    } catch (error: any) {
        if (error.code === 'P2025') {
            return res.status(404).json({ error: 'Usuário não encontrado' });
        }
        if (error.code === 'P2002') {
            return res.status(400).json({ error: 'Email já cadastrado' });
        }
        return res.status(500).json({ error: 'Erro ao atualizar usuário' });
    }
}

export async function listarUsuariosAdmin(req: AuthRequest, res: Response) {
    try {
        const q = typeof req.query.q === 'string' ? req.query.q : '';
        const usuarios = await usuarioService.listarUsuariosAdmin(q);
        return res.status(200).json(usuarios);
    } catch (error) {
        return res.status(500).json({ error: 'Erro ao buscar usuários' });
    }
}

export async function atualizarUsuarioAdmin(req: AuthRequest, res: Response) {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ error: 'ID inválido' });
    }

    const { username, senha, deveAlterarSenha } = req.body ?? {};
    if (username !== undefined && typeof username !== 'string') {
        return res.status(400).json({ error: 'Username inválido' });
    }
    if (senha !== undefined && typeof senha !== 'string') {
        return res.status(400).json({ error: 'Senha inválida' });
    }
    if (deveAlterarSenha !== undefined && typeof deveAlterarSenha !== 'boolean') {
        return res.status(400).json({ error: 'Flag de alteração de senha inválida' });
    }

    try {
        const usuario = await usuarioService.atualizarUsuarioAdmin(id, { username, senha, deveAlterarSenha });
        return res.status(200).json(usuario);
    } catch (error: any) {
        if (error?.code === 'P2002') {
            return res.status(400).json({ error: 'Username já cadastrado' });
        }
        if (error?.code === 'P2025') {
            return res.status(404).json({ error: 'Usuário não encontrado' });
        }
        if (error instanceof Error && !(error as any).code) {
            return res.status(400).json({ error: error.message });
        }
        return res.status(500).json({ error: 'Erro ao atualizar usuário' });
    }
}

export async function listarProfissionais(req: Request, res: Response) {
    try {
        const profissionais = await usuarioService.listarProfissionais();
        return res.status(200).json(profissionais);
    } catch (error) {
        return res.status(500).json({ error: 'Erro ao buscar profissionais' });
    }
}