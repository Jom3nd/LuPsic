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
    usuario: {
      findUnique: jest.fn()
    }
  }
}));

describe("processarIA", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (prisma.paciente.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.usuario.findUnique as jest.Mock).mockResolvedValue({ role: "FUNCIONARIO", especialidade: "administração" });
    (chamarOllamaComIA as jest.Mock).mockResolvedValue(JSON.stringify({ actions: [{ action: "responder", data: {} }] }));
  });

  it("usa um prompt administrativo para usuários com cargo FUNCIONARIO", async () => {
    await processarIA("gere um relatório administrativo", 42, {
      role: "FUNCIONARIO",
      especialidade: "administração"
    } as any);

    const promptUsado = (chamarOllamaComIA as jest.Mock).mock.calls[0][1];

    expect(promptUsado).toContain("assistente administrativa");
    expect(promptUsado).toContain("gestão da clínica");
  });
});
