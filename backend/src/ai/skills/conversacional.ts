import { IAContexto } from "../orquestrador/ai.orquestrador";

// Detetores de intenções conversacionais
export function detectarIntencaoConversacional(mensagem: string): { intencao: boolean; tipo?: string; resposta?: string } {
    const mensagemLower = mensagem.toLowerCase().trim();

    // Cumprimentos
    if (["oi", "olá", "eae", "hello", "hi"].some(p => mensagemLower.startsWith(p) || mensagemLower.includes(p))) {
        return {
            intencao: true,
            tipo: "cumprimento",
            resposta: "Olá! Sou seu assistente clínico. Como posso ajudar hoje?"
        };
    }

    // Pergunta sobre data/hora
    if (["que horas são", "qual é a hora", "horas", "data", "que dia é hoje"].some(p => mensagemLower.includes(p))) {
        const data = new Date();
        const dataFormatada = data.toLocaleString('pt-BR');
        return {
            intencao: true,
            tipo: "data_hora",
            resposta: `Data e hora atual: ${dataFormatada}`
        };
    }

    // Pergunta sobre o sistema
    if (["como funciona", "como usar", "como funciona o sistema", "preciso de ajuda", "dúvida"].some(p => mensagemLower.includes(p))) {
        return {
            intencao: true,
            tipo: "ajuda",
            resposta: "Posso ajudar com:\n• Agendar sessões para pacientes\n• Criar novos pacientes\n• Consultar sua agenda\n• Encontrar pacientes específicos\n\nComo posso ajudar você hoje?"
        };
    }

    // Agradecimento
    if (["obrigado", "valeu", "obrigada", "thanks"].some(p => mensagemLower.includes(p))) {
        return {
            intencao: true,
            tipo: "agradecimento",
            resposta: "De nada! Estou à disposição quando precisar."
        };
    }

    return { intencao: false };
}

// Gerar resposta conversacional
export function gerarRespostaConversacional(
    tipo: string,
    contexto?: IAContexto
): string {
    switch (tipo) {
        case "cumprimento":
            const nome = contexto?.usuario?.nome || "profissional";
            return `Olá, ${nome}! Como posso ajudar você hoje?`;

        case "data_hora":
            const data = new Date();
            const dataFormatada = data.toLocaleString('pt-BR', {
                timeZone: "America/Sao_Paulo"
            });
            return `Data e hora atual: ${dataFormatada}`;

        case "agitação":
            return "Estou aqui para ajudar. Como posso auxiliar no seu trabalho hoje?";

        case "ajuda":
            return `Posso ajudar com:\n• Agendar sessões\n• Criar pacientes\n• Consultar agenda\n• Encontrar pacientes específicos\n\nQual é a sua necessidade?`;

        default:
            return "Como posso ajudar você?";
    }
}