import prisma from "../lib/prisma";
import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import { Role } from "@prisma/client";
import { randomUUID } from "crypto";
import { TokenPayload } from "../types";
import { gerarUsernameUnico } from "./username";

function validatePasswordStrength(password: string): void {
    if (password.length < 8) {
        throw new Error('Senha deve ter no mínimo 8 caracteres');
    }
    if (!/[A-Z]/.test(password)) {
        throw new Error('Senha deve conter uma letra maiúscula');
    }
    if (!/[a-z]/.test(password)) {
        throw new Error('Senha deve conter uma letra minúscula');
    }
    if (!/[0-9]/.test(password)) {
        throw new Error('Senha deve conter um número');
    }
    if (!/[!@#$%^&*()_+\-=\[\]{};':"\\|,.<>\/?]/.test(password)) {
        throw new Error('Senha deve conter um caractere especial (!@#$%^&*)');
    }
}

async function emailExists(email: string): Promise<boolean> {
    return Boolean(await prisma.usuario.findFirst({
        where: { email: { equals: email, mode: 'insensitive' } },
        select: { id: true }
    }));
}

function getJwtSecret(): string {
    const secret = process.env.JWT_SECRET;
    if (!secret) {
        throw new Error('JWT_SECRET não definido no .env');
    }
    return secret;
}

function gerarTokens(payload: TokenPayload): { accessToken: string; refreshToken: string } {
    const secret = getJwtSecret();

    const accessToken = jwt.sign(
        { id: payload.id, email: payload.email, role: payload.role },
        secret,
        { expiresIn: "15m", jwtid: randomUUID() }
    );

    const refreshToken = jwt.sign(
        { id: payload.id, email: payload.email, role: payload.role },
        secret,
        { expiresIn: "7d", jwtid: randomUUID() }
    );

    return { accessToken, refreshToken };
}

async function salvarRefreshToken(token: string, usuarioId: number): Promise<void> {
    const expiresAt = new Date();
    expiresAt.setDate(expiresAt.getDate() + 7);

    await prisma.refreshToken.create({
        data: {
            token,
            usuarioId,
            expiresAt
        }
    });
}

export async function registrarProfissional(nome: string, email: string, senha: string, especialidade?: string) {
    const cleanEmail = email.toLowerCase().trim();

    if (await emailExists(cleanEmail)) {
        throw new Error("Email ja cadastrado");
    }

    validatePasswordStrength(senha);
    const senhaHash = await bcrypt.hash(senha, 10);
    const username = await gerarUsernameUnico(nome);

    const usuario = await prisma.usuario.create({
        data: {
            nome,
            username,
            email: cleanEmail,
            senha: senhaHash,
            especialidade,
            role: Role.PROFISSIONAL
        },
        select: {
            id: true,
            nome: true,
            username: true,
            email: true,
            especialidade: true,
            role: true
        }
    });

    console.log(`[AUDITORIA] Profissional registrado | email: ${cleanEmail} | em: ${new Date().toISOString()}`);
    return usuario;
}

export async function registrarFuncionario(nome: string, email: string, senha: string) {
    const cleanEmail = email.toLowerCase().trim();

    if (await emailExists(cleanEmail)) {
        throw new Error("Email ja cadastrado");
    }

    validatePasswordStrength(senha);
    const senhaHash = await bcrypt.hash(senha, 10);
    const username = await gerarUsernameUnico(nome);

    const usuario = await prisma.usuario.create({
        data: {
            nome,
            username,
            email: cleanEmail,
            senha: senhaHash,
            role: Role.FUNCIONARIO
        },
        select: {
            id: true,
            nome: true,
            username: true,
            email: true,
            role: true
        }
    });

    console.log(`[AUDITORIA] Funcionario registrado | email: ${cleanEmail} | em: ${new Date().toISOString()}`);
    return usuario;
}

export async function registrarPaciente(nome: string, idade: number, email: string, senha: string) {
    const cleanEmail = email.toLowerCase().trim();

    if (await emailExists(cleanEmail)) {
        throw new Error("Email ja cadastrado");
    }

    validatePasswordStrength(senha);
    const senhaHash = await bcrypt.hash(senha, 10);

    return await prisma.$transaction(async (tx) => {
        const username = await gerarUsernameUnico(nome, tx as any);
        // 1. Cria a conta de acesso global
        const usuario = await tx.usuario.create({
            data: {
                nome,
                username,
                email: cleanEmail,
                senha: senhaHash,
                role: Role.PACIENTE
            }
        });

        // 2. Cria o registro clínico apontando para o usuário criado acima
        const paciente = await tx.paciente.create({
            data: {
                idade: Number(idade),
                usuarioId: usuario.id
            }
        });

        console.log(`[AUDITORIA] Paciente registrado | email: ${cleanEmail} | em: ${new Date().toISOString()}`);
        
        return {
            id: paciente.id,
            usuarioId: usuario.id,
            nome: usuario.nome,
            username: usuario.username,
            email: usuario.email,
            idade: paciente.idade
        };
    });
}

export async function login(identifier: string, senha: string, expectedRole?: Role) {
    const term = identifier.trim();
    const usuario = await prisma.usuario.findFirst({
        where : {
            OR: [
                { email: { equals: term, mode: 'insensitive' } },
                { username: { equals: term.toUpperCase() } },
            ]
        },
        select: {
            id: true,
            email: true,
            username: true,
            nome: true,
            senha: true,
            role: true,
            deveAlterarSenha: true
        }
    })

    if (!usuario) {
        throw new Error('Email ou senha incorretos');
    }

    if (expectedRole && usuario.role !== expectedRole) {
        throw new Error('Acesso não autorizado para esta função');
    }

    const senhaValida = await bcrypt.compare(senha, usuario.senha);

    if(!senhaValida){
        throw new Error('Email ou senha incorretos');
    }

    if (usuario.role === Role.PACIENTE) {
        throw new Error('Email ou senha incorretos');
    }

    const tokenPayload: TokenPayload = {
        id: usuario.id,
        email: usuario.email,
        role: usuario.role
    };

    const { accessToken, refreshToken } = gerarTokens(tokenPayload);

    await salvarRefreshToken(refreshToken, usuario.id);

    return {
        accessToken,
        refreshToken,
        user: {
            id: usuario.id,
            nome: usuario.nome,
            username: usuario.username,
            email: usuario.email,
            role: usuario.role,
            deveAlterarSenha: usuario.deveAlterarSenha
        }
    };
}

export async function loginPaciente(identifier: string, senha: string) {
    const term = identifier.trim();
    const usuarioPaciente = await prisma.usuario.findFirst({
        where : {
            OR: [
                { email: { equals: term, mode: 'insensitive' } },
                { username: { equals: term.toUpperCase() } },
            ],
            role: Role.PACIENTE 
        },
        include: {
            pacientes: true,
            pacientePerfil: true
        }
    })

    if (!usuarioPaciente) {
        throw new Error('Email ou senha incorretos');
    }

    const senhaValida = await bcrypt.compare(senha, usuarioPaciente.senha);
    if (!senhaValida) {
        throw new Error('Email ou senha incorretos');
    }

    let pacienteClinicoId = usuarioPaciente.pacientePerfil?.id || (usuarioPaciente.pacientes && usuarioPaciente.pacientes[0]?.id);

    if (!pacienteClinicoId) {
        const novoPaciente = await prisma.paciente.create({
            data: {
                idade: 0,
                usuarioId: usuarioPaciente.id
            }
        });
        pacienteClinicoId = novoPaciente.id;
    }

    const tokenPayload: TokenPayload = {
        id: usuarioPaciente.id,
        email: usuarioPaciente.email,
        role: "PACIENTE"
    };

    const { accessToken, refreshToken } = gerarTokens(tokenPayload);

    // Persistir o refresh token no banco (bug corrigido: antes não era salvo)
    await salvarRefreshToken(refreshToken, usuarioPaciente.id);

    return {
        accessToken,
        refreshToken,
        user: {
            id: pacienteClinicoId, // ID clínico da tabela Paciente
            usuarioId: usuarioPaciente.id,   // ID de autenticação
            nome: usuarioPaciente.nome,
            username: usuarioPaciente.username,
            email: usuarioPaciente.email,
            role: "PACIENTE" as const,
            deveAlterarSenha: usuarioPaciente.deveAlterarSenha
        }
    };
}

export async function refreshAccessToken(refreshToken: string) {
    const secret = getJwtSecret();

    try {
        const decoded = jwt.verify(refreshToken, secret) as TokenPayload;
        
        const storedToken = await prisma.refreshToken.findUnique({
            where: { token: refreshToken }
        });

        if (!storedToken || new Date() > storedToken.expiresAt) {
            throw new Error('Refresh token inválido ou expirado');
        }

        const newAccessToken = jwt.sign(
            {
                id: decoded.id,
                email: decoded.email,
                role: decoded.role
            },
            secret,
            { expiresIn: "15m" }
        );

        return {
            accessToken: newAccessToken,
            refreshToken
        };
    } catch {
        throw new Error('Falha ao renovar token');
    }
}

export async function logout(refreshToken: string) {
    try {
        await prisma.refreshToken.delete({
            where: { token: refreshToken }
        });
        return { message: 'Logout realizado com sucesso' };
    } catch {
        throw new Error('Erro ao fazer logout');
    }
}
