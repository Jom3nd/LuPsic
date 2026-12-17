# Planilhas (Google Sheets, CSV e XLSX)

O menu **Planilhas** fica disponível na barra superior para `PROFISSIONAL` e `FUNCIONARIO`, à esquerda do perfil. Ele abre a tela `/planilhas` com atalhos para importar planilha, exportar dados e criar uma planilha no Google Sheets.

Esta funcionalidade é independente da sincronização contínua descrita em [`docs/integracoes/google-sheets.md`](integracoes/google-sheets.md): reutiliza a conexão OAuth individual e o escopo `https://www.googleapis.com/auth/drive.file`, mas não altera configurações, histórico nem o webhook legado.

## Fluxos da tela

- **Criar planilha:** cria uma planilha no Google Sheets com as abas `Pacientes` e `Agendamentos` e os cabeçalhos canônicos, já exibidas vazias na tabela. `?acao=criar` dispara a criação automática (título padrão `LuPsic - Planilhas`).
- **Importar do Google:** abre o Google Picker, lê as abas da planilha escolhida e exibe a prévia tabular.
- **Importar arquivo:** envia um CSV, XLSX ou XLSM de até 8 MB; a leitura é feita pelo script Python local.
- **Exportar dados:** escolhe uma planilha existente pelo Picker ou cria uma nova. Grava pacientes e agendamentos do usuário autenticado nas abas `Pacientes` e `Agendamentos`, limpando apenas essas duas abas (outras abas são preservadas).
- **Visualização:** abas da planilha, busca por qualquer coluna, filtro de status para agendamentos e filtro com/sem e-mail para pacientes, avisos de colunas não reconhecidas e de prévia truncada.
- **Importar para o LuPsic:** exige a senha atual do profissional/funcionário, confirma até 1.000 linhas e mostra o resumo por dataset com erros por linha. ID existente só atualiza paciente quando o e-mail também corresponde; sem ID, o e-mail é usado para localizar o paciente.

Sem conta Google conectada, a tela alerta e oferece link para `/integracoes`; a importação de arquivo continua disponível. Tokens e segredos nunca são expostos ao frontend.

## Endpoints

Todos exigem autenticação e papéis `PROFISSIONAL` ou `FUNCIONARIO`, com rate limit dedicado:

| Método | Rota | Corpo | Descrição |
| --- | --- | --- | --- |
| `POST` | `/planilhas/google` | `{ titulo? }` | Cria planilha com abas e cabeçalhos canônicos |
| `POST` | `/planilhas/exportar/google` | `{ spreadsheetId?, titulo? }` | Exporta para planilha existente ou cria uma nova |
| `POST` | `/planilhas/importar/google` | `{ spreadsheetId }` | Lê abas da planilha e retorna prévia mapeada |
| `POST` | `/planilhas/importar/arquivo?filename=...` | binário (até 8 MB) | Lê CSV/XLSX/XLSM e retorna prévia mapeada |
| `POST` | `/planilhas/importar/confirmar` | `{ senha, pacientes?, agendamentos? }` | Reautentica e confirma a importação no banco |

Erros do Google seguem `GoogleSheetsError`; token inválido retorna `409 REAUTH_REQUIRED` e atualiza a conexão para `ERROR`. Respostas de erro não incluem tokens nem dados de terceiros.

## Datasets e mapeamento

Cabeçalhos canônicos:

- `pacientes`: `id`, `nome`, `email`, `idade` (`criadoEm` também é aceito no mapeamento).
- `agendamentos`: `id`, `pacienteId`, `paciente`, `pacienteEmail`, `profissionalEmail`, `sala`, `salaNumero`, `dataHoraInicio`, `dataHoraFim`, `status`, `observacao`.

O leitor Python (`backend/scripts/planilhas/read_spreadsheet.py`) tolera encoding/separador de CSV, aliases em português/inglês e acentos. Antes de carregar os dados, limita cada arquivo a 5.000 linhas e 60 colunas; XLSX/XLSM também fica limitado a 12 abas, 300 mil células totais, 64 MB descompactados e razão de compressão máxima 200. Ele classifica cada aba como `pacientes`, `agendamentos` ou `desconhecido` e devolve cabeçalhos, mapeamento, colunas não reconhecidas e linhas.

Opcionalmente, o backend consulta o Ollama (`OLLAMA_URL`, padrão `http://localhost:11434`; modelo `OLLAMA_MODEL`, padrão `qwen3:4b`; timeout de 5 s) para campos ambíguos. A IA pode ser desativada com `PLANILHAS_AI_ENABLED=false`. Falha, timeout ou resposta inválida nunca bloqueiam a importação: o resultado heurístico é mantido.

Prévias são limitadas a 2.000 linhas por aba. A confirmação aceita no máximo 1.000 linhas por dataset (`IMPORT_LIMIT_EXCEEDED` acima disso).

## Regras de importação

- **Pacientes:** vinculados ao profissional autenticado (`profissionalId`). ID de paciente de outro profissional gera erro sem sobrescrever; ID próprio ou e-mail já pertencente ao profissional atualiza o registro; novo paciente é criado com `pacienteService.criarPaciente` (novo ID é gerado). E-mail já usado por outro usuário gera erro sem vazar dados.
- **Agendamentos:** vinculados ao `usuarioId` autenticado. O paciente precisa pertencer ao profissional; sala é resolvida por número ou nome; `profissionalEmail`, se informado, precisa ser o do usuário autenticado; datas e `status` (`PENDENTE`, `CONFIRMADO`, `CANCELADO`) são validados. ID de agendamento de outro usuário gera erro; atualização ocorre por ID próprio ou pela chave natural `(pacienteId, dataHoraInicio)`; novos agendamentos recebem ID automático.
- Reimportar a mesma planilha é idempotente: não duplica pacientes nem agendamentos.
- **Exportação:** apenas os dados do próprio usuário são gravados. Valores que começam com `=`, `+`, `-`, `@`, tab ou CR recebem prefixo `'` para evitar injeção de fórmulas. A planilha existente tem apenas as abas `Pacientes` e `Agendamentos` limpas antes da gravação.

## Dependências e deploy

O backend precisa de Python 3 com `pandas` e `openpyxl` (local já disponível; em produção o `backend/Dockerfile` instala `python3`, `py3-pandas` e `py3-openpyxl` e copia `scripts/`). O wrapper Node aceita `PYTHON_BIN` para apontar um interpretador específico e tenta `python`/`python3` conforme a plataforma.

Não há novas dependências npm nem migrações Prisma para esta funcionalidade: ela reutiliza as tabelas OAuth do Google Sheets já existentes (`GoogleSheetsConnection`).

## Testes

- Backend: `npx tsc --noEmit` e `npm test` em `backend/` (inclui `src/tests/planilhas.reader.test.ts`, `src/tests/planilhas.google-api.test.ts` e `src/tests/controllers/planilhas.integration.test.ts`).
- Frontend: `npx tsc --noEmit`, `npm test` e `npm run build` em `frontend/mindful-assistant/`.
