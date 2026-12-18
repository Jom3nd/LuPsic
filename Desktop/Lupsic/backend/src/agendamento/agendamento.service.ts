import { StatusAgendamento } from "@prisma/client";
import prisma from "../lib/prisma";

const EMAIL_SALA_PRIVADA = process.env.EMAIL_ADDRESS;

export async function criarAgendamento(dataHoraInicio: string, dataHoraFim: string, observacao: string, usuarioId: number, pacienteId: number, salaId: number) {
    // 0. Validação de horário comercial: apenas das 07:00 às 20:00
    const inicio = new Date(dataHoraInicio);
    const horaInicio = inicio.getHours();
    const minutoInicio = inicio.getMinutes();
    const fim = new Date(dataHoraFim);
    const horaFim = fim.getHours();
    const minutoFim = fim.getMinutes();

    if (horaInicio < 7 || horaInicio >= 20 || (horaInicio === 20 && minutoInicio > 0)) {
        throw new Error("Agendamentos permitidos apenas das 07:00 às 20:00.");
    }
    if (horaFim > 20 || (horaFim === 20 && minutoFim > 0)) {
        throw new Error("O término do agendamento deve ser até 20:00.");
    }
    // Validar que a data de fim seja posterior à data de início e duração positiva
    if (fim <= inicio) {
        throw new Error("Data de término deve ser posterior à data de início.");
    }

    // 1. Busca os detalhes da sala e do usuário simultaneamente para validação
    const [sala, usuario] = await Promise.all([
        prisma.sala.findUnique({ where: { id: salaId } }),
        prisma.usuario.findUnique({ where: { id: usuarioId } })
    ]);

    if (!sala) throw new Error("Sala não encontrada no sistema.");
    if (!usuario) throw new Error("Usuário não encontrado.");

    // 2. Validação da Sala 02 (Amor) - Privativa de forma segura
    // Também adicionamos a checagem se o usuário é MASTER como redundância de segurança
    if (sala.numeroDaSala === 2) {
        const ehODono = usuario.email === EMAIL_SALA_PRIVADA;
        const ehMaster = usuario.role === "MASTER";

        if (!ehODono && !ehMaster) {
            throw new Error("Acesso negado: A Sala 02 é de uso privativo.");
        }
    }

    // 3. Validação da Sala 05 (Resiliência) - Almoxarifado
    if (sala.numeroDaSala === 5 && sala.situacao === "INATIVA") {
        throw new Error("Agendamento bloqueado: A Sala 05 está atualmente configurada como almoxarifado.");
    }
    if (sala.situacao !== "ATIVA") {
        throw new Error(`Agendamento bloqueado: Esta sala está com status de ${sala.situacao}.`);
    }

    // 4. Validação de Conflito de Horários (Ignora bloqueio se for a Sala 09)
    if (sala.numeroDaSala !== 9) {
        const agendamentoConflitante = await prisma.agendamento.findFirst({
            where: {
                salaId: salaId,
                status: { not: "CANCELADO" },
                AND: [
                    { dataHoraInicio: { lt: new Date(dataHoraFim) } },
                    { dataHoraFim: { gt: new Date(dataHoraInicio) } }
                ]
            }
        });

        if (agendamentoConflitante) {
            throw new Error("Já existe um agendamento nesta sala para o horário selecionado.");
        }
    }

    // 5. Validação de Conflito de Horários para o Profissional (independente da sala)
    const agendamentoConflitanteProfissional = await prisma.agendamento.findFirst({
        where: {
            usuarioId: usuarioId,
            status: { not: "CANCELADO" },
            AND: [
                { dataHoraInicio: { lt: new Date(dataHoraFim) } },
                { dataHoraFim: { gt: new Date(dataHoraInicio) } }
            ]
        }
    });

    if (agendamentoConflitanteProfissional) {
        throw new Error("Profissional já possui agendamento neste horário em outra sala.");
    }

    // 6. Idempotency check: avoid duplicate agendamentos for the same user/date/sala
    const existingAgendamento = await prisma.agendamento.findFirst({
        where: {
            usuarioId: usuarioId,
            salaId: salaId,
            dataHoraInicio: { lte: new Date(dataHoraFim) },
            dataHoraFim: { gte: new Date(dataHoraInicio) },
            status: { not: "CANCELADO" }
        }
    });

    if (existingAgendamento) {
        // Return existing agendamento instead of creating a new one
        return existingAgendamento;
    }

    const agendamento = await prisma.agendamento.create({
        data: {
            dataHoraInicio: new Date(dataHoraInicio),
            dataHoraFim: new Date(dataHoraFim),
            observacao,
            usuarioId: usuarioId,
            pacienteId: pacienteId,
            salaId: salaId,
            status: "PENDENTE"
        }
    });

    // Garante que o paciente apareça para o profissional do agendamento
    await prisma.paciente.updateMany({
        where: { id: pacienteId },
        data: { profissionalId: usuarioId }
    });

    return agendamento;
}

export async function listarAgendamentosPorRole(role: string, userId: number) {
    // Definimos um objeto de inclusão padrão para garantir que PACIENTE e SALA
    // sempre venham juntos na consulta, trazendo seus respectivos nomes.
    const inclusaoPadrao = {
        paciente: {
            include: {
                usuario: {
                    select: {
                        nome: true // O nome agora mora na tabela Usuario
                    }
                }
            }
        },
        sala: {
            select: {
                nome: true
            }
        }
    };

    if (role === "MASTER" || role === "FUNCIONARIO") {
        return prisma.agendamento.findMany({
            include: { ...inclusaoPadrao, usuario: { select: { nome: true } } },
            orderBy: { dataHoraInicio: 'asc' }
        });
    } else if (role === "PROFISSIONAL") {
        return prisma.agendamento.findMany({
            where: { usuarioId: userId },
            include: inclusaoPadrao,
            orderBy: { dataHoraInicio: 'asc' }
        });
    } else {
        // Se for PACIENTE: O userId recebido do login bate com o 'usuarioId' da tabela Paciente
        return prisma.agendamento.findMany({
            where: { paciente: { usuarioId: userId } },
            include: { ...inclusaoPadrao, usuario: { select: { nome: true } } },
            orderBy: { dataHoraInicio: 'asc' }
        });
    }
}

export async function atualizarStatusAgendamento(id: number, status: StatusAgendamento) {
    const agendamento = await prisma.agendamento.findUnique({
        where: { id },
        select: {
            status: true,
            pacienteId: true,
            usuarioId: true
        }
    });

    if (!agendamento) {
        throw new Error("Agendamento não encontrado");
    }

    const currentStatus = agendamento.status;

    // Definir transições permitidas
    const allowedTransitions = {
        PENDENTE: ["CONFIRMADO"],
        CONFIRMADO: ["CONCLUIDO", "CANCELADO"],
        CONCLUIDO: [],
        CANCELADO: [],
        // Add default case for safety
        _: []
    };

    if (!allowedTransitions[currentStatus]?.includes(status)) {
        throw new Error(`Transição de status inválida: ${currentStatus} → ${status}`);
    }

    const updatedAgendamento = await prisma.agendamento.update({
        where: { id },
        data: { status }
    });

    // Ao confirmar, garante o vínculo do paciente com o profissional (cobre agendamentos antigos)
    if (status === "CONFIRMADO") {
        await prisma.paciente.updateMany({
            where: { id: agendamento.pacienteId },
            data: { profissionalId: agendamento.usuarioId }
        });
    }

    return updatedAgendamento;
}