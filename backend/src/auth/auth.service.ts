import prisma from "../lib/prisma";
import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import { Role } from "@prisma/client";
import { randomUUID } from "crypto";
import { TokenPayload } from "../types";
import { gerarUsernameUnico } from "./username";
import { validatePasswordStrength } from "./password";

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

    const tokenBody = {
        id: payload.id,
        email: payload.email,
        role: payload.role,
        ...(payload.mustChangePassword ? { mustChangePassword: true } : {})
    };

    const accessToken = jwt.sign(
        tokenBody,
        secret,
        { expiresIn: "15m", jwtid: randomUUID() }
    );

    const refreshToken = jwt.sign(
        tokenBody,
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
        role: usuario.role,
        mustChangePassword: usuario.deveAlterarSenha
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
        role: "PACIENTE",
        mustChangePassword: usuarioPaciente.deveAlterarSenha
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
                role: decoded.role,
                ...(decoded.mustChangePassword ? { mustChangePassword: true } : {})
            },
            secret,
            { expiresIn: "15m", jwtid: randomUUID() }
        );

        return {
            accessToken: newAccessToken,
            refreshToken
        };
    } catch {
        throw new Error('Falha ao renovar token');
    }
}

export async function alterarSenha(usuarioId: number, senhaAtual: string, novaSenha: string) {
    const usuario = await prisma.usuario.findUnique({
        where: { id: usuarioId },
        select: { id: true, senha: true }
    });

    if (!usuario) {
        throw new Error('Usuário não encontrado');
    }

    const senhaValida = await bcrypt.compare(senhaAtual, usuario.senha);
    if (!senhaValida) {
        throw new Error('Senha atual incorreta');
    }

    validatePasswordStrength(novaSenha);
    const senhaHash = await bcrypt.hash(novaSenha, 10);

    await prisma.$transaction([
        prisma.usuario.update({
            where: { id: usuarioId },
            data: { senha: senhaHash, deveAlterarSenha: false }
        }),
        prisma.refreshToken.deleteMany({ where: { usuarioId } })
    ]);

    return { message: 'Senha alterada com sucesso' };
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
