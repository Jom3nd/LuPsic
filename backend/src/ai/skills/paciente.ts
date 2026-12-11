import prisma from "../../lib/prisma";
// Buscar paciente por nome (comparação flexível)
export async function buscarPacientePorNome(
    nome: string,
    userId: number
): Promise<{ encontrado: boolean; paciente?: any; similares?: any[] }> {
    const nomeTrimado = nome.trim().toLowerCase();

    // Buscar exato primeiro
    const pacienteExato = await prisma.paciente.findFirst({
        where: {
            profissionalId: userId,
            usuario: {
                nome: {
                    equals: nomeTrimado,
                    mode: "insensitive"
                }
            }
        },
        include: {
            usuario: true,
            agendamentos: {
                where: { status: "PENDENTE" }
            }
        }
    });

    if (pacienteExato) {
        return {
            encontrado: true,
            paciente: pacienteExato,
            similares: []
        };
    }

    // Buscar nomes semelhantes (contêm a mesma string)
    const pacientesSemelhantes = await prisma.paciente.findMany({
        where: {
            profissionalId: userId,
            usuario: {
                nome: {
                    contains: nomeTrimado,
                    mode: "insensitive"
                }
            }
        },
        include: {
            usuario: true,
            agendamentos: {
                where: { status: "PENDENTE" }
            }
        }
    });

    if (pacientesSemelhantes.length > 0) {
        return {
            encontrado: false,
            similares: pacientesSemelhantes
        };
    }

    return { encontrado: false };
}

// Listar pacientes do profissional
export async function listarPacientes(userId: number): Promise<any[]> {
    const pacientes = await prisma.paciente.findMany({
        where: { profissionalId: userId },
        include: {
            usuario: {
                select: { nome: true }
            },
            _count: {
                select: { sessoes: true, agendamentos: true }
            }
        },
        orderBy: {
            usuario: { nome: "asc" }
        }
    });

    return pacientes.map(p => ({
        id: p.id,
        nome: p.usuario?.nome || "Sem nome",
        idade: p.idade,
        sessoes: p._count?.sessoes || 0,
        agendamentos: p._count?.agendamentos || 0
    }));
}

// Verificar se paciente tem sessões futuras
export async function verificarSessionFuturas(
    pacienteId: number,
    userId: number
): Promise<{ temSessoesFuturas: boolean; sessoes?: any[] }> {
    const agora = new Date();

    const sessoes = await prisma.sessao.findMany({
        where: {
            pacienteId,
            usuarioId: userId,
            dataHoraInicio: { gte: agora }
        },
        include: {
            agendamento: true
        },
        orderBy: {
            agendamento: { dataHoraInicio: "asc" }
        }
    });

    return {
        temSessoesFuturas: sessoes.length > 0,
        sessoes
    };
}

// Buscar paciente sem sessão futura
export async function buscarPacienteSemSessaoFutura(userId: number): Promise<any[]> {
    const pacientes = await prisma.paciente.findMany({
        where: { profissionalId: userId },
        include: {
            usuario: true
        }
    });

    const pacientesSemSessao: any[] = [];

    for (const paciente of pacientes) {
        const verificacao = await verificarSessionFuturas(paciente.id, userId);
        if (!verificacao.temSessoesFuturas) {
            pacientesSemSessao.push({
                id: paciente.id,
                nome: paciente.usuario?.nome || "Sem nome"
            });
        }
    }

    return pacientesSemSessao;
}