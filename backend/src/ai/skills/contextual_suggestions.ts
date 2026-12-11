import { IAContexto } from "../orquestrador/ai.orquestrador";
import { buscarPacienteSemSessaoFutura } from "./paciente";

// Gerar sugestões proativas baseadas no contexto
export function gerarSugestoesContextuais(
    contexto: IAContexto,
    ultimaAcao?: string
): string[] {
    const sugestoes: string[] = [];

    // 1. Usuário logado
    if (contexto.usuario) {
        sugestoes.push(`Bem-vindo, ${contexto.usuario.nome}! Como posso ajudar hoje?`);
    }

    // 2. Pacientes sem sessão futura
    const verificarPacientesSemSessao = async () => {
        try {
            const pacientesSemSessao = await buscarPacienteSemSessaoFutura(
                contexto.usuario?.id || 0
            );

            if (pacientesSemSessao.length > 0) {
                sugestoes.push(
                    `Encontrei ${pacientesSemSessao.length} paciente(s) sem próxima sessão agendada.`
                );
                sugestoes.push(
                    `Deseja agendar sessões para: ${pacientesSemSessao.slice(0, 3).map(p => p.nome).join(', ')}${pacientesSemSessao.length > 3 ? '...' : ''}`
                );
            }
        } catch (error) {
            console.error("Erro ao verificar pacientes sem sessão:", error);
        }
    };

    // 3. Agenda do dia
    if (contexto.agenda && contexto.agenda.length > 0) {
        sugestoes.push("Você tem sessões agendadas para hoje.");
    } else {
        sugestoes.push("Sua agenda está vazia para hoje.");
    }

    // 4. Sugestões específicas baseadas na última ação
    if (ultimaAcao === "criar_paciente") {
        sugestoes.push("Deseja agendar a primeira sessão para este paciente?");
    }

    if (ultimaAcao === "criar_sessao") {
        sugestoes.push("Precisa registrar anotações clínicas para esta sessão?");
    }

    if (ultimaAcao === "buscar_paciente") {
        sugestoes.push("Quer ver o histórico de sessões deste paciente?");
    }

    // Evitar repetições
    return Array.from(new Set(sugestoes)).slice(0, 3);
}

// Tipo de sugestão
export enum TipoSugestao {
    AGENDA = "agenda",
    PACIENTE = "paciente",
    SESSAO = "sessao",
    SISTEMA = "sistema"
}

// Gerar sugestão específica
export function gerarSugestao(
    tipo: TipoSugestao,
    contexto: IAContexto
): string | null {
    switch (tipo) {
        case TipoSugestao.AGENDA:
            if (!contexto.agenda || contexto.agenda.length === 0) {
                return "Sua agenda está vazia. Deseja agendar alguma sessão?";
            }
            const proxima = contexto.agenda[0];
            return `Próxima sessão: ${proxima.paciente} às ${proxima.data.toLocaleString('pt-BR')}`;

        case TipoSugestao.PACIENTE:
            return "Tem quantos pacientes cadastrados? Posso listá-los?";

        case TipoSugestao.SESSAO:
            return "Precisa criar uma nova sessão?";

        case TipoSugestao.SISTEMA:
            return "Precisa de ajuda com alguma funcionalidade do sistema?";

        default:
            return null;
    }
}