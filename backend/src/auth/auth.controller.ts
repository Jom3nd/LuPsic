import { Request, Response } from "express";
import * as authService from "./auth.service";
import Joi from "joi";
import { AuthRequest, getErrorMessage } from "../types";

// Schemas de validação
const registerSchema = Joi.object({
    nome: Joi.string().min(2).max(100).required(),
    email: Joi.string().email().required(),
    especialidade: Joi.string().max(100).optional(),
    senha: Joi.string()
        .min(8)
        .pattern(/[A-Z]/, 'maiúscula')
        .pattern(/[a-z]/, 'minúscula')
        .pattern(/[0-9]/, 'número')
        .pattern(/[!@#$%^&*()_+\-=\[\]{};':"\\|,.<>\/?]/, 'especial')
        .required()
        .messages({
            'string.pattern.name': 'Senha deve conter pelo menos uma letra/caractere {#name}'
        })
});

const registerPacienteSchema = Joi.object({
    nome: Joi.string().min(2).max(100).required(),
    email: Joi.string().email().required(),
    senha: Joi.string().min(8).required(),
    idade: Joi.number().integer().min(1).max(150).required()
});

const loginSchema = Joi.object({
    identifier: Joi.string().trim().min(2).max(254),
    email: Joi.string().trim().lowercase().email(),
    senha: Joi.string().required(),
    role: Joi.string().valid('MASTER', 'PROFISSIONAL', 'FUNCIONARIO', 'PACIENTE').optional()
}).or('identifier', 'email');

const alterarSenhaSchema = Joi.object({
    senhaAtual: Joi.string().required(),
    novaSenha: Joi.string().required()
});

function getCookieOptions(type: "access" | "refresh") {
    const isProduction = process.env.NODE_ENV === 'production';

    if (type === "access") {
        return {
            httpOnly: true,
            secure: isProduction,
            sameSite: 'lax' as const,
            path: '/',
            maxAge: 15 * 60 * 1000 // 15 minutos
        };
    }

    return {
        httpOnly: true,
        secure: isProduction,
        sameSite: 'lax' as const,
        path: '/',
        maxAge: 7 * 24 * 60 * 60 * 1000 // 7 dias
    };
}

function clearAuthCookies(req: Request, res: Response) {
    const pathname = req.originalUrl.split('?')[0];
    const legacyPath = pathname.slice(0, pathname.lastIndexOf('/')) || '/';
    for (const path of new Set(['/', legacyPath])) {
        res.clearCookie('accessToken', { path });
        res.clearCookie('refreshToken', { path });
    }
}

function handleLoginError(error: unknown, res: Response, context: string) {
    const message = getErrorMessage(error);
    if (message === 'Email ou senha incorretos') {
        return res.status(400).json({ error: message });
    }
    if (message === 'Acesso não autorizado para esta função') {
        return res.status(403).json({ error: message });
    }

    console.error(context, error);
    return res.status(503).json({ error: 'Serviço de autenticação indisponível. Tente novamente.' });
}

export async function registrarProfissional(req: Request, res: Response) {
    try {
        const { nome, email, senha, especialidade } = req.body;

        const { error, value } = registerSchema.validate({ nome, email, senha, especialidade });
        if (error) {
            return res.status(400).json({
                error: error.details[0].message
            });
        }

        const user = await authService.registrarProfissional(value.nome, value.email, value.senha, value.especialidade);

        const master = (req as AuthRequest).user;
        console.log(`[AUDITORIA] MASTER id=${master?.id} (${master?.email}) registrou profissional: ${value.email}`);

        return res.status(201).json({
            message: "Profissional registrado com sucesso",
            user
        });

    } catch (error: unknown) {
        const message = getErrorMessage(error);
        return res.status(400).json({ error: message || "Erro ao registrar profissional" });
    }
}

export async function registrarFuncionario(req: Request, res: Response) {
    try {
        const { nome, email, senha } = req.body;

        const { error, value } = registerSchema.validate({ nome, email, senha });
        if (error) {
            return res.status(400).json({
                error: error.details[0].message
            });
        }

        const user = await authService.registrarFuncionario(value.nome, value.email, value.senha);

        const master = (req as AuthRequest).user;
        console.log(`[AUDITORIA] MASTER id=${master?.id} (${master?.email}) registrou funcionario: ${value.email}`);

        return res.status(201).json({
            message: "Funcionário registrado com sucesso",
            user
        });

    } catch (error: unknown) {
        return res.status(400).json({
            error: getErrorMessage(error) || "Erro ao registrar funcionário"
        });
    }
}

export async function login(req: Request, res: Response) {
    try {
        const { identifier, email, senha, role } = req.body;

        // Validar inputs com Joi
        const { error, value } = loginSchema.validate({ identifier, email, senha, role });
        if (error) {
            return res.status(400).json({
                error: error.details[0].message
            });
        }

        const data = await authService.login(value.identifier ?? value.email, value.senha, value.role);

        // Definir cookies httpOnly
        clearAuthCookies(req, res);
        res.cookie('accessToken', data.accessToken, getCookieOptions("access"));
        res.cookie('refreshToken', data.refreshToken, getCookieOptions("refresh"));

        return res.json({
            message: 'Autenticado com sucesso',
            user: data.user
        });

    } catch (error: unknown) {
        return handleLoginError(error, res, 'Erro no login:');
    }
}

export async function loginPaciente(req: Request, res: Response) {
    try {
        const { identifier, email, senha } = req.body;

        const { error, value } = loginSchema.validate({ identifier, email, senha });
        if (error) {
            return res.status(400).json({
                error: error.details[0].message
            });
        }

        const data = await authService.loginPaciente(value.identifier ?? value.email, value.senha);

        clearAuthCookies(req, res);
        res.cookie('accessToken', data.accessToken, getCookieOptions("access"));
        res.cookie('refreshToken', data.refreshToken, getCookieOptions("refresh"));

        return res.json({
            message: 'Autenticado com sucesso',
            user: data.user
        });

    } catch (error: unknown) {
        return handleLoginError(error, res, 'Erro no login de paciente:');
    }
}

/**
 * Endpoint para renovar o access token usando o refresh token
 */
export async function refreshToken(req: Request, res: Response) {
    try {
        const { refreshToken } = req.cookies;

        if (!refreshToken) {
            return res.status(401).json({
                error: "Refresh token não fornecido"
            });
        }

        const data = await authService.refreshAccessToken(refreshToken);

        // Atualizar o cookie do access token
        res.cookie('accessToken', data.accessToken, getCookieOptions("access"));

        return res.json({
            message: 'Token renovado com sucesso'
        });

    } catch (error: unknown) {
        return res.status(401).json({
            error: "Falha ao renovar token"
        });
    }
}

export async function registrarPaciente(req: Request, res: Response) {
    try {
        const { nome, email, senha, idade } = req.body;

        const { error, value } = registerPacienteSchema.validate({ nome, email, senha, idade });
        if (error) {
            return res.status(400).json({
                error: error.details[0].message
            });
        }

        const paciente = await authService.registrarPaciente(value.nome, value.idade, value.email, value.senha);

        return res.status(201).json({
            message: "Paciente registrado com sucesso",
            paciente
        });

    } catch (error: unknown) {
        return res.status(400).json({
            error: getErrorMessage(error) || "Erro ao registrar paciente"
        });
    }
}

/**
 * Endpoint para fazer logout
 */
export async function alterarSenha(req: AuthRequest, res: Response) {
    try {
        const { error, value } = alterarSenhaSchema.validate({
            senhaAtual: req.body.senhaAtual,
            novaSenha: req.body.novaSenha
        });
        if (error) {
            return res.status(400).json({ error: error.details[0].message });
        }
        if (!req.user?.id) {
            return res.status(401).json({ error: 'Usuário não autenticado' });
        }

        const data = await authService.alterarSenha(req.user.id, value.senhaAtual, value.novaSenha);
        clearAuthCookies(req, res);
        return res.json(data);
    } catch (error: unknown) {
        return res.status(400).json({ error: getErrorMessage(error) || 'Erro ao alterar senha' });
    }
}

export async function logout(req: Request, res: Response) {
    try {
        const { refreshToken } = req.cookies;

        if (refreshToken) {
            await authService.logout(refreshToken);
        }

        // Limpar cookies
        clearAuthCookies(req, res);

        return res.json({
            message: 'Logout realizado com sucesso'
        });

    } catch {
        clearAuthCookies(req, res);
        
        return res.json({
            message: 'Logout realizado com sucesso'
        });
    }
}
