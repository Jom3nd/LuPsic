import request from "supertest";

// Mock Ollama client
jest.mock("../../ai/ollama.client", () => ({
    ...jest.requireActual("../../ai/ollama.client"),
    QWEN_MODEL: "qwen3:4b",
    chamarOllamaComIA: jest.fn()
}));

jest.mock("../../lib/prisma", () => ({
    __esModule: true,
    default: {
        paciente: {
            findMany: jest.fn().mockResolvedValue([])
        },
        sessao: {
            create: jest.fn().mockResolvedValue({ id: 1 })
        }
    }
}));

// Mock auth middleware
jest.mock("../../auth/auth.middleware", () => ({
    autenticarToken: (req: any, res: any, next: any) => {
        req.user = { id: 1, role: "PROFISSIONAL" };
        next();
    },
    requireMaster: (req: any, res: any, next: any) => {
        next();
    }
}));

import app from "../../app";
import { chamarOllamaComIA } from "../../ai/ollama.client";

describe("Testando endpoints IA", () => {

    afterEach(() => {
        jest.clearAllMocks();
    });

    it("Resumo deve chamar a IA", async () => {
        (chamarOllamaComIA as jest.Mock).mockResolvedValue("Resumo gerado");

        const response = await request(app)
            .post("/ai/resumo")
            .send({ texto: "Teste de sessão" });

        expect(response.status).toBe(200);
        expect(chamarOllamaComIA).toHaveBeenCalled();
    });

    it("Relatório deve chamar a IA", async () => {
        (chamarOllamaComIA as jest.Mock).mockResolvedValue("Relatório gerado");

        const response = await request(app)
            .post("/ai/relatorio")
            .send({ texto: "Texto da sessão" });

        expect(response.status).toBe(200);
        expect(chamarOllamaComIA).toHaveBeenCalled();
    });

    it("Sentimento deve chamar a IA", async () => {
        (chamarOllamaComIA as jest.Mock).mockResolvedValue("Sentimento neutro");

        const response = await request(app)
            .post("/ai/sentimento")
            .send({ texto: "Paciente ansioso" });

        expect(response.status).toBe(200);
        expect(chamarOllamaComIA).toHaveBeenCalled();
    });

    it("Plano terapêutico deve chamar a IA", async () => {
        (chamarOllamaComIA as jest.Mock).mockResolvedValue("Plano criado");

        const response = await request(app)
            .post("/ai/plano")
            .send({ texto: "Contexto do paciente" });

        expect(response.status).toBe(200);
        expect(chamarOllamaComIA).toHaveBeenCalled();
    });

    it("Perguntas deve chamar a IA", async () => {
        (chamarOllamaComIA as jest.Mock).mockResolvedValue("Perguntas listadas");

        const response = await request(app)
            .post("/ai/perguntas")
            .send({ texto: "Contexto da sessão" });

        expect(response.status).toBe(200);
        expect(chamarOllamaComIA).toHaveBeenCalled();
    });

    it("Chat deve chamar a IA com qwen3:4b em modo command para interpretar", async () => {
        // Primeiro mock: interpretar comando -> criar_paciente
        (chamarOllamaComIA as jest.Mock).mockResolvedValueOnce(JSON.stringify({
            actions: [{ action: "criar_paciente", data: { nome: "Teste", idade: 30 } }]
        }));

        const response = await request(app)
            .post("/ai/chat")
            .send({ message: "Criar paciente João com 30 anos" });

        expect(response.status).toBe(200);
        // Verifica que o modelo qwen3:4b foi usado
        expect(chamarOllamaComIA).toHaveBeenCalledWith(
            "qwen3:4b",
            expect.any(String),
            "command"
        );
    });

    it("Chat funciona com mensagem que não exige ação", async () => {
        // Mock que retorna ação "responder"
        (chamarOllamaComIA as jest.Mock).mockResolvedValueOnce(
            JSON.stringify({ actions: [{ action: "responder", data: {} }] })
        ).mockResolvedValueOnce("Olá! Como posso ajudar?");

        const response = await request(app)
            .post("/ai/chat")
            .send({ message: "Qual o nome?" });

        expect(response.status).toBe(200);
    });

    it("Chat retorna tipo resposta quando fallback ocorre", async () => {
        // Mock que simula IA falhando em gerar JSON, acionando o fallback
        (chamarOllamaComIA as jest.Mock).mockResolvedValue("Resposta da IA");

        const response = await request(app)
            .post("/ai/chat")
            .send({ message: "teste" });

        expect(response.status).toBe(200);
        // O chat retorna diretamente o que processarIA devolve
        expect(response.body).toHaveProperty("tipo", "resposta");
    });
});