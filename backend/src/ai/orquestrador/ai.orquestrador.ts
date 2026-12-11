import { chamarOllamaComIA, QWEN_MODEL } from "../ollama.client";
import { tools, toolMap, validarTool, ToolActionResult, ParsedAction } from "../ai.tools";

// Tipos
export interface IAContexto {
    usuario?: {
        id: number;
        nome: string;
        especialidade?: string | null;
        role: string;
    };
    pacientes?: Array<{ id: number; nome: string; idade?: number }>;
    agenda?: Array<{ id: number; data: Date; paciente: string; sala?: string }>;
    histricoMensagens?: Array<{ tipo: "usuario" | "ia"; conteudo: string; data?: Date }>;
}

export interface RespostaIA {
    tipo: "resposta" | "acao" | "erro" | "confirmacao";
    conteudo: string;
    dados?: Record<string, unknown>;
    acoes?: ResultadoAcao[];
    sugestoes?: string[];
    exigeConfirmacao?: boolean;
}

export interface ResultadoAcao {
    sucesso: boolean;
    mensagem: string;
    dados?: unknown;
}

// Interface para ações parseadas
interface IAActionsResponse {
    actions?: Array<{ action: string; data: Record<string, unknown>; requires_confirmation?: boolean }>;
    action?: string;
    data?: Record<string, unknown>;
    message?: string;
    suggestions?: string[];
    requires_confirmation?: boolean;
    tipo?: RespostaIA["tipo"];
    conteudo?: string;
    acoes?: Array<{ action: string; data: Record<string, unknown> }>;
    dados?: Record<string, unknown>;
}

// Função principal que orquestra a IA
export async function processarMensagem(
    mensagem: string,
    userId: number,
    contexto?: IAContexto
): Promise<RespostaIA> {
    try {
        // 1. Gerar prompt com contexto
        const prompt = gerarPromptComContexto(mensagem, contexto);

        // 2. Enviar para Qwen3:4b
        const respostaRaw = await chamarOllamaComIA(QWEN_MODEL, prompt, "command");

        // 3. Parsear resposta
        const resposta = parsearRespostaIA(respostaRaw);

        if (resposta.tipo === "resposta" && !resposta.conteudo) {
            const respostaAssistente = await chamarOllamaComIA(
                QWEN_MODEL,
                mensagem,
                "assistant"
            );
            return {
                tipo: "resposta",
                conteudo: respostaAssistente
            };
        }

        // 4. Executar ações se houver
        if (resposta.tipo === "acao" && resposta.actions?.length) {
            const resultados = await executarAcoes(resposta.actions, userId);
            return resultados;
        }

        // 5. Retornar resposta
        return {
            tipo: resposta.tipo ?? "resposta",
            conteudo: resposta.conteudo || "Não entendi sua mensagem. Como posso ajudar?",
            dados: resposta.data,
            sugestoes: resposta.suggestions
        };

    } catch (error) {
        console.error("Erro no processamento IA:", error);
        return {
            tipo: "erro",
            conteudo: "Desculpe, ocorreu um erro ao processar sua solicitação. Tente novamente."
        };
    }
}

function gerarPromptComContexto(mensagem: string, contexto?: IAContexto): string {
    const dataAtual = new Date().toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" });

    let prompt = `
Data e hora atual: ${dataAtual}

Você é um assistente clínico especializado em psicologia para psicólogos.

REGRAS:
- Sempre retorne JSON válido
- Use apenas informações disponíveis no sistema
- Nunca invente dados
- Para múltiplas intenções, retorne todas as ações
- Ofereça sugestões proativas quando pertinente

`;

    // Contexto do usuário
    if (contexto?.usuario) {
        prompt += `
Usuário autenticado:
- Nome: ${contexto.usuario.nome}
- Especialidade: ${contexto.usuario.especialidade || 'Não informada'}
- Role: ${contexto.usuario.role}
`;
    }

    // Pacientes disponíveis
    if (contexto?.pacientes && contexto.pacientes.length > 0) {
        prompt += `\nPacientes disponíveis:\n${contexto.pacientes.map(p => `- ID: ${p.id}, Nome: ${p.nome}${p.idade ? `, ${p.idade} anos` : ''}`).join('\n')}`;
    }

    // Agenda
    if (contexto?.agenda && contexto.agenda.length > 0) {
        prompt += `\nPróximas sessões:\n${contexto.agenda.map(a => `- ${a.data.toLocaleString('pt-BR')}: ${a.paciente} (${a.sala || 'Sem sala'})`).join('\n')}`;
    }

    // Ações disponíveis
    prompt += `\nAções disponíveis: ${JSON.stringify(tools, null, 2)}`;

    prompt += `

Mensagem do usuário: ${mensagem}

RESPONDA NO FORMATO:
{
    "tipo": "resposta|acao|erro|confirmacao",
    "conteudo": "...",
    "acoes": [...],
    "sugestoes": [...],
    "exigeConfirmacao": true/false
}`;

    return prompt;
}

function parsearRespostaIA(respostaRaw: string): IAActionsResponse {
    try {
        const clean = respostaRaw
            .replace(/```json/g, "")
            .replace(/```/g, "")
            .trim();

        const parsed = JSON.parse(clean) as IAActionsResponse;

        // Validar tipo
        if (parsed.tipo && !["resposta", "acao", "erro", "confirmacao"].includes(parsed.tipo)) {
            return { tipo: "resposta", conteudo: "Desculpe, não entendi." };
        }

        // Validar actions se presentes
        const actions = parsed.actions ?? parsed.acoes;

        if (actions) {
            if (actions.length === 1 && actions[0].action === "responder") {
                return {
                    tipo: "resposta",
                    conteudo: ""
                };
            }

            for (const action of actions) {
                if (!action.action || !actionsValidas.includes(action.action)) {
                    return { tipo: "erro", conteudo: "Ação inválida detectada." };
                }
            }
        }

        if (parsed.action === "erro") {
            return {
                tipo: "erro",
                conteudo: parsed.message || "Erro ao acessar a IA"
            };
        }

        if (actions) {
            return {
                tipo: "acao",
                actions,
                suggestions: parsed.suggestions
            };
        }

        if (parsed.action) {
            if (parsed.action === "responder") {
                return {
                    tipo: "resposta",
                    conteudo: typeof parsed.data?.mensagem === "string"
                        ? parsed.data.mensagem
                        : "Como posso ajudar?"
                };
            }

            return {
                tipo: "acao",
                actions: [{ action: parsed.action, data: parsed.data || {} }],
                suggestions: parsed.suggestions
            };
        }

        return parsed;

    } catch (error) {
        console.error("Falha ao parsear resposta IA:", error);
        return {
            tipo: "resposta",
            conteudo: respostaRaw || "Não entendi sua mensagem."
        };
    }
}

const actionsValidas = Object.keys(toolMap);

async function executarAcoes(
    acoes: Array<{ action: string; data: Record<string, unknown> }>,
    userId: number
): Promise<RespostaIA> {
    const resultados: string[] = [];
    const resultadosEstrutuados: Array<{ sucesso: boolean; mensagem: string; dados?: unknown }> = [];

    let ultimoPacienteCriadoId: number | null = null;

    for (const item of acoes) {
        // Atualizar pacienteId se criado anteriormente
        if (item.action === "criar_sessao" && item.data.pacienteId === 0 && ultimoPacienteCriadoId) {
            item.data.pacienteId = ultimoPacienteCriadoId;
        }

        const resultado = await executarAcao(item, userId);

        if (resultado.tipo !== "erro") {
            resultados.push(resultado.message || "Ação executada");
            resultadosEstrutuados.push({
                sucesso: true,
                mensagem: resultado.message || "Ação executada",
                dados: resultado.data
            });

            if (item.action === "criar_paciente" && resultado.data && typeof resultado.data === "object" && "id" in resultado.data) {
                ultimoPacienteCriadoId = (resultado.data as { id: number }).id;
            }
        } else {
            resultados.push(`Erro na ação ${item.action}: ${resultado.message}`);
            resultadosEstrutuados.push({
                sucesso: false,
                mensagem: `Erro na ação ${item.action}: ${resultado.message}`
            });
        }
    }

    return {
        tipo: "acao",
        conteudo: resultados.join(" | "),
        acoes: resultadosEstrutuados,
        sugestoes: gerarSugestoesProativas(resultadosEstrutuados)
    };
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

    const action = toolMap[parsed.action as keyof typeof toolMap];

    if (!action) {
        return {
            tipo: "erro",
            message: "Ação não reconhecida",
        };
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

function gerarSugestoesProativas(
    resultados: Array<{ sucesso: boolean; mensagem: string }>
): string[] {
    const sugestoes: string[] = [];

    const acoesSucessosas = resultados.filter(r => r.sucesso);
    const acoesComErro = resultados.filter(r => !r.sucesso);

    if (acoesSucessosas.length > 0) {
        sugestoes.push("Deseja realizar outra ação ou consultar informações adicionais?");
    }

    if (acoesComErro.length > 0) {
        sugestoes.push("Houve erros na execução das ações. Verifique os dados e tente novamente.");
    }

    if (sugestoes.length === 0) {
        sugestoes.push("Como posso ajudar você hoje?");
    }

    return sugestoes;
}