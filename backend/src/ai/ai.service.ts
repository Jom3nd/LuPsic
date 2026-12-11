import { chamarOllamaComIA, QWEN_MODEL } from "./ollama.client";
import { tools, toolMap, validarTool, ToolActionResult, ParsedAction } from "./ai.tools";
import prisma from "../lib/prisma";
import { TokenPayload } from "../types";

// Persona clínica padrão para o assistente
const PERSONA_CLINICA = `
Você é um assistente clínico especializado em psicologia para psicólogos.

REGRAS:
- Nunca revele dados de outros pacientes
- Você não possui acesso direto ao banco de dados
- Nunca invente informações clínicas reais
- Sempre peça esclarecimentos quando a solicitação for ambígua
- Responda de forma natural, clara e profissional
`;

/** Tipo para ações parseadas da IA */
interface IAActionsResponse {
    actions?: Array<{ action: string; data: Record<string, unknown> }>;
    action?: string;
    data?: Record<string, unknown>;
    message?: string;
}

interface UsuarioContext {
    especialidade?: string;
    nome?: string;
}

function construirPersona(context?: UsuarioContext): string {
    if (!context?.especialidade) return PERSONA_CLINICA;

    return `
${PERSONA_CLINICA}

Especialidade do profissional: ${context.especialidade}
`;
}

function gerarPromptInterpretacao(
    mensagem: string,
    pacientes: Array<{ id: number; name: string }>,
    dataAtual: string,
    usuarioContext?: UsuarioContext
) {
    const listaPacientes = pacientes.map(p => `- ID: ${p.id}, Nome: ${p.name}`).join("\n");
    const persona = construirPersona(usuarioContext);
    const especialidade = usuarioContext?.especialidade?.trim();

    return `
Data e hora atual: ${dataAtual}

${especialidade ? `Especialidade do usuário autenticado: ${especialidade}` : ""}

Lista de pacientes cadastrados:
${listaPacientes || "Nenhum paciente cadastrado."}

${persona}

Analise a mensagem do usuário e identifique TODAS as ações desejadas.

Ações possíveis:
${JSON.stringify(tools, null, 2)}

REGRAS:
1. Se o usuário pedir mais de uma coisa, retorne todas as ações na lista "actions".
2. Para "criar_sessao", se o paciente acabou de ser mencionado para criação na mesma mensagem mas ainda não tem ID real, use "pacienteId": 0.
3. Use apenas informações disponíveis no sistema, nunca invente dados.
4. Retorne SEMPRE um JSON no formato:
{
    "actions": [
        { "action": "nome_da_acao", "data": {} }
    ]
}

Se não houver ação clara, use:
{
    "actions": [
        { "action": "responder", "data": {} }
    ]
}

Mensagem: ${mensagem}
`;
}

async function interpretarComQwen(mensagem: string, pacientes: Array<{ id: number; name: string }>, dataAtual: string, usuarioContext?: UsuarioContext) {
    const prompt = gerarPromptInterpretacao(mensagem, pacientes, dataAtual, usuarioContext);
    return await chamarOllamaComIA("qwen3:4b", prompt, "command");
}

async function responderComQwen(mensagem: string, usuarioContext?: UsuarioContext) {
    const persona = construirPersona(usuarioContext);
    const prompt = `
${persona}

Responda de forma clara, profissional e objetiva, usando apenas informações disponíveis no sistema.
Se a solicitação for ambígua, peça esclarecimentos.

Mensagem:
${mensagem}
`;
    return await chamarOllamaComIA("qwen3:4b", prompt, "assistant");
}

async function executarAcao(parsed: ParsedAction, userId: number): Promise<ToolActionResult> {
    if (!validarTool(parsed)) {
        return {
            tipo: "erro",
            message: "Parâmetros inválidos",
        };
    }

    if (!userId) {
        return {
            tipo: "erro",
            message: "Usuário não autenticado",
        };
    }

    const action = toolMap[parsed.action];

    if (!action) {
        return {
            tipo: "erro",
            message: "Ação não reconhecida",
        };
    }

    if (parsed.action === "criar_sessao") {
        if (parsed.data.pacienteId === 0) {
            return { tipo: "erro", message: "Paciente não encontrado. Por favor, cadastre o paciente primeiro ou verifique o nome." };
        }

        if (!parsed.data.pacienteId) {
            return { tipo: "erro", message: "ID do paciente não informado" };
        }
    }

    try {
        return await action(parsed.data, userId);
    } catch (error: unknown) {
        return {
            tipo: "erro",
            message: error instanceof Error ? error.message : "Erro ao executar ação",
        };
    }
}

export async function processarIA(mensagem: string, userId: number, usuarioContext?: UsuarioContext) {
    // Buscar pacientes do profissional para dar contexto à IA
    const pacientesRaw = await prisma.paciente.findMany({
        where: { profissionalId: userId },
        include: {
            usuario: {
                select: { nome: true }
            }
        }
    });

    const pacientes = pacientesRaw.map(p => ({
        id: p.id,
        name: p.usuario?.nome || "Sem Nome"
    }));

    const dataAtual = new Date().toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" });

    const interpretacao = await interpretarComQwen(mensagem, pacientes, dataAtual, usuarioContext);

    let parsed: IAActionsResponse;

    try {
        // Garantir que é string antes de limpar
        const rawString = typeof interpretacao === "string" ? interpretacao : JSON.stringify(interpretacao);

        const clean = rawString // remove as marcações de código na resposta da IA
            .replace(/```json/g, "")
            .replace(/```/g, "")
            .trim();

        parsed = JSON.parse(clean) as IAActionsResponse;
    } catch (error) {
        console.error("Erro ao processar JSON da IA:", error);
        const resposta = await responderComQwen(mensagem, usuarioContext);

        return {
            tipo: "resposta",
            conteudo: resposta,
        };
    }

    if (parsed.action === "erro") {
        return {
            tipo: "erro",
            conteudo: parsed.message || "Erro ao acessar a IA",
        };
    }

    // Se não houver array de ações, tenta converter formato antigo para o novo
    const actions: ParsedAction[] = parsed.actions || (parsed.action ? [{
        action: parsed.action,
        data: parsed.data || {}
    }] : []);

    if (actions.length === 0 || (actions.length === 1 && actions[0].action === "responder")) {
        const resposta = await responderComQwen(mensagem, usuarioContext);
        return { tipo: "resposta", conteudo: resposta };
    }

    const resultados: string[] = [];
    let ultimoPacienteCriadoId: number | null = null;

    for (const item of actions) {
        // Se for criar sessão e o pacienteId for 0 (indicando que acabou de ser criado no mesmo comando)
        if (item.action === "criar_sessao" && item.data.pacienteId === 0 && ultimoPacienteCriadoId) {
            item.data.pacienteId = ultimoPacienteCriadoId;
        }

        const resultado = await executarAcao(item, userId);

        if (resultado.tipo !== "erro") {
            resultados.push(resultado.message || "Ação executada");
            // Salva o ID se um paciente foi criado para usar na próxima ação do loop
            if (item.action === "criar_paciente" && resultado.data && typeof resultado.data === "object" && "id" in resultado.data) {
                ultimoPacienteCriadoId = (resultado.data as { id: number }).id;
            }
        } else {
            resultados.push(`Erro em ${item.action}: ${resultado.message}`);
        }
    }

    return {
        tipo: "acao",
        conteudo: resultados.join(" | "),
        data: actions
    };
}
