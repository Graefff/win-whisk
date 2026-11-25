# Diretrizes de Segurança, Hardening e Proteção de Borda

Este módulo estabelece os padrões e protocolos de segurança da informação, blindagem de APIs, gestão de segredos e conformidade com as diretrizes do **OWASP**, aplicados em todas as camadas de aplicações serverless e IoT.

---

## 🛡️ Autenticação e Hardening de Acesso

### 1. Cloudflare Zero Trust Access
- As rotas sensíveis e interfaces web administrativas/privadas devem ser protegidas pelo **Cloudflare Zero Trust Access**.
- No Cloudflare Worker, valide a identidade corporativa inspecionando o cabeçalho injetado pela Cloudflare:
  ```typescript
  const cfAccessEmail = c.req.header('Cf-Access-Authenticated-User-Email');
  if (!cfAccessEmail && c.env.ENVIRONMENT === 'production') {
    return c.json({ success: false, error: 'Unauthorized' }, 401);
  }
  ```
- Para dispositivos headless (como o ESP32) ou integrações M2M (Machine-to-Machine), utilize Service Tokens configurados via cabeçalhos `CF-Access-Client-Id` e `CF-Access-Client-Secret`.

### 2. Comparação em Tempo Constante (Timing-Safe)
- **Vulnerabilidade Prevenida:** Ataques de canal lateral por tempo (*timing side-channels*), nos quais um invasor descobre tokens ou senhas caractere por caractere medindo a latência de rejeição de um `===` simples.
- **Implementação Obrigatória:** Toda validação de senhas, chaves de API (`WORKER_API_KEY`) ou senhas de administração (`ADMIN_PASSWORD`) deve utilizar uma função de comparação em tempo constante que percorra uma janela mínima fixa e não execute *early-return*:

```javascript
export function timingSafeStringEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const enc = new TextEncoder();
  const bufA = enc.encode(a);
  const bufB = enc.encode(b);
  
  // Acumula a diferença de tamanho sem retorno prematuro e percorre
  // uma janela mínima fixa (64 bytes) para eliminar o vazamento do comprimento.
  let diff = bufA.length ^ bufB.length;
  const maxLen = Math.max(bufA.length, bufB.length, 64);
  
  for (let i = 0; i < maxLen; i++) {
    const byteA = i < bufA.length ? bufA[i] : 0;
    const byteB = i < bufB.length ? bufB[i] : 0;
    diff |= byteA ^ byteB;
  }
  return diff === 0;
}
```

---

## 🔒 Headers de Segurança OWASP e Política de CORS

### 1. Headers de Segurança Mandatórios
Todas as respostas HTTP emitidas pelo Worker ou Cloudflare Pages devem incluir os seguintes cabeçalhos de proteção:

```http
X-Content-Type-Options: nosniff
X-Frame-Options: DENY
Referrer-Policy: strict-origin-when-cross-origin
Permissions-Policy: camera=(), microphone=(), geolocation=()
```

### 2. Política Estrita de CORS (Cross-Origin Resource Sharing)
- **PROIBIÇÃO:** Jamais utilize `Access-Control-Allow-Origin: *` em rotas que manipulam dados privados ou realizam mutações.
- Obtenha a lista de origens autorizadas através da variável de ambiente `ALLOWED_ORIGIN` (ex: `https://app.gustavosouza.work,https://app.pages.dev`).
- Responda imediatamente a requisições preflight `OPTIONS` com status `204 No Content` e cabeçalho `Access-Control-Max-Age: 86400` para cache de preflight por 24 horas no navegador.

---

## 🛑 Proteção contra Abuso e Limite de Recursos

### 1. Rate Limiting por IP na Borda
- Implemente rate limiting em memória do isolate do Worker ou via Cloudflare WAF para rotas públicas e analíticas (`/api/history`, `/api/plug/status`).
- **Objetivo:** Prevenir esgotamento deliberado da cota diária de leitura do Cloudflare D1 (*Rows Read DoS*) e proteger cotas de APIs externas.

### 2. Teto Rígido de Payload (*Payload Capping*)
- Em endpoints que aceitam ingestão em lote (ex: `POST /api/telemetry`), valide o tamanho do array antes do processamento.
- Rejeite requisições que excedam o limite estabelecido (ex: máximo de 200 registros por lote) retornando imediatamente `HTTP 413 Payload Too Large`.

---

## 🧹 Sanitização de Entradas e Prevenção contra XSS / Injeção

### 1. Prevenção contra XSS em Dashboards e Portais Web
- Qualquer dado originado de terceiros, variáveis de telemetria ou scan de redes (ex: SSIDs de Wi-Fi no Captive Portal ou logs de eventos em dashboards) deve ser rigorosamente higienizado antes de ser inserido no DOM:
```javascript
export function escapeHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}
```
- Em React, evite terminantemente o uso de `dangerouslySetInnerHTML`.

### 2. Prevenção contra Injeção SQL no Cloudflare D1
- **PROIBIÇÃO:** Jamais concatene parâmetros de usuários diretamente em strings SQL (`SELECT ... WHERE id = '` + id + `'`).
- Utilize **obrigatoriamente** consultas preparadas (*Prepared Statements*) com placeholders parametrizados (`?`):
```typescript
await env.DB.prepare('SELECT * FROM watchlist_items WHERE user_id = ? AND status = ?')
  .bind(userId, status)
  .all();
```

---

## 🔑 Ciclo de Vida e Governança de Segredos

| Ambiente | Local de Armazenamento | Política de Acesso |
|---|---|---|
| **Desenvolvimento Local** | `.dev.vars` (Worker) ou `src/credentials.h` (ESP32) | Arquivo incluído no `.gitignore`. Nunca commitado. |
| **Produção (Cloudflare)** | Cloudflare Worker Secrets (`wrangler secret put`) | Criptografado na borda. Inacessível via painel web em texto plano. |
| **Automação (CI/CD)** | GitHub Repository Secrets (`Settings > Secrets`) | Injetado dinamicamente nos jobs de build e deploy. |

- Realize auditorias automáticas de repositório no CI utilizando **Gitleaks** para impedir o commit acidental de segredos no histórico do Git.

