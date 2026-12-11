// Validação de data natural
export function validarDataNatural(texto: string): Date {
    const data = new Date();
    let textoLower = texto.toLowerCase().trim();

    // Limpar caracteres extras
    textoLower = textoLower.replace(/[^\w\sàáâãéèêëïìîöòóôõùúüçñ]/g, ' ');

    // Lógica para dias relativos
    if (textoLower.includes("amanhã") || textoLower.includes("amanha")) {
        data.setDate(data.getDate() + 1);
    } else if (textoLower.includes("depois de amanhã")) {
        data.setDate(data.getDate() + 2);
    } else if (textoLower.includes("hoje")) {
        // Manter data atual
    }

    // Verificar se é uma data específica
    // Formato: "terça", "quarta-feira", "segunda-feira daqui"
    const diasDaSemana: Record<string, number> = {
        'segunda': 1, 'terça': 2, 'terça-feira': 2,
        'quarta': 3, 'quarta-feira': 3,
        'quinta': 4, 'quinta-feira': 4,
        'sexta': 5, 'sexta-feira': 5,
        'sábado': 6, 'sabado': 6,
        'domingo': 0
    };

    let diaEncontrado = false;
    for (const [dia, numero] of Object.entries(diasDaSemana)) {
        if (textoLower.includes(dia)) {
            const diaAtual = data.getDay();
            const diff = numero - diaAtual;
            if (diff <= 0) {
                data.setDate(data.getDate() + 7 - Math.abs(diff));
            } else {
                data.setDate(data.getDate() + diff);
            }
            diaEncontrado = true;
            break;
        }
    }

    // Lógica para horas
    const horaMatch = textoLower.match(/(\d{1,2})(?::(\d{2}))?(h)?/);
    if (horaMatch) {
        const hora = parseInt(horaMatch[1], 10);
        const minuto = horaMatch[2] ? parseInt(horaMatch[2], 10) : 0;

        // Validar horário
        if (hora >= 1 && hora <= 23) {
            data.setHours(hora, minuto, 0, 0);
        } else {
            throw new Error("Horário inválido");
        }
    } else {
        // Horário padrão: 9h da manhã
        data.setHours(9, 0, 0, 0);
    }

    // Ajustar se a data/hora já passou e não foi especificada
    const agora = new Date();
    if (data < agora) {
        if (!diaEncontrado) {
            data.setDate(data.getDate() + 1);
        }
    }

    return data;
}

// Formatação de data para exibição
export function formatarData(data: Date): string {
    return data.toLocaleString('pt-BR', {
        timeZone: "America/Sao_Paulo"
    });
}

// Verificar se data é futura
export function ehFuturo(data: Date): boolean {
    return data > new Date();
}

// Calcular diferença em minutos
export function diferencaEmMinutos(data1: Date, data2: Date): number {
    return Math.abs(Math.floor((data2.getTime() - data1.getTime()) / (1000 * 60)));
}