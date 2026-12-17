# AGENTS.md — LuPsic

Regras obrigatórias para qualquer agente trabalhando neste repositório.
Baseadas na skill global `token-efficiency`: **economizar tokens sem perder qualidade.**

## Eficiência de tokens

- Seja direto. Sem explicações óbvias, sem repetir o que já foi dito.
- Analise o código existente antes de propor ou aplicar mudanças.
- Faça alterações pontuais com `edit`; não reescreva arquivos inteiros.
- Reutilize componentes, hooks, utilitários e padrões já existentes.
- Não crie abstrações, arquivos, dependências ou documentação sem necessidade.
- Sem comentários óbvios no código.
- Não execute comandos, buscas ou análises redundantes.
- Mostre apenas trechos relevantes de código nas respostas.
- Resuma o resultado ao final; não narre passos triviais.

## Desenvolvimento

- Preserve funcionalidades, validações, tratamento de erros e compatibilidade.
- Evite duplicação; priorize legibilidade, segurança e desempenho.
- Rode os testes relevantes após alterações e corrija falhas antes de concluir.
- Só considere a tarefa concluída com evidência (teste/build executado).

## Estrutura

- `backend/` — Express + TypeScript + Prisma (`npm test` dentro de `backend/`).
- `frontend/mindful-assistant/` — React + Vite + Tailwind (`npm run build`).
- `docker-compose.yml` + `docker-nginx/` — infra.

## Comandos

- Testes backend: `npm test` em `backend/` (Jest)
- Testes frontend: `npm test` em `frontend/mindful-assistant/` (Vitest)
- Build frontend: `npm run build` (raiz) ou `npm --prefix frontend/mindful-assistant run build`
