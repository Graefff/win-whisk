# 07 — Aplicações Desktop Windows (Tauri v2 + Rust + React)

Diretrizes de arquitetura, performance, segurança e distribuição para aplicações desktop nativas no Windows usando **Tauri v2 (Rust + WebView2 + React/TypeScript)**.

---

## 1. Convenção de Nomenclatura
* **Prefixo obrigatório `win-`** para projetos Windows (ex.: `win-defenestrate`), mantendo paridade com `esp32-` (IoT/Firmware) e sufixo `Flare` (Cloudflare).

## 2. Arquitetura & Threading Não-Bloqueante
* **Proibição de I/O síncrono na thread de IPC/UI:** Comandos Tauri que realizam varredura de diretórios, geração de thumbnails, leitura de EXIF ou operações em lote **devem** ser `async fn` executados via `tauri::async_runtime::spawn_blocking`.
* **Isolamento de locks (`Mutex<Connection>`):** Nunca manter o lock do banco SQLite (`rusqlite`) aberto durante caminhadas no sistema de arquivos ou chamadas de rede. Colete os dados sem lock primeiro e adquira o `Mutex` apenas para a transação em lote (`tx.commit()`).
* **SQLite local embarcado:** Usar `rusqlite` com feature `bundled` e `PRAGMA journal_mode = WAL;` + índices explícitos nas colunas de filtro/ordenação.

## 3. Resiliência em Windows, Rede (NAS/SMB) e Mídia
* **Detecção de compartilhamentos de rede (SMB/NAS):** Verificar caminhos UNC (`\\servidor\pasta`) e unidades mapeadas (`canonicalize` retornando `\\?\UNC\...`). Em caminhos de rede:
  * Limitar paralelismo de varredura (`jwalk::Parallelism::RayonNewPool(2)`) para não saturar conexões SMB.
  * Evitar abrir arquivo por arquivo (`File::open`) para leitura de EXIF durante a varredura; usar o timestamp de modificação dos metadados do diretório.
* **Exclusão Segura (Windows Recycle Bin):** Nunca usar `std::fs::remove_file` para remoção de arquivos do usuário. Utilizar a crate `trash` (`trash::delete_all` com fallback por arquivo) e preferir fluxo em duas etapas (fila de revisão → Lixeira).
* **Liberação de Handles de Mídia:** Antes de mover vídeos ou imagens para a Lixeira, liberar o elemento `<video>` no frontend (`pause()`, `removeAttribute('src')`, `load()`) para evitar *file lock* no Windows.
* **Cache de Thumbnails:** Gerar miniaturas redimensionadas em `%LOCALAPPDATA%\<app>\cache\` indexadas por hash SHA-256 de caminho + `mtime`.

## 4. Modo Portátil vs. Instalado
* Suportar marcador `.portable` no mesmo diretório do executável (`std::env::current_exe()`).
* Quando `.portable` estiver presente, armazenar banco SQLite e cache em `.\data\` ao lado do `.exe` em vez de `%LOCALAPPDATA%`.

## 5. Auto-Updater Nativo e Assinatura
* Integrar `tauri-plugin-updater` + `tauri-plugin-process` (`relaunch()`) com UI discreta na barra superior (check em segundo plano → botão de atualização com progresso → prompt **Restart to apply**).
* Assinar artefatos com chave Ed25519 (`TAURI_SIGNING_PRIVATE_KEY` nos Secrets do GitHub) e publicar `latest.json` nas Releases.

## 6. Segurança, Capabilities e CI/CD Windows
* **Capabilities mínimas:** Declarar apenas permissões necessárias em `src-tauri/capabilities/default.json` (ex.: `core:default`, `dialog:allow-open`, `updater:default`, `process:default`).
* **CSP estrito:** Restringir `img-src` e `media-src` a `'self' asset: http://asset.localhost blob: data:`.
* **CI/CD Linear (`windows-latest`):**
  * `concurrency` com `cancel-in-progress: true`.
  * Segurança + qualidade em todo push (`npm audit --audit-level=high`, `cargo audit`, `oxlint`, `tsc --noEmit`, `cargo clippy -- -D warnings`, `cargo test`).
  * Empacotamento pesado (`npx tauri build --bundles nsis` + `.zip` portátil + `SHA256SUMS.txt` + `latest.json`) restrito a tags `v*` ou `workflow_dispatch`.
