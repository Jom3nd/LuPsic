import { processarIA } from "../ai/ai.service";
import { chamarOllamaComIA } from "../ai/ollama.client";
import prisma from "../lib/prisma";

jest.mock("../ai/ollama.client", () => ({
  chamarOllamaComIA: jest.fn()
}));

jest.mock("../lib/prisma", () => ({
  __esModule: true,
  default: {
    paciente: {
      findMany: jest.fn()
    },
    sessao: {
      create: jest.fn()
    }
  }
}));

describe("processarIA", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (prisma.paciente.findMany as jest.Mock).mockResolvedValue([]);
    (chamarOllamaComIA as jest.Mock).mockResolvedValue(JSON.stringify({ actions: [{ action: "responder", data: {} }] }));
  });

  it("usa o prompt de assistente clinico padrao para especialidades definidas", async () => {
    await processarIA("Como posso ajudar?", 42, {
      especialidade: "Psicologia Clinica"
    });

    const promptUsado = (chamarOllamaComIA as jest.Mock).mock.calls[0][1];

    expect(promptUsado).toContain("assistente");
    expect(promptUsado).toContain("psicologia");
    expect(promptUsado).toContain("REGRAS:");
  });

  it("busca pacientes do profissional para dar contexto a IA", async () => {
    const pacientesMock = [
      { id: 1, usuario: { nome: "Ana" } },
      { id: 2, usuario: { nome: "Pedro" } }
    ];
    (prisma.paciente.findMany as jest.Mock).mockResolvedValue(pacientesMock);

    (chamarOllamaComIA as jest.Mock).mockResolvedValue(JSON.stringify({ actions: [{ action: "responder", data: {} }] }));

    await processarIA("Verifique os pacientes", 42);

    const promptUsado = (chamarOllamaComIA as jest.Mock).mock.calls[0][1];

    expect(promptUsado).toContain("Ana");
    expect(promptUsado).toContain("Pedro");
    expect(promptUsado).toContain("Lista de pacientes cadastrados:");
  });

  it("retorna tipo resposta quando IA falha em gerar JSON", async () => {
    (chamarOllamaComIA as jest.Mock).mockResolvedValue("Olá! Como posso ajudar?");

    const resultado = await processarIA("teste", 42);

    // Quando o parsing falha, ele tenta responder como assistente
    expect(resultado).toHaveProperty("tipo", "resposta");
  });

  it("retorna erro claro quando o Ollama não consegue responder", async () => {
    (chamarOllamaComIA as jest.Mock).mockResolvedValue(JSON.stringify({
      action: "erro",
      message: "Não foi possível acessar o Ollama"
    }));

    const resultado = await processarIA("teste", 42);

    expect(resultado).toEqual({
      tipo: "erro",
      conteudo: "Não foi possível acessar o Ollama"
    });
  });
});
