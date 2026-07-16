import { chamarOllamaComIA } from "./ollama.client";
import { tools, toolMap, validarTool } from "./ai.tools";
import prisma from "../lib/prisma";

function construirPersona(usuarioContext?: { role?: string; especialidade?: string | null }) {
    const role = usuarioContext?.role?.toUpperCase() || "PROFISSIONAL";
    const especialidade = usuarioContext?.especialidade?.trim();

    if (role === "FUNCIONARIO") {
        return `Você é uma assistente administrativa para a clínica. Atue como uma assistente administrativa, auxiliando na gestão da clínica por meio de análises e automações. Foque em resumos e relatórios de utilização de salas, ocupação e conflitos de agenda, sugestões de otimização, identificação de cancelamentos e faltas recorrentes, criação de documentos administrativos, avisos para pacientes e colaboradores, respostas sobre procedimentos internos e transformação de dados em tabelas, listas e relatórios claros.`;
    }

    if (role === "PACIENTE") {
        return `Você é um assistente voltado ao paciente, com linguagem simples, acolhedora e objetiva.`;
    }

    if (role === "MASTER") {
        return `Você é um assistente administrativo e operacional, com foco em gestão clínica, permissões e organização do sistema.`;
    }

    return `Você é um assistente clínico para psicólogos, com foco em organização, atendimento e suporte terapêutico.`;
}

function gerarPromptInterpretacao(mensagem: string, pacientes: any[], dataAtual: string, usuarioContext?: { role?: string; especialidade?: string | null }) {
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
4. Respeite as permissões do usuário autenticado e peça esclarecimentos quando a solicitação for ambígua.
5. Retorne SEMPRE um JSON no formato:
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

Mensagem do Usuário: ${mensagem}
`;
}


async function interpretarComQwen(mensagem: string, pacientes: any[], dataAtual: string, usuarioContext?: { role?: string; especialidade?: string | null }) {
    const prompt = gerarPromptInterpretacao(mensagem, pacientes, dataAtual, usuarioContext);
    return await chamarOllamaComIA("qwen2.5-coder:7b", prompt);
}

async function responderComLlama(mensagem: string, usuarioContext?: { role?: string; especialidade?: string | null }) {
    const persona = construirPersona(usuarioContext);
    const prompt = `
${persona}

Responda de forma clara, profissional e objetiva, usando apenas informações disponíveis no sistema.
Se a solicitação for ambígua, peça esclarecimentos.

Mensagem:
${mensagem}
`;

    return await chamarOllamaComIA("llama3", prompt);
}

async function executarAcao(parsed: any, userId: number) {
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
    } catch (error: any) {
        return {
            tipo: "erro",
            message: error.message || "Erro ao executar ação",
        };
    }
}

export async function processarIA(mensagem: string, userId: number, usuarioContext?: { role?: string; especialidade?: string | null }) {
    let perfilUsuario: { role?: string; especialidade?: string | null } | undefined = usuarioContext;

    try {
        const perfilUsuarioBase = usuarioContext ?? await prisma.usuario.findUnique({
            where: { id: userId },
            select: { role: true } as any
        }) as any;

        perfilUsuario = perfilUsuarioBase
            ? {
                role: perfilUsuarioBase.role,
                especialidade: usuarioContext?.especialidade ?? null
            }
            : undefined;
    } catch (error) {
        console.warn("Não foi possível obter contexto do usuário para a IA:", error);
    }

    let pacientes: any[] = [];

    try {
        const pacientesRaw = await prisma.paciente.findMany({
            where: { profissionalId: userId } as any,
            include: {
                usuario: {
                    select: { nome: true }
                }
            }
        } as any) as any;

        pacientes = pacientesRaw.map((p: any) => ({
            id: p.id,
            name: p.usuario?.nome || "Sem Nome"
        }));
    } catch (error) {
        console.warn("Não foi possível carregar pacientes para o contexto da IA:", error);
        pacientes = [];
    }

    const dataAtual = new Date().toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" });

    const interpretacao = await interpretarComQwen(mensagem, pacientes, dataAtual, perfilUsuario);

    let parsed;

    try {
        // Garantir que é string antes de limpar
        const rawString = typeof interpretacao === "string" ? interpretacao : JSON.stringify(interpretacao);

        const clean = rawString // remove as marcações de código na resposta da IA
            .replace(/```json/g, "")
            .replace(/```/g, "")
            .trim();

        parsed = JSON.parse(clean);
    } catch (error) {
        console.error("Erro ao processar JSON da IA:", error);
        const resposta = await responderComLlama(mensagem, perfilUsuario);

        return {
            tipo: "resposta",
            conteudo: resposta,
        };
    }

    // Se não houver array de ações, tenta converter formato antigo para o novo
    const actions = parsed.actions || (parsed.action ? [parsed] : []);

    if (actions.length === 0 || (actions.length === 1 && actions[0].action === "responder")) {
        const resposta = await responderComLlama(mensagem, perfilUsuario);
        return { tipo: "resposta", conteudo: resposta };
    }

    const resultados = [];
    let ultimoPacienteCriadoId = null;

    for (const item of actions) {
        // Se for criar sessão e o pacienteId for 0 (indicando que acabou de ser criado no mesmo comando)
        if (item.action === "criar_sessao" && item.data.pacienteId === 0 && ultimoPacienteCriadoId) {
            item.data.pacienteId = ultimoPacienteCriadoId;
        }

        const resultado = await executarAcao(item, userId);
        
        if (resultado.tipo !== "erro") {
            resultados.push(resultado.message);
            // Salva o ID se um paciente foi criado para usar na próxima ação do loop
            if (item.action === "criar_paciente" && resultado.data?.id) {
                ultimoPacienteCriadoId = resultado.data.id;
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
