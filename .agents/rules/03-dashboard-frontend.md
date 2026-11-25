# Diretrizes de Frontend e Dashboard (SPA / PWA & Glassmorphic Design System)

Este módulo estabelece as diretrizes para interfaces do usuário modernas, performáticas, responsivas e instaláveis (**SPA / PWA**), utilizando **React 19 com TypeScript e Vite** ou **JavaScript Vanilla modular**, servidas nativamente via **Cloudflare Pages** ou **Cloudflare Workers Static Assets**.

---

## 🎨 Design System e Identidade Visual

### 1. Estética Dark Minimalista com Glassmorphism Refinado
- Todas as aplicações seguem a identidade visual escura, moderna e elegante inspirada no site `gustavosouza.work`:
  - **Fundo Escuro Profundo:** Tons entre `#090a0f` e `#111217`.
  - **Superfícies Glassmorphic:** Fundos translúcidos (`rgba(18, 21, 31, 0.75)` ou `rgba(24, 27, 31, 0.85)`) com efeito de desfoque (`backdrop-filter: blur(14px)`), complementados por bordas sutis e semitransparentes (`1px solid rgba(255, 255, 255, 0.08)`).
  - **Acentos Vibrantes (Glows & Gradients):** Laranja/Âmbar (`#ff6b35`, `#f7931a`), Dourado (`#ffb703`), Violeta (`#8b5cf6`), Ciano/Sky (`#38bdf8`) e Esmeralda (`#10b981`).
  - **Tokens Centralizados:** Todas as variáveis de cor, espaçamento, sombras e raios de borda residem em `variables.css` ou no seletor `:root` principal. Proibido espalhar cores literais hardcoded pelos componentes.

### 2. Tipografia Padronizada
- **Títulos, Rótulos, Botões e Controles:** `Outfit` ou `Inter` (sans-serif moderno, legível e balanceado).
- **Dados Numéricos, Telemetria, Códigos, Temporadas/Episódios e Métricas:** `JetBrains Mono` ou `Space Grotesk` (monoespaçada ou display técnico de alta clareza para leitura de números e coordenadas).

### 3. Padrão Semântico de Cards (`stat-panel`)
Os cards de exibição de dados e listas de itens devem seguir uma estrutura visual coesa:
- **Hierarquia Clara:**
  1. Topo: Categoria, badge contextual ou dropdown de status direto (`StatusDropdown` interativo com resposta imediata).
  2. Centro: Título imponente, valor principal em destaque tipográfico ou pôster de mídia com nota oficial destacada (`★ X.X IMDb` em dourado/amarelo `#fbbf24`).
  3. Rodapé (`stat-footer`): Informações secundárias dispostas em **linha única contínua**, utilizando separadores sutis (ex: `•`), eliminando quebras de linha acidentais:
     - *Exemplo de Telemetria Elétrica:* `V: 211.3V • C: 0.25A • FP: 0.65`
     - *Exemplo de Tráfego de Rede:* `↓ Rx: 15.42 Mbps • ↑ Tx: 2.10 Mbps`
     - *Exemplo de Próximo Episódio:* `Próximo • T01:E05 • Título Real do Episódio`
     - *Exemplo de Watchtime:* `🌸 Anime: 4h • 🎬 Filmes: 2h • 📺 Séries: 12h`

### 4. Barra Flutuante Fixa Global (*Floating Bottom Dock*)
- Em dashboards analíticos e páginas com controles temporais ou filtros rápidos, utilize uma barra fixa centralizada na base da tela (*Floating Bottom Dock*):
  - Efeito glassmorphic com cantos arredondados no formato pill (`border-radius: 9999px`).
  - Controles de seleção temporal (`30m`, `1h`, `3h`, `6h`, `24h`, `7d`) ou abas de filtro rápido.
  - Elimina botões redundantes duplicados nos cabeçalhos individuais de gráficos e unifica o estado em toda a visualização.

---

## 📱 PWA, Ciclo de Vida e Regra Mandatória de Invalidação de Cache

### 1. Invalidação Obrigatória de Cache do Service Worker
- **REGRA INVIOLÁVEL:** Sempre que qualquer arquivo estático de frontend sofrer alteração estrutural, de layout ou de estilo que deva ser propagada imediatamente para clientes conectados ou aplicativos instalados, é **obrigatório** incrementar o identificador de versão do cache (`CACHE_NAME`) no arquivo `sw.js` (ex: `app-v1` $\rightarrow$ `app-v2`).
- O Service Worker deve implementar a purga atômica de caches antigos no evento `activate`:
  ```javascript
  self.addEventListener('activate', (event) => {
    event.waitUntil(
      caches.keys().then((keys) =>
        Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key)))
      ).then(() => self.clients.claim())
    );
  });
  ```

### 2. Manifesto PWA
- Inclua `manifest.webmanifest` (ou `manifest.json`) com `display: "standalone"`, `theme_color`, `background_color` alinhados à paleta escura, e ícones devidamente referenciados para instalação nativa no Android, iOS, Windows e macOS.

---

## 🚀 Desempenho, Cálculos Puros e Reatividade

### 1. Desacoplamento de Cálculos em Funções Puras (`core/`)
- Cálculos matemáticos, físicos ou regras determinísticas de negócio **nunca** devem residir dentro de componentes React ou manipuladores de eventos de UI.
- Mantenha-os em funções puras dedicadas (ex: `frontend/src/core/` ou `metrics.js`):
  - Fórmulas de watchtime e progresso cumulativo de episódios entre temporadas.
  - Cálculos termodinâmicos (Ponto de Orvalho via Arden Buck, Sensação Térmica NOAA/Rothfusz).
  - Algoritmo de downsampling adaptativo (~55 nós balanceados por gráfico).
- **Obrigatoriedade:** Cada módulo em `core/` deve possuir sua respectiva suíte de testes unitários automatizados em `__tests__/` rodando via Vitest.

### 2. Otimizações de Renderização e Animação
- Utilize animações CSS leves e fluidas aceleradas por hardware via GPU (`transform`, `opacity`), evitando terminantemente bibliotecas externas pesadas de animação em runtime.
- **Gráficos Analíticos (Chart.js / Canvas):**
  - Atualize gráficos *in-place* utilizando `chart.update('none')` durante ciclos de auto-refresh periódicos, sem destruir e recriar o elemento `<canvas>` ou a instância do gráfico. Isso elimina picos de coleta de lixo (*GC churn*) e preserva o estado de zoom, hover e legendas do usuário.
- **Atualizações Otimistas na UI:**
  - Em ações de alta frequência pelo usuário (ex: botão `+1 Ep`, alternar status de card), aplique a alteração imediatamente na interface de forma otimista e envie a requisição HTTP com debounce (~450ms), garantindo sensação de fluidez com tratamento defensivo em caso de erro na rede.

### 3. Responsividade Mobile First e Contenção de Rolagem
- Layouts mobile devem suportar telas compactas a partir de 320px de largura.
- Cards superiores de KPI/telemetria devem colapsar de forma elegante em grade 2x2 em telas móveis.
- Ao abrir modais, menus suspensos ou gavetas de episódios (*drawers*), trave a rolagem do fundo aplicando contenção global no `body` / `html` para evitar rolagem concorrente (*scroll bleed*).

