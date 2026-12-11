import prisma from "../lib/prisma";
import { invalidarCacheUsuario, obterContexto } from "./contexto/ai.contexto";
import { processarMensagem, type IAContexto } from "./orquestrador/ai.orquestrador";
import { detectarIntencaoConversacional } from "./skills/conversacional";

interface UsuarioContext {
    especialidade?: string | null;
    nome?: string;
}

export async function processarIA(
    mensagem: string,
    userId: number,
    usuarioContext?: UsuarioContext
) {
    let contexto: IAContexto = {};

    try {
        contexto = await obterContexto(userId);
    } catch (error) {
        console.error("Erro ao carregar contexto:", error);
    }

    const intencaoConversacional = detectarIntencaoConversacional(mensagem);
    const mensagemLower = mensagem.toLowerCase();
    const possuiAcao = ["criar", "agendar", "buscar"].some(acao => mensagemLower.includes(acao));

    if (intencaoConversacional.intencao && !possuiAcao) {
        return {
            tipo: "resposta",
            conteudo: intencaoConversacional.resposta || "Como posso ajudar?",
            suggestions: intencaoConversacional.tipo === "cumprimento"
                ? ["Qual é a sua necessidade hoje?", "Precisa de ajuda com alguma funcionalidade?"]
                : undefined
        };
    }

    if (!contexto.pacientes?.length) {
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
    }

    if (usuarioContext) {
        contexto.usuario = {
            id: userId,
            nome: usuarioContext.nome || contexto.usuario?.nome || "",
            especialidade: usuarioContext.especialidade ?? contexto.usuario?.especialidade,
            role: contexto.usuario?.role || "PROFISSIONAL"
        };
    }

    const resposta = await processarMensagem(mensagem, userId, contexto);

    if (resposta.acoes?.some(acao => acao.sucesso)) {
        invalidarCacheUsuario(userId);
    }

    return {
        tipo: resposta.tipo,
        conteudo: resposta.conteudo,
        data: resposta.dados ?? resposta.acoes,
        suggestions: resposta.sugestoes
    };
}
