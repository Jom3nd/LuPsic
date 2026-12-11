import prisma from "../../lib/prisma";
// Obter agenda diária
export async function obterAgendaDiaria(userId: number, data?: Date): Promise<any[]> {
    const dataConsulta = data || new Date();
    const inicioDia = new Date(dataConsulta);
    inicioDia.setHours(0, 0, 0, 0);

    const fimDia = new Date(dataConsulta);
    fimDia.setHours(23, 59, 59, 999);

    const sessoes = await prisma.sessao.findMany({
        where: {
            usuarioId: userId,
            dataHoraInicio: {
                gte: inicioDia,
                lte: fimDia
            }
        },
        include: {
            paciente: {
                include: {
                    usuario: {
                        select: { nome: true }
                    }
                }
            },
            agendamento: {
                include: {
                    sala: {
                        select: { nome: true }
                    }
                }
            }
        },
        orderBy: { dataHoraInicio: "asc" }
    });

    return sessoes.map(s => ({
        id: s.id,
        paciente: s.paciente.usuario?.nome || "Desconhecido",
        dataHora: s.agendamento?.dataHoraInicio || s.dataHoraInicio,
        sala: s.agendamento?.sala?.nome || "Sem sala"
    }));
}

// Obter agenda semanal
export async function obterAgendaSemanal(userId: number, semanaInicio?: Date): Promise<any[]> {
    const inicio = semanaInicio || obterSegundaFeira(new Date());
    const fim = new Date(inicio);
    fim.setDate(fim.getDate() + 7);

    const sessoes = await prisma.sessao.findMany({
        where: {
            usuarioId: userId,
            dataHoraInicio: {
                gte: inicio,
                lt: fim
            }
        },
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
        orderBy: { dataHoraInicio: "asc" }
    });

    return sessoes.map(s => ({
        dia: s.agendamento?.dataHoraInicio?.toLocaleDateString('pt-BR') || '',
        paciente: s.paciente.usuario?.nome || "Desconhecido",
        dataHora: s.agendamento?.dataHoraInicio?.toLocaleString('pt-BR') || ''
    }));
}

// Verificar conflito de agenda
export async function verificarConflito(
    userId: number,
    dataHoraInicio: Date,
    duracaoMinutos: number = 50,
    salaId?: number,
    excluirId?: number
): Promise<{ temConflito: boolean; conflitoCom?: any }> {
    const dataHoraFim = new Date(dataHoraInicio.getTime() + duracaoMinutos * 60 * 1000);

    const conflitosPorUsuario = {
        usuarioId: userId,
        dataHoraInicio: {
            lt: dataHoraFim,
            gte: new Date(dataHoraInicio.getTime() - duracaoMinutos * 60 * 1000)
        }
    };
    const or: Array<typeof conflitosPorUsuario | { salaId: number; dataHoraInicio: typeof conflitosPorUsuario.dataHoraInicio }> = [
        conflitosPorUsuario
    ];

    if (salaId) {
        or.push({
            salaId,
            dataHoraInicio: conflitosPorUsuario.dataHoraInicio
        });
    }

    const agendamentos = await prisma.agendamento.findMany({
        where: {
            OR: or,
            ...(excluirId ? { id: { not: excluirId } } : {})
        },
        include: {
            paciente: {
                include: {
                    usuario: {
                        select: { nome: true }
                    }
                }
            }
        }
    });

    if (agendamentos.length > 0) {
        return {
            temConflito: true,
            conflitoCom: agendamentos.map(a => ({
                id: a.id,
                paciente: a.paciente.usuario?.nome || "Desconhecido",
                dataHora: a.dataHoraInicio
            }))
        };
    }

    return { temConflito: false };
}

// Obter próximo horário disponível
export async function obterProximoHorarioDisponivel(
    userId: number,
    dataInicio?: Date,
    duracaoMinutos: number = 50
): Promise<Date> {
    const inicio = dataInicio || new Date();
    const limite = new Date(inicio.getTime() + 30 * 24 * 60 * 60 * 1000); // 30 dias

    let dataAtual = new Date(inicio);
    dataAtual.setMinutes(Math.ceil(dataAtual.getMinutes() / 30) * 30, 0, 0);

    while (dataAtual < limite) {
        // Verificar se não é fim de semana
        const diaDaSemana = dataAtual.getDay();
        if (diaDaSemana !== 0 && diaDaSemana !== 6) {
            // Verificar se está em horário comercial (9h-18h)
            const hora = dataAtual.getHours();
            if (hora >= 9 && hora < 18) {
                const conflito = await verificarConflito(userId, dataAtual, duracaoMinutos);
                if (!conflito.temConflito) {
                    return dataAtual;
                }
            }
        }
        dataAtual.setMinutes(dataAtual.getMinutes() + 30);
    }

    return new Date(); // Fallback
}

// Função auxiliar: obter segunda-feira da semana
export function obterSegundaFeira(data: Date): Date {
    const diaDaSemana = data.getDay();
    const diferenca = diaDaSemana === 0 ? -6 : 1 - diaDaSemana;
    const segunda = new Date(data.setDate(data.getDate() + diferenca));
    segunda.setHours(0, 0, 0, 0);
    return segunda;
}

// Obter horários disponíveis para um dia
export async function obterHorariosDisponiveis(
    userId: number,
    data: Date
): Promise<{ hora: string; disponivel: boolean }[]> {
    const sessoesDoDia = await prisma.sessao.findMany({
        where: {
            usuarioId: userId,
            dataHoraInicio: {
                gte: new Date(data.getFullYear(), data.getMonth(), data.getDate()),
                lt: new Date(data.getFullYear(), data.getMonth(), data.getDate() + 1)
            }
        },
        select: { dataHoraInicio: true }
    });

    const horariosMarcados = new Set(
        sessoesDoDia.map(s => s.dataHoraInicio.getHours() + ':' + s.dataHoraInicio.getMinutes())
    );

    const horarios: { hora: string; disponivel: boolean }[] = [];
    const inicio = new Date(data);
    inicio.setHours(9, 0, 0, 0);

    for (let i = 0; i < 18; i++) {
        const horaStr = inicio.getHours() + ':' + (inicio.getMinutes() < 10 ? '0' : '') + inicio.getMinutes();
        horarios.push({
            hora: horaStr,
            disponivel: !horariosMarcados.has(horaStr)
        });
        inicio.setMinutes(inicio.getMinutes() + 30);
    }

    return horarios;
}