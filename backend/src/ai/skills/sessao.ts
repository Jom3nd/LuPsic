import prisma from "../../lib/prisma";
import { validarDataNatural } from "../utils";

// Criar sessão
export async function criarSessao(
    pacienteId: number,
    dataTexto: string,
    usuarioId: number
): Promise<{ sucesso: boolean; mensagem: string; sessao?: any }> {
    // 1. Validar paciente
    const paciente = await prisma.paciente.findFirst({
        where: {
            id: pacienteId,
            profissionalId: usuarioId
        },
        include: {
            usuario: true
        }
    });

    if (!paciente) {
        return {
            sucesso: false,
            mensagem: "Paciente não encontrado ou não pertence ao seu profissional"
        };
    }

    // 2. Converter data natural
    let dataHora;
    try {
        dataHora = validarDataNatural(dataTexto);
    } catch (error) {
        return {
            sucesso: false,
            mensagem: "Formato de data/hora inválido. Exemplo: 'amanhã às 10h' ou 'terça-feira às 14h30'"
        };
    }

    // 3. Verificar conflito
    const agendamentoExistente = await prisma.agendamento.findFirst({
        where: {
            OR: [
                {
                    usuarioId,
                    dataHoraInicio: {
                        gte: new Date(dataHora.getTime() - 30 * 60 * 1000),
                        lt: new Date(dataHora.getTime() + 30 * 60 * 1000)
                    }
                },
                {
                    pacienteId,
                    dataHoraInicio: {
                        gte: new Date(dataHora.getTime() - 30 * 60 * 1000),
                        lt: new Date(dataHora.getTime() + 30 * 60 * 1000)
                    }
                }
            ]
        }
    });

    if (agendamentoExistente) {
        return {
            sucesso: false,
            mensagem: "Horário já está ocupado. Escolha outro horário."
        };
    }

    // 4. Criar sessão
    try {
        const sessao = await prisma.sessao.create({
            data: {
                usuarioId,
                pacienteId,
                dataHoraInicio: dataHora,
                status: "PENDENTE"
            }
        });

        return {
            sucesso: true,
            mensagem: `Sessão agendada com sucesso para ${dataHora.toLocaleString('pt-BR')} com ${paciente.usuario?.nome || "Paciente"}`,
            sessao: {
                id: sessao.id,
                dataHora: sessao.dataHoraInicio
            }
        };
    } catch (error: unknown) {
        return {
            sucesso: false,
            mensagem: `Erro ao criar sessão: ${error instanceof Error ? error.message : "erro desconhecido"}`
        };
    }
}

// Alterar sessão
export async function alterarSessao(
    sessaoId: number,
    dataNova: string,
    usuarioId: number
): Promise<{ sucesso: boolean; mensagem: string }> {
    // Verificar se sessão pertence ao usuário
    const sessaoExistente = await prisma.sessao.findUnique({
        where: {
            id: sessaoId,
            usuarioId
        }
    });

    if (!sessaoExistente) {
        return {
            sucesso: false,
            mensagem: "Sessão não encontrada ou não pertence ao seu profissional"
        };
    }

    // Converter nova data
    let dataHora;
    try {
        dataHora = validarDataNatural(dataNova);
    } catch (error) {
        return {
            sucesso: false,
            mensagem: "Formato de data/hora inválido"
        };
    }

    // Verificar conflito
    const agendamentoExistente = await prisma.agendamento.findFirst({
        where: {
            ...(sessaoExistente.agendamentoId
                ? { id: { not: sessaoExistente.agendamentoId } }
                : {}),
            OR: [
                {
                    usuarioId,
                    dataHoraInicio: {
                        gte: new Date(dataHora.getTime() - 30 * 60 * 1000),
                        lt: new Date(dataHora.getTime() + 30 * 60 * 1000)
                    }
                }
            ]
        }
    });

    if (agendamentoExistente) {
        return {
            sucesso: false,
            mensagem: "Horário já está ocupado"
        };
    }

    await prisma.sessao.update({
        where: { id: sessaoExistente.id },
        data: { dataHoraInicio: dataHora }
    });

    if (sessaoExistente.agendamentoId) {
        await prisma.agendamento.update({
            where: { id: sessaoExistente.agendamentoId },
            data: { dataHoraInicio: dataHora }
        });
    }

    return {
        sucesso: true,
        mensagem: `Sessão alterada para ${dataHora.toLocaleString('pt-BR')}`
    };
}

// Cancelar sessão
export async function cancelarSessao(
    sessaoId: number,
    usuarioId: number
): Promise<{ sucesso: boolean; mensagem: string }> {
    // Verificar se sessão pertence ao usuário
    const sessao = await prisma.sessao.findUnique({
        where: {
            id: sessaoId,
            usuarioId
        }
    });

    if (!sessao) {
        return {
            sucesso: false,
            mensagem: "Sessão não encontrada ou não pertence ao seu profissional"
        };
    }

    if (sessao.agendamentoId) {
        await prisma.agendamento.update({
            where: { id: sessao.agendamentoId },
            data: {
                status: "CANCELADO"
            }
        });
    }

    // Atualizar sessão
    await prisma.sessao.update({
        where: { id: sessaoId },
        data: {
            status: "CANCELADA"
        }
    });

    return {
        sucesso: true,
        mensagem: "Sessão cancelada com sucesso"
    };
}

// Buscar sessões
export async function buscarSessoes(
    usuarioId: number,
    filtro?: { status?: string; dataInicio?: Date; dataFim?: Date }
): Promise<any[]> {
    const where: any = {
        usuarioId
    };

    if (filtro?.status) {
        where.status = filtro.status;
    }

    if (filtro?.dataInicio || filtro?.dataFim) {
        where.dataHoraInicio = {};
        if (filtro.dataInicio) {
            where.dataHoraInicio.gte = filtro.dataInicio;
        }
        if (filtro.dataFim) {
            where.dataHoraInicio.lte = filtro.dataFim;
        }
    }

    const sessoes = await prisma.sessao.findMany({
        where,
        include: {
            paciente: {
                include: {
                    usuario: {
                        select: { nome: true }
                    }
                }
            },
            agendamento: true
        },
        orderBy: {
            dataHoraInicio: "desc"
        }
    });

    return sessoes.map(s => ({
        id: s.id,
        paciente: s.paciente.usuario?.nome || "Desconhecido",
        dataHora: s.dataHoraInicio,
        status: s.status,
        agendamentoId: s.agendamentoId
    }));
}