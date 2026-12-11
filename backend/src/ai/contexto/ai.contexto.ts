import prisma from "../../lib/prisma";
import type { IAContexto } from "../orquestrador/ai.orquestrador";

// Cache de contexto por usuário (em memória)
// Em produção, considerar Redis ou banco para persistência
const cacheComTimestamp = new Map<number, ContextoCacheItem>();

// Timeout para limpeza do cache (1 hora)
const CACHE_TIMEOUT = 60 * 60 * 1000;

interface ContextoCacheItem {
    contexto: IAContexto;
    timestamp: number;
}

export async function obterContexto(userId: number): Promise<IAContexto> {
    // Verificar cache
    const cached = cacheComTimestamp.get(userId);
    const agora = Date.now();

    if (cached && (agora - cached.timestamp) < CACHE_TIMEOUT) {
        return cached.contexto;
    }

    // Buscar dados do banco
    try {
        const contexto = await carregarContexto(userId);
        cacheComTimestamp.set(userId, { contexto, timestamp: agora });
        return contexto;
    } catch (error) {
        console.error("Erro ao carregar contexto:", error);
        return {};
    }
}

async function carregarContexto(userId: number): Promise<IAContexto> {
    const contexto: IAContexto = {};

    try {
        // 1. Usuário
        const usuario = await prisma.usuario.findUnique({
            where: { id: userId },
            select: {
                id: true,
                nome: true,
                especialidade: true,
                role: true
            }
        });

        if (usuario) {
            contexto.usuario = usuario;
        }

        // 2. Pacientes
        const pacientesRaw = await prisma.paciente.findMany({
            where: { profissionalId: userId },
            include: {
                usuario: {
                    select: { nome: true }
                }
            }
        });

        contexto.pacientes = pacientesRaw.map(p => ({
            id: p.id,
            nome: p.usuario?.nome || "Sem Nome"
        }));

        // 3. Agenda (sessões)
        const sessoes = await prisma.sessao.findMany({
            where: {
                usuarioId: userId,
                agendamentoId: { not: null }
            },
            include: {
                agendamento: true,
                paciente: {
                    include: {
                        usuario: {
                            select: { nome: true }
                        }
                    }
                }
            },
        });

        contexto.agenda = sessoes
            .map(s => ({
            id: s.id,
            data: s.agendamento?.dataHoraInicio ?? s.dataHoraInicio,
            paciente: s.paciente.usuario?.nome || "Desconhecido",
            sala: s.agendamento?.salaId ? `Sala ${s.agendamento.salaId}` : undefined
            }))
            .sort((a, b) => a.data.getTime() - b.data.getTime());

    } catch (error) {
        console.error("Erro ao carregar contexto completo:", error);
    }

    return contexto;
}

// Limpar cache de um usuário
export function limparCache(userId: number): void {
    cacheComTimestamp.delete(userId);
}

// Limpar todo o cache
export function limparCacheGlobal(): void {
    cacheComTimestamp.clear();
}

// Invalidar cache após mudanças críticas
export function invalidarCacheUsuario(userId: number): void {
    cacheComTimestamp.delete(userId);
}