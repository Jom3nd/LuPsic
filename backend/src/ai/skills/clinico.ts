import { IAContexto } from "../orquestrador/ai.orquestrador";

// Estruturar informações
export function estruturarInformacoes(tipo: string, dados: any): string {
    switch (tipo) {
        case "registro":
            return `
REGISTRO CLÍNICO

Paciente: ${dados.paciente || "Não informado"}
Data: ${dados.data || "Não informado"}
Assunto: ${dados.assunto || "Não informado"}
Observações: ${dados.observacoes || "Nenhuma observação"}

${dados.anexos?.length ? `Arquivos: ${dados.anexos.join(', ')}` : ''}
            `.trim();

        case "pauta":
            return `
PAUTA DE SESSÃO

Paciente: ${dados.paciente || "Não informado"}

Tópicos a abordar:
${dados.tópicos?.map((t: string, i: number) => `${i + 1}. ${t}`).join('\n') || 'Não definido'}

Objetivos:
${dados.objetivos?.map((o: string, i: number) => `${i + 1}. ${o}`).join('\n') || 'Não definido'}

Pendências:
${dados.pendencias?.map((p: string, i: number) => `${i + 1}. ${p}`).join('\n') || 'Nenhuma'}
            `.trim();

        case "resumo":
            return `
RESUMO DE CONVERSÃO

Paciente: ${dados.paciente || "Não informado"}
Data: ${dados.data || "Não informado"}
Duração: ${dados.duracao || "Não informado"}

Principais pontos:
${dados.pontos?.map((p: string, i: number) => `- ${p}`).join('\n') || 'Não documentado'}

Próximos passos:
${dados.passos?.map((p: string, i: number) => `- ${p}`).join('\n') || 'Não definidos'}
            `.trim();

        default:
            return "Formato não reconhecido";
    }
}

// Sugerir perguntas abertas
export function sugerirPerguntas(
    contexto: string,
    area?: string
): string[] {
    const perguntasGerais = [
        "Como você se sente atualmente?",
        "O que mais frequentemente o(a) incomoda?",
        "Quais são seus maiores desafios?",
        "O que traz mais alegria na sua vida?",
        "Como você lidou com situações semelhantes no passado?"
    ];

    const perguntasPorArea: Record<string, string[]> = {
        ansiedade: [
            "Como você descreveria a sensação de ansiedade?",
            "Quando ela aparece com mais frequência?",
            "O que ajudou a reduzir a ansiedade no passado?"
        ],
        depressao: [
            "Como tem sido seu prazer em atividades que você gostava?",
            "Há quanto tempo sente-se com baixa energia?",
            "Quais pensamentos compartilham com mais frequência?"
        ],
        trauma: [
            "Como você se sente quando lembra do evento?",
            "Que tipos de pensamentos surgem?",
            "O que te ajuda a se sentir seguro(a) no momento?"
        ],
        autoestima: [
            "O que você valoriza em si mesmo?",
            "Como os outros descrevem seus pontos fortes?",
            "Que coisa você faria diferente na situação passada?"
        ]
    };

    if (area && perguntasPorArea[area.toLowerCase()]) {
        return [...perguntasGerais, ...perguntasPorArea[area.toLowerCase()]];
    }

    return perguntasGerais;
}

// Gerar sugestões de atividades
export function sugerirAtividades(): string[] {
    return [
        "Diário de sentimentos",
        "Exercícios de respiração",
        "Gratidão diária (3 coisas boas do dia)",
        "Mindfulness de 5 minutos",
        "Escrita livre para expressar sentimentos"
    ];
}

// Verificar objetivos terapêuticos
export function verificarObjetivos(agenda: any[]): { objetivosDefinidos: boolean; sugementos?: string[] } {
    const sessoesRecentes = agenda.slice(0, 5);
    const temObjetivos = sessoesRecentes.some(s => s?.observacoes?.toLowerCase().includes('objetivo'));

    return {
        objetivosDefinidos: temObjetivos,
        sugementos: temObjetivos ? [] : ["Defina objetivos específicos para as próximas sessões"]
    };
}