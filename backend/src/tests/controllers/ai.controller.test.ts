import request from "supertest";

// MOCK AUTENTICAÇÃO (antes de importar app)
jest.mock("../../auth/auth.middleware", () => ({
    autenticarToken: (req: any, res: any, next: any) => {
        req.user = { id: 1 };
        next();
    },
    requireMaster: (req: any, res: any, next: any) => {
        next();
    }
}));

jest.mock("../../lib/prisma", () => ({
    __esModule: true,
    default: {
        paciente: {
            findMany: jest.fn().mockResolvedValue([])
        }
    }
}));

// MOCK OLLAMA
jest.mock("../../ai/ollama.client", () => ({
    ...jest.requireActual("../../ai/ollama.client"),
    chamarOllamaComIA: jest.fn().mockResolvedValue(
        JSON.stringify({ actions: [{ action: "responder", data: {} }] })
    )
}));

import app from "../../app";
import * as ollamaClient from "../../ai/ollama.client";

describe("Testando endpoints IA", () => {

    afterEach(() => {
        jest.clearAllMocks();
    });

    it("Resumo deve chamar a IA", async () => {
        const response = await request(app)
            .post("/ai/resumo")
            .send({ texto: "Teste de sessão" });

        expect(response.status).toBe(200);
        expect(ollamaClient.chamarOllamaComIA).toHaveBeenCalled();
    });

    it("Relatório deve chamar a IA", async () => {
        const response = await request(app)
            .post("/ai/relatorio")
            .send({ texto: "Texto da sessão" });

        expect(response.status).toBe(200);
        expect(ollamaClient.chamarOllamaComIA).toHaveBeenCalled();
    });

    it("Sentimento deve chamar a IA", async () => {
        const response = await request(app)
            .post("/ai/sentimento")
            .send({ texto: "Paciente ansioso" });

        expect(response.status).toBe(200);
        expect(ollamaClient.chamarOllamaComIA).toHaveBeenCalled();
    });

    it("Plano terapêutico deve chamar a IA", async () => {
        const response = await request(app)
            .post("/ai/plano")
            .send({ texto: "Contexto do paciente" });

        expect(response.status).toBe(200);
        expect(ollamaClient.chamarOllamaComIA).toHaveBeenCalled();
    });

    it("Perguntas deve chamar a IA", async () => {
        const response = await request(app)
            .post("/ai/perguntas")
            .send({ texto: "Contexto da sessão" });

        expect(response.status).toBe(200);
        expect(ollamaClient.chamarOllamaComIA).toHaveBeenCalled();
    });

    it("Chat deve chamar a IA", async () => {

    (ollamaClient.chamarOllamaComIA as jest.Mock)
        .mockResolvedValueOnce({
            action: "responder",
            data: {}
        })
        .mockResolvedValueOnce("Olá! Como posso ajudar?");

    const response = await request(app)
        .post("/ai/chat")
        .send({ message: "Olá IA!" });

    expect(response.status).toBe(200);
    expect(ollamaClient.chamarOllamaComIA).toHaveBeenNthCalledWith(
        1,
        "qwen3:4b",
        expect.any(String),
        "command"
    );
    expect(ollamaClient.chamarOllamaComIA).toHaveBeenNthCalledWith(
        2,
        "qwen3:4b",
        expect.any(String),
        "assistant"
    );
});

});