import { Prisma } from "@prisma/client";
import prisma from "../lib/prisma";
import bcrypt from 'bcrypt';
import { gerarUsernameUnico, normalizarUsername } from "../auth/username";
import { validatePasswordStrength } from "../auth/password";

//Evita vazamento de dados selecionando apenas o necessário do Usuário
const usuarioSelect = { 
    id: true,
    nome: true,
    username: true,
    email: true,
    especialidade: true,
    criadoEm: true,
    role: true,
    deveAlterarSenha: true
};

export async function criarUsuario(data: { nome: string; email: string; senha: string; especialidade?: string }) {
    const hashSenha = await bcrypt.hash(data.senha, 10);
    const username = await gerarUsernameUnico(data.nome);
    return await prisma.usuario.create({
        data: {
            nome: data.nome,
            username,
            email: data.email,
            senha: hashSenha,
            especialidade: data.especialidade,
        },
        select: usuarioSelect
    });
}

export async function buscarUsuarioPorId(id: number) {
    return await prisma.usuario.findUnique({
        where: { id },
        select: usuarioSelect
    });
}

export async function deletarUsuario(id: number) {
    return await prisma.usuario.delete({
        where: { id }
    });
}

export async function atualizarUsuario(id: number, data: { nome?: string, email?: string, senha?: string, especialidade?: string }) {
    const updateData: Prisma.UsuarioUpdateInput = {};

    if (data.nome) updateData.nome = data.nome;
    if (data.email) updateData.email = data.email;
    if (data.especialidade) updateData.especialidade = data.especialidade;
    if (data.senha) {
        updateData.senha = await bcrypt.hash(data.senha, 10);
    }

    return await prisma.usuario.update({
        where: { id },
        data: updateData,
        select: usuarioSelect
    });
}

const adminUsuarioSelect = {
    id: true,
    nome: true,
    email: true,
    username: true,
    role: true,
    especialidade: true,
    criadoEm: true,
    deveAlterarSenha: true
};

export async function listarUsuariosAdmin(q?: string) {
    const term = (q ?? '').trim();
    const where: Prisma.UsuarioWhereInput = term ? {
        OR: [
            { nome: { contains: term, mode: 'insensitive' } },
            { email: { contains: term, mode: 'insensitive' } },
            { username: { contains: term.toUpperCase(), mode: 'insensitive' } },
            ...(/^\d+$/.test(term) ? [{ id: Number(term) }] : [])
        ]
    } : {};

    return await prisma.usuario.findMany({
        where,
        select: adminUsuarioSelect,
        orderBy: { nome: 'asc' },
        take: 200
    });
}

export async function atualizarUsuarioAdmin(
    id: number,
    data: { username?: string; senha?: string; deveAlterarSenha?: boolean }
) {
    const updateData: Prisma.UsuarioUpdateInput = {};

    if (data.username !== undefined) {
        const username = normalizarUsername(String(data.username));
        if (!/^[A-Z0-9]{3,40}$/.test(username)) {
            throw new Error('Username inválido: use de 3 a 40 letras/números');
        }
        updateData.username = username;
    }
    if (data.senha !== undefined) {
        if (typeof data.senha !== 'string' || data.senha.length === 0) {
            throw new Error('Senha inválida');
        }
        validatePasswordStrength(data.senha);
        updateData.senha = await bcrypt.hash(data.senha, 10);
    }
    if (data.deveAlterarSenha !== undefined) {
        updateData.deveAlterarSenha = Boolean(data.deveAlterarSenha);
    }

    return await prisma.$transaction(async (tx) => {
        const usuario = await tx.usuario.update({
            where: { id },
            data: updateData,
            select: adminUsuarioSelect
        });
        if (updateData.senha) {
            await tx.refreshToken.deleteMany({ where: { usuarioId: id } });
        }
        return usuario;
    });
}

export async function listarProfissionais() {
    return await prisma.usuario.findMany({
        where: { role: "PROFISSIONAL" },
        select: {
            id: true,
            nome: true,
            username: true,
            email: true,
            especialidade: true
        }
    });
}