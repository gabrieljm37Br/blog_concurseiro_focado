<!-- BEGIN:nextjs-agent-rules -->
# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` before writing any code. Heed deprecation notices.
<!-- END:nextjs-agent-rules -->

## Redação & Publicação de Artigos — Design System Semântico (`Concurseiro Focado`)

Sempre que o usuário solicitar a criação, adaptação ou publicação de um artigo de estudo para o blog:
1. Leia e siga integralmente as instruções, regras do Linter Semântico (Score 100/100) e templates oficiais em `src/data/ai_prompt_instructions.ts` (`AI_SYSTEM_PROMPT_ARTIGOS`).
2. Inclua no corpo do artigo (`content_html`) os recursos didáticos do Design System Semântico — em especial o **Mapa Mental Interativo (`.mindmap-card`)** com árvore hierárquica (`data-node` / `data-parent`), filtros (`mindmap-filter-chip`) e painel lateral completo (`mindmap-detail-panel` com exemplos e alertas de prova para cada nó), além de Callouts, Tabelas, Fluxogramas, Mnemônicos, Questões Comentadas e `study_data`.
3. Nunca utilize `<script>`, `<style>`, `style="..."` inline ou `onclick="..."` no `content_html`; toda a interatividade (incluindo curvas Bézier SVG do Mapa Mental, filtros, cópia de lei/LaTeX e mnemônicos) já é hidratada automaticamente pelo portal.
