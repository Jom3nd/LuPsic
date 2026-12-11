import { validarDataNatural } from "./utils";
import { buscarPacientePorNome, listarPacientes } from "./skills/paciente";
import { obterAgendaDiaria, obterAgendaSemanal, verificarConflito } from "./skills/agenda";
import { detectarIntencaoConversacional } from "./skills/conversacional";
import { criarPaciente as criarPacienteService } from "../paciente/paciente.service";
import { criarSessao as criarSessaoSkill } from "./skills/sessao";

// Lista de tools disponíveis (para documentação)
export const tools = [
    {
        name: "criar_paciente",
        description: "Cria um paciente no sistema",
        parameters: {
            nome: "string",
            idade: "number"
        }
    },
    {
        name: "criar_sessao",
        description: "Agenda uma sessão para um paciente",
        parameters: {
            pacienteId: "number",
            dataTexto: "string"
        }
    },
    {
        name: "buscar_paciente",
        description: "Busca paciente por nome",
        parameters: {
            nome: "string"
        }
    },
    {
        name: "listar_pacientes",
        description: "Lista todos os pacientes do profissional",
        parameters: {}
    },
    {
        name: "agenda_diaria",
        description: "Obtém agenda do dia",
        parameters: {
            data: "string (opcional, formato YYYY-MM-DD)"
        }
    },
    {
        name: "agenda_semanal",
        description: "Obtém agenda semanal",
        parameters: {}
    },
    {
        name: "verificar_disponibilidade",
        description: "Verifica horário disponível",
        parameters: {
            dataTexto: "string"
        }
    },
    {
        name: "responder",
        description: "Responde a pergunta do usuário",
        parameters: {
            mensagem: "string"
        }
    }
];

/** Dados necessários para criar paciente via IA */
interface CriarPacienteData {
    nome: string;
    idade: number;
}

/** Dados necessários para criar sessão via IA */
interface CriarSessaoData {
    pacienteId: number;
    dataTexto: string;
}

/** Resultado padronizado de execução de tool */
export interface ToolActionResult {
    tipo: "acao" | "erro" | "resposta";
    message?: string;
    data?: Record<string, unknown>;
    suggestions?: string[];
}

/** Ação parseada da IA */
export interface ParsedAction {
    action: string;
    data: Record<string, unknown>;
    requires_confirmation?: boolean;
}

/** Type guard para CriarPacienteData */
function isCriarPacienteData(data: Record<string, unknown>): data is CriarPacienteData & Record<string, unknown> {
    return typeof data.nome === "string" && (typeof data.idade === "number" || typeof data.idade === "string");
}

/** Type guard para CriarSessaoData */
function isCriarSessaoData(data: Record<string, unknown>): data is CriarSessaoData & Record<string, unknown> {
    return (typeof data.pacienteId === "number" || typeof data.pacienteId === "string") && typeof data.dataTexto === "string";
}

// Funções reais (execução)
export async function criarPaciente(data: Record<string, unknown>, userId: number): Promise<ToolActionResult> {
    if (!isCriarPacienteData(data)) {
        return {
            tipo: "erro",
            message: "Dados inválidos para paciente"
        };
    }

    try {
        const nome = String(data.nome).trim();
        const emailBase = nome.toLowerCase().replace(/[^a-z0-9]+/g, "").slice(0, 40) || "paciente";
        const email = `${emailBase}.${Date.now()}@mindful.com`;
        const paciente = await criarPacienteService({
            nome,
            idade: Number(data.idade),
            email
        }, userId);

        return {
            tipo: "acao",
            message: "Paciente criado com sucesso",
            data: paciente as unknown as Record<string, unknown>
        };
    } catch (error: unknown) {
        return {
            tipo: "erro",
            message: `Erro ao criar paciente: ${error instanceof Error ? error.message : "erro desconhecido"}`
        };
    }
}

export async function criarSessao(data: Record<string, unknown>, userId: number): Promise<ToolActionResult> {
    if (!isCriarSessaoData(data)) {
        return {
            tipo: "erro",
            message: "Dados inválidos para sessão"
        };
    }

    try {
        const resultado = await criarSessaoSkill(
            Number(data.pacienteId),
            data.dataTexto,
            userId
        );

        if (!resultado.sucesso) {
            return {
                tipo: "erro",
                message: resultado.mensagem
            };
        }

        return {
            tipo: "acao",
            message: resultado.mensagem,
            data: resultado.sessao as unknown as Record<string, unknown>
        };
    } catch (error: unknown) {
        return {
            tipo: "erro",
            message: `Erro ao criar sessão: ${error instanceof Error ? error.message : "erro desconhecido"}`
        };
    }
}

// Tool: Buscar paciente
export async function buscar_paciente(data: Record<string, unknown>, userId: number): Promise<ToolActionResult> {
    if (!data.nome || typeof data.nome !== "string") {
        return {
            tipo: "erro",
            message: "Nome do paciente é obrigatório"
        };
    }

    const resultado = await buscarPacientePorNome(data.nome, userId);

    if (resultado.encontrado) {
        return {
            tipo: "acao",
            message: `Paciente encontrado: ${resultado.paciente?.usuario?.nome || "Sem nome"}`,
            data: resultado.paciente
        };
    }

    if (resultado.similares && resultado.similares.length > 0) {
        return {
            tipo: "resposta",
            message: `Não encontrei exatamente "${data.nome}". Encontrei nomes similares: ${resultado.similares.map(p => p.usuario?.nome).join(', ')}`,
            suggestions: ["Precisa selecionar um paciente específico?", "Quer buscar outro nome?"]
        };
    }

    return {
        tipo: "resposta",
        message: `Não encontrei pacientes com nome contendo "${data.nome}"`
    };
}

// Tool: Listar pacientes
export async function listar_pacientes(data: Record<string, unknown>, userId: number): Promise<ToolActionResult> {
    const pacientes = await listarPacientes(userId);

    return {
        tipo: "acao",
        message: `Encontrei ${pacientes.length} pacientes`,
        data: { pacientes }
    };
}

// Tool: Agenda diária
export async function agenda_diaria(data: Record<string, unknown>, userId: number): Promise<ToolActionResult> {
    let dataConsulta: Date | undefined;

    if (data.data) {
        const dataInformada = new Date(data.data as string);
        if (!Number.isNaN(dataInformada.getTime())) {
            dataConsulta = dataInformada;
        }
    }

    const sessoes = await obterAgendaDiaria(userId, dataConsulta);

    return {
        tipo: "acao",
        message: sessoes.length > 0
            ? `Encontrei ${sessoes.length} sessão(ões) no dia`
            : "Nenhuma sessão agendada para este dia",
        data: { sessoes }
    };
}

// Tool: Agenda semanal
export async function agenda_semanal(data: Record<string, unknown>, userId: number): Promise<ToolActionResult> {
    const sessoes = await obterAgendaSemanal(userId);

    return {
        tipo: "acao",
        message: sessoes.length > 0
            ? `Encontrei ${sessoes.length} sessão(ões) na semana`
            : "Agenda semanal vazia",
        data: { sessoes }
    };
}

// Tool: Verificar disponibilidade
export async function verificar_disponibilidade(data: Record<string, unknown>, userId: number): Promise<ToolActionResult> {
    if (!data.dataTexto || typeof data.dataTexto !== "string") {
        return {
            tipo: "erro",
            message: "Data/hora é obrigatório"
        };
    }

    let datahora: Date;
    try {
        datahora = validarDataNatural(data.dataTexto);
    } catch {
        return {
            tipo: "erro",
            message: "Formato de data/hora inválido"
        };
    }

    const conflito = await verificarConflito(userId, datahora);

    return {
        tipo: "acao",
        message: conflito.temConflito
            ? `Horário não disponível. Conflito com: paciente(s)`
            : "Horário disponível!",
        data: { disponivel: !conflito.temConflito }
    };
}

// Tool: Responder (conversacional)
export async function responder(data: Record<string, unknown>, userId: number): Promise<ToolActionResult> {
    if (!data.mensagem || typeof data.mensagem !== "string") {
        return {
            tipo: "erro",
            message: "Mensagem é obrigatória"
        };
    }

    const intencao = detectarIntencaoConversacional(data.mensagem);

    if (intencao.intencao) {
        return {
            tipo: "resposta",
            message: intencao.resposta || "Como posso ajudar?",
            suggestions: intencao.tipo === "cumprimento"
                ? ["Qual é a sua necessidade hoje?", "Precisa de ajuda com alguma funcionalidade?"]
                : ["Precisa de mais alguma coisa?", "Quer que eu ajude com algo específico?"]
        };
    }

    return {
        tipo: "resposta",
        message: "Estou aqui para ajudar! Posso ajudar com agendamentos, pacientes, ou outras tarefas."
    };
}

/** Tipo da função de execução de tool */
type ToolExecutor = (data: Record<string, unknown>, userId: number) => Promise<ToolActionResult>;

// Mapeamento das tools (com underscore para compatibilidade)
export const toolMap: Record<string, ToolExecutor> = {
    criar_paciente: criarPaciente,
    criar_sessao: criarSessao,
    buscar_paciente,
    listar_pacientes,
    agenda_diaria,
    agenda_semanal,
    verificar_disponibilidade,
    responder,
};

// Função compatível com a antiga interface
export async function criarPacienteIA(data: Record<string, unknown>, userId: number): Promise<ToolActionResult> {
    return criarPaciente(data, userId);
}

export async function criarSessaoIA(data: Record<string, unknown>, userId: number): Promise<ToolActionResult> {
    return criarSessao(data, userId);
}

// Validação
export function validarTool(parsed: ParsedAction): boolean {
    const tool = tools.find(t => t.name === parsed.action);

    if (!tool) {
        console.log("Tool inexistente");
        return false;
    }

    for (const key of Object.keys(tool.parameters)) {
        if (!parsed.data || !(key in parsed.data)) {
            console.log("Campo faltando:", key);
            return false;
        }
    }

    return true;
}