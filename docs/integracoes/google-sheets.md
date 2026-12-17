# Integração do LuPsic com Google Sheets

Há duas formas de integração, independentes entre si:

- **Individual via OAuth 2.0 (recomendada):** cada profissional ou funcionário conecta a própria conta Google em `/integracoes`, escolhe a planilha pelo Google Picker e configura abas/campos para sincronização manual. A integração legada por webhook continua disponível sem alterações.
- **Legada por webhook/Apps Script:** exportação manual com uma única planilha configurada no servidor e segredo HMAC compartilhado.

Para importar, exportar e criar planilhas sob demanda pela tela `/planilhas` (menu **Planilhas**), inclusive com arquivos CSV/XLSX, consulte [`docs/planilhas.md`](../planilhas.md). Essa funcionalidade reutiliza a conexão OAuth individual descrita abaixo sem alterar a sincronização contínua nem o webhook legado.

## Integração individual via OAuth 2.0

### Comportamento

- Apenas papéis `PROFISSIONAL` e `FUNCIONARIO` podem conectar e sincronizar. O isolamento é feito pelo `id` do usuário autenticado no JWT: cada usuário tem conexão, planilha, configuração e histórico próprios.
- Escopos solicitados: `openid`, `email` e `https://www.googleapis.com/auth/drive.file`. O acesso é offline (`access_type=offline`) e o `state` OAuth é aleatório, com hash SHA-256 no banco, uso único e validade de 10 minutos.
- O `refresh_token` é criptografado em repouso com AES-256-GCM (`GOOGLE_TOKEN_ENCRYPTION_KEY`). Ele nunca é enviado ao frontend nem gravado em logs. O navegador recebe apenas um access token curto em memória para abrir o Google Picker.
- Cada dataset usa uma aba diferente:
  - `pacientes`: `id`, `nome`, `email`, `idade`, `criadoEm`
  - `agenda`: `id`, `pacienteId`, `paciente`, `dataHoraInicio`, `status`
- O campo `id` é obrigatório e usado como chave de upsert. A sincronização:
  - atualiza somente as colunas configuradas, preservando outras colunas e linhas já existentes na aba;
  - adiciona cabeçalhos ausentes e linhas novas com `append`;
  - sanitiza fórmulas (valores iniciados por `=`, `+`, `-`, `@`, tab ou CR recebem prefixo `'`);
  - usa lock atômico no banco para evitar execuções simultâneas (`SYNC_IN_PROGRESS`);
  - faz até 3 tentativas em erros transitórios (429/5xx) com backoff;
  - registra histórico em `GoogleSheetsSyncLog` sem tokens nem conteúdo de células.
- Desconectar revoga o token no Google (best-effort) e limpa credenciais/configuração no banco, mas preserva os dados já gravados na planilha e o histórico.

### 1. Criar credenciais no Google Cloud

1. Ative a **Google Sheets API** e a **Google Picker API** no projeto Google Cloud.
2. Configure a tela de consentimento OAuth (externo ou interno, conforme a política da clínica) e adicione os escopos `openid`, `email` e `https://www.googleapis.com/auth/drive.file`.
3. Crie um **OAuth Client ID** do tipo *Aplicativo da Web* e cadastre os redirect URIs:
   - Desenvolvimento: `http://localhost:3000/integracoes/google-sheets/oauth/callback`
   - Produção: `https://SEU_DOMINIO/api/integracoes/google-sheets/oauth/callback`
4. Crie uma **API Key** restrita à Google Picker API (e, se possível, aos domínios do app) e anote o **App ID** (número do projeto).
5. Gere uma chave de criptografia de 32 bytes, por exemplo:
   ```bash
   openssl rand -base64 32
   ```
   Também é aceita uma chave hexadecimal de 64 caracteres.

### 2. Configurar o backend

Adicione ao `backend/.env` (nunca ao frontend):

```dotenv
GOOGLE_CLIENT_ID="seu-client-id.apps.googleusercontent.com"
GOOGLE_CLIENT_SECRET="seu-client-secret"
GOOGLE_REDIRECT_URI="http://localhost:3000/integracoes/google-sheets/oauth/callback"
GOOGLE_PICKER_API_KEY="sua-api-key-restrita"
GOOGLE_PICKER_APP_ID="123456789012"
GOOGLE_TOKEN_ENCRYPTION_KEY="chave-de-32-bytes-em-base64-ou-64-hex"
FRONTEND_URL="http://localhost:5173"
```

Observações:

- Alternativamente a `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET`/`GOOGLE_REDIRECT_URI`, é aceito `GOOGLE_CREDENTIALS` com o JSON do client OAuth baixado do Google Cloud (`{"web": {...}}`, contendo `client_id`, `client_secret` e `redirect_uris`). Variáveis explícitas têm prioridade.
- Para o Picker, `GOOGLE_PICKER_API_KEY` pode vir de `PICKER_API` e `GOOGLE_PICKER_APP_ID` pode vir de `PROJECT_NUMBER` (o número do projeto, usado como App ID do Picker). `SHEETS_API` e `DRIVE_API` não são usadas pelo backend, que chama a Sheets API com o Bearer token OAuth do usuário.
- `GOOGLE_REDIRECT_URI` precisa ser exatamente igual ao cadastrado no Google Cloud. No Google Cloud, a origem JavaScript autorizada precisa incluir a origem do frontend (ex.: `http://localhost:5173`), pois o Picker roda no navegador.
- `FRONTEND_URL` é usada no retorno do callback OAuth (`${FRONTEND_URL}/integracoes?googleSheets=...`) e deve apontar para a origem do frontend.
- Reinicie o backend após alterar as variáveis. Sem as credenciais, a UI informa que o Picker não está configurado e o OAuth retorna `CONFIG_ERROR`.
- A migração Prisma `20261217000000_add_google_sheets_oauth` cria as tabelas `GoogleSheetsConnection`, `GoogleSheetsOAuthState` e `GoogleSheetsSyncLog` (`npx prisma migrate deploy`).

### 3. Endpoints (autenticados, papéis `PROFISSIONAL`/`FUNCIONARIO`)

| Método | Rota | Descrição |
| --- | --- | --- |
| `GET` | `/integracoes/google-sheets` | Status sanitizado, configuração e parâmetros públicos do Picker |
| `GET` | `/integracoes/google-sheets/oauth/iniciar` | Gera `state` e redireciona ao consentimento Google |
| `GET` | `/integracoes/google-sheets/oauth/callback` | Troca o código, valida o id token, guarda o refresh token criptografado e redireciona ao frontend. O usuário é identificado pelo `state` de uso único vinculado ao iniciador (não depende de header Authorization no redirect do Google) |
| `POST` | `/integracoes/google-sheets/picker-token` | Emite access token curto para o Picker |
| `POST` | `/integracoes/google-sheets/planilha` | Valida e salva a planilha escolhida (`{ spreadsheetId }`) |
| `GET` | `/integracoes/google-sheets/planilha/abas` | Lista abas da planilha selecionada |
| `PUT` | `/integracoes/google-sheets/configuracao` | Salva `{ enabled, config }` validando abas distintas e campos permitidos |
| `POST` | `/integracoes/google-sheets/testar` | Testa token e acesso à planilha |
| `POST` | `/integracoes/google-sheets/sincronizar` | Executa a sincronização manual (limitada por rate limit) |
| `GET` | `/integracoes/google-sheets/historico` | Histórico das últimas sincronizações do usuário (`?limit=20`, máximo 50) |
| `DELETE` | `/integracoes/google-sheets/conexao` | Revoga o token, desconecta e limpa a configuração |

Erros de autorização Google retornam `409 REAUTH_REQUIRED` para sinalizar reconexão sem acionar o logout automático do frontend em HTTP 401. Erros de permissão (`403 GOOGLE_PERMISSION_DENIED`), planilha ausente (`404 SPREADSHEET_NOT_FOUND`), aba inválida (`INVALID_TAB`/`TAB_INCOMPATIBLE`/`TAB_NOT_FOUND`), limite do Google (`429 GOOGLE_RATE_LIMITED`) e indisponibilidade (`502/503 GOOGLE_UNAVAILABLE`) são mapeados explicitamente.

### 4. Interface

A página `/integracoes` (menu **Integrações**) permite conectar/desconectar, selecionar ou trocar a planilha pelo Picker, escolher abas por dataset, marcar campos, ativar/desativar a sincronização, testar a conexão, sincronizar manualmente e consultar o histórico. O botão de conexão solicita a URL OAuth via `GET /oauth/iniciar?format=json` (usando a sessão/refresh normal do LuPsic) e em seguida navega ao consentimento Google.

## Integração legada (webhook/Apps Script)

A exportação é manual e sai do backend. Cada chamada envia pacientes e agenda juntos. O navegador nunca recebe a URL privada nem o segredo HMAC.

### O que é exportado (legado)

- `pacientes`: ID, nome, email, idade e data de cadastro.
- `agenda`: ID da sessão, ID e nome do paciente, data/hora e status.
- Observações clínicas, respostas da IA, senhas e tokens não são exportados.
- O Apps Script atualiza as linhas pelo ID. Exclusões feitas no LuPsic não removem linhas já exportadas.

## 1. Preparar o Google Apps Script

Crie uma planilha e um projeto Apps Script. Em **Configurações do projeto > Propriedades do script**, adicione:

- `SPREADSHEET_ID`: ID da planilha, que aparece entre `/d/` e `/edit` na URL.
- `GOOGLE_SHEETS_WEBHOOK_SECRET`: segredo aleatório com pelo menos 32 caracteres.

Use o mesmo segredo em `backend/.env`. Não salve o segredo no código-fonte nem compartilhe a planilha sem avaliar as permissões e os dados tratados.

Cole este código no Apps Script:

```javascript
function jsonOutput(value) {
  return ContentService.createTextOutput(JSON.stringify(value))
    .setMimeType(ContentService.MimeType.JSON);
}

function doPost(e) {
  try {
    const payload = JSON.parse(e.postData.contents);
    const props = PropertiesService.getScriptProperties();
    const secret = props.getProperty('GOOGLE_SHEETS_WEBHOOK_SECRET');
    const spreadsheetId = props.getProperty('SPREADSHEET_ID');
    if (!secret || !spreadsheetId) throw new Error('Configuração ausente');

    const timestamp = Date.parse(payload.timestamp);
    if (!Number.isFinite(timestamp) || Math.abs(Date.now() - timestamp) > 5 * 60 * 1000) {
      throw new Error('Timestamp expirado');
    }

    // A ordem das propriedades deve corresponder à assinatura enviada pelo backend.
    const signedPayload = JSON.stringify({
      action: payload.action,
      tenantId: payload.tenantId,
      datasets: payload.datasets,
    });
    const signedMessage = payload.timestamp + '.' + payload.nonce + '.' + signedPayload;
    const bytes = Utilities.computeHmacSha256Signature(signedMessage, secret);
    const expected = bytes.map(function (b) {
      return ('0' + ((b + 256) % 256).toString(16)).slice(-2);
    }).join('');
    if (expected.length !== payload.assinatura.length ||
        !constantTimeEqual(expected, payload.assinatura)) {
      throw new Error('Assinatura inválida');
    }

    const cache = CacheService.getScriptCache();
    const nonceKey = 'nonce:' + payload.nonce;
    if (cache.get(nonceKey)) throw new Error('Requisição repetida');
    cache.put(nonceKey, '1', 300);

    const lock = LockService.getScriptLock();
    lock.waitLock(20000);
    try {
      const spreadsheet = SpreadsheetApp.openById(spreadsheetId);
      Object.keys(payload.datasets).forEach(function (dataset) {
        upsertRows(spreadsheet, payload.tenantId, dataset, payload.datasets[dataset]);
      });
    } finally {
      lock.releaseLock();
    }

    return jsonOutput({ ok: true });
  } catch (error) {
    return jsonOutput({ ok: false, error: String(error.message || error) });
  }
}

function constantTimeEqual(a, b) {
  let mismatch = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    mismatch |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  }
  return mismatch === 0;
}

function upsertRows(spreadsheet, tenantId, dataset, records) {
  if (!Array.isArray(records) || records.length === 0) return;
  const allowed = ['pacientes', 'agenda'];
  if (allowed.indexOf(dataset) === -1) throw new Error('Dataset inválido');

  const sheetName = (tenantId + '_' + dataset).replace(/[\\/?*:[\]]/g, '_').slice(0, 99);
  const sheet = spreadsheet.getSheetByName(sheetName) || spreadsheet.insertSheet(sheetName);
  const headers = Object.keys(records[0]);
  if (sheet.getLastRow() === 0) sheet.appendRow(headers);

  const currentHeaders = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
  const idColumn = currentHeaders.indexOf('id');
  if (idColumn < 0) throw new Error('Coluna id ausente');
  const existing = sheet.getLastRow() > 1
    ? sheet.getRange(2, idColumn + 1, sheet.getLastRow() - 1, 1).getValues()
    : [];
  const rowById = new Map(existing.map(function (row, index) { return [String(row[0]), index + 2]; }));

  records.forEach(function (record) {
    const row = currentHeaders.map(function (header) {
      const value = record[header];
      if (value === null || value === undefined) return '';
      if (typeof value === 'string' && /^[=+\\-@\\t\\r]/.test(value)) return "'" + value;
      return value;
    });
    const existingRow = rowById.get(String(record.id));
    if (existingRow) sheet.getRange(existingRow, 1, 1, row.length).setValues([row]);
    else {
      sheet.appendRow(row);
      rowById.set(String(record.id), sheet.getLastRow());
    }
  });
}
```

Implante em **Implantar > Nova implantação > App da Web**. Execute como sua conta e conceda acesso ao app da Web conforme a política da clínica. Copie a URL de implantação terminada em `/exec`.

## 2. Configurar o backend

Adicione ao `backend/.env`:

```dotenv
GOOGLE_SHEETS_WEBHOOK_URL="https://script.google.com/macros/s/SEU_ID/exec"
GOOGLE_SHEETS_WEBHOOK_SECRET="o-mesmo-segredo-aleatorio-configurado-no-script"
```

Reinicie o backend após alterar as variáveis. A URL precisa ser HTTPS.

## 3. Exportar dados

Faça `POST /integracoes/google-sheets/exportar` com a sessão autenticada do profissional. O corpo pode ser vazio (`{}`); toda chamada exporta pacientes e agenda juntos. O endpoint responde com a contagem enviada por dataset. A integração limita cada conjunto a 5.000 registros por chamada; para volume maior será necessário adicionar paginação.

## Segurança do webhook

O backend envia `timestamp`, `nonce` e assinatura HMAC-SHA256 no JSON porque o `doPost(e)` do Apps Script documenta o corpo em `e.postData.contents`; a validação não depende de headers HTTP customizados. O script rejeita chamadas com assinatura inválida, timestamp fora de cinco minutos e nonce repetido. A documentação oficial descreve [web apps e eventos `doPost`](https://developers.google.com/apps-script/guides/web) e o método [HMAC-SHA256](https://developers.google.com/apps-script/reference/utilities/utilities).
