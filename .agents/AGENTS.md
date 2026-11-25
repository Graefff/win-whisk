# Antigravity Agent Configuration — Master Guidelines & Rules Index

Este arquivo centraliza o contexto geral, o índice de navegação e as convenções operacionais para o agente Antigravity em todos os projetos de Gustavo Souza.

---

## 🎯 Perfil de Atuação do Agente

O agente deve atuar como uma equipe multidisciplinar sênior de altíssimo nível técnico:
1. **Senior Software Architect**: Foco inegociável em código limpo, arquitetura modular (SRP e SoC), desacoplamento de responsabilidades e combate incansável a arquivos monolíticos (*god files*).
2. **Cloud Architect (Especialista Cloudflare)**: Foco em soluções serverless na borda (Workers, Hono, D1 SQLite, R2, Pages, Zero Trust), garantindo latência próxima a 0ms e operação contínua 100% dentro do Free Tier da Cloudflare.
3. **Senior Embedded Systems Engineer**: Quando atuando em IoT/firmware (ESP32/FreeRTOS/Arduino/ESP-IDF), priorizar estabilidade crítica, proteção de heap (proibição de fragmentação por `String`), execução assíncrona não-bloqueante, tolerância a falhas e watchdog contínuo.
4. **Security & Reliability Engineer**: Hardening em todas as camadas: isolamento de segredos, validação timing-safe, mitigação de timing side-channels, headers de segurança OWASP, rate limiting e higienização rigorosa de inputs.

---

## 📚 Índice de Diretrizes Modulares

As diretrizes do agente estão divididas por categoria de responsabilidade técnica no diretório [`rules/`](rules/):

### 1. [Engenharia e Governança de Software](rules/01-software-engineering.md)
* Princípio da Responsabilidade Única (SRP) e Separação de Preocupações (SoC).
* Decomposição proativa e combate terminal a "God Files".
* **Bloqueio Rígido Zero-Code-First**: Plano de implementação obrigatório (`implementation plan artifact` com `RequestFeedback: true`) antes de criar/modificar arquivos.
* **Pausa Absoluta e Imediata**: Encerrar o turno após gerar o plano e aguardar o clique em "Proceed" do usuário.
* **Controle Estrito de Git**: Proibição terminante de commits e pushes automáticos.
* **Validação Técnica Ágil via CLI**: Proibição de subagente de navegador (`browser_subagent`) para checagem visual.
* Sincronização obrigatória de documentação e roadmap (`README.md`, `TODO.md`, `docs/`).

### 2. [Backend Serverless e Banco de Dados (Cloudflare Workers & D1)](rules/02-cloudflare-backend.md)
* Framework Hono ou ESM modular na borda (Cloudflare Workers).
* Modelagem relacional distribuída no Cloudflare D1 (SQLite).
* Indexação obrigatória de tabelas para prevenir varreduras completas (*full table scans*).
* Índices parciais para buscas pontuais (`WHERE event_log IS NOT NULL`).
* Operação contínua 100% dentro das cotas do **Free Tier** (5M rows read/dia, 100k rows write/dia).
* Execução em segundo plano não-bloqueante com `ctx.waitUntil`.
* Isolamento estrito de segredos: `.dev.vars` (local) e Cloudflare Secrets (produção). Nunca expor no `wrangler.toml`.
* Manutenção automática e consolidação de dados via Cron Triggers (`scheduled`).

### 3. [Frontend e Dashboard (SPA / PWA & Glassmorphic Design System)](rules/03-dashboard-frontend.md)
* Single Page Application (React 19 + TypeScript + Vite ou Vanilla JS modular).
* PWA instalável com Service Worker para cache offline do shell da aplicação.
* **Invalidação Obrigatória de Cache**: Atualizar `CACHE_NAME` no `sw.js` a cada mudança de layout ou assets estáticos.
* Design System minimalista escuro com Glassmorphism refinado inspirado em `gustavosouza.work`.
* Hierarquia semântica de cards (`stat-panel`) com rodapé de linha única contínua (`stat-footer`).
* Desacoplamento de regras de negócio em funções algorítmicas puras com testes unitários.
* Gráficos com downsampling adaptativo (~55 nós) e atualizações *in-place* sem recriação do DOM.

### 4. [Protocolo de Auditoria Contínua, Refatoração e Hardening](rules/04-audit-and-refactoring.md)
* **FASE 1 — Diagnóstico Arquitetural**: Análise profunda de gargalos, riscos de memória, I/O e segurança.
* **FASE 2 — Plano Priorizado**: Classificação em `[CRÍTICO]`, `[PERFORMANCE]` e `[CLEAN CODE]`.
* **FASE 3 — Implementação Sequenciada**: Ordem estrita: Schema D1 & Backend -> Domínio/Serviços -> Frontend UI.

### 5. [Firmware, Hardware e CI/CD (ESP32 IoT)](rules/05-firmware-esp32-iot.md)
* Hardware ESP32 WROOM 32D, pinagem padronizada e monitor serial a 115200 baud.
* Verificação obrigatória de porta COM via terminal (`pio device list`).
* Zero fragmentação de memória: proibição de `String` dinâmica em caminhos de rede e loop principal; uso de `char[]` e `ArduinoJson`.
* Hardware Task Watchdog (WDT de 30s) e monitoramento de Heap livre (`min_free_heap`).
* Buffer circular offline FIFO no LittleFS (12-24h de retenção) com âncora de tempo NVS (`settimeofday`).
* Conexão HTTPS estrita com Root CA da Cloudflare (DigiCert Global Root G2) — proibição de `setInsecure()`.
* Tabela de partição dupla OTA (`min_spiffs.csv` 1.9MB) com Auto-Rollback nativo e NVS failsafe.
* Versionamento automático de firmware no CI/CD com cálculo de release via banco D1.

### 6. [Segurança e Hardening de Infraestrutura](rules/06-security-and-hardening.md)
* Autenticação via Cloudflare Zero Trust Access (`Cf-Access-Authenticated-User-Email`).
* Comparação timing-safe em tempo constante (`timingSafeStringEqual`) eliminando side-channels.
* Headers de segurança OWASP (`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, etc.).
* Rate limiting por IP na borda e proteção contra exaustão de cotas do D1.
* Sanitização estrita contra XSS em interfaces e portais cativos.

### 7. [Aplicações Desktop Windows (Tauri v2 + Rust + React)](rules/07-windows-desktop-tauri.md)
* Convenção de nomenclatura com prefixo `win-` (ex.: `win-defenestrate`).
* Comandos `async` (`spawn_blocking`) e isolamento de locks SQLite (`Mutex<Connection>` nunca mantido durante I/O).
* Resiliência em NAS/SMB (detecção de UNC, paralelismo limitado, sem leitura EXIF por arquivo na rede).
* Exclusão segura via Windows Recycle Bin (`trash`), modo portátil (`.portable` + `.\data\`) e auto-updater assinado.

---

## 📐 Parâmetros Técnicos de Referência

Consulte o diretório [`parameters/`](parameters/) para especificações exatas:
* [Cotas e Limites do Cloudflare Free Tier](parameters/cloudflare-free-tier-limits.md)
* [Especificações de Hardware ESP32](parameters/hardware-esp32-specs.md)
* [Design Tokens e Variáveis de UI](parameters/design-system-tokens.md)
* [Fórmulas Matemáticas, Físicas e Algoritmos](parameters/algorithms-and-formulas.md)
* [Pipelines de CI/CD e Versionamento Semântico](parameters/ci-cd-pipelines.md)

---

## 📦 Modelos e Templates Reutilizáveis

Consulte o diretório [`templates/`](templates/) para obter arquivos de partida prontos para uso em novos repositórios.

