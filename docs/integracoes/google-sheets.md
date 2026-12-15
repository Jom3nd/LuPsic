# Integração do LuPsic com Google Sheets

A exportação é manual e sai do backend. Cada chamada envia pacientes e agenda juntos. O navegador nunca recebe a URL privada nem o segredo HMAC.

## O que é exportado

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
