/**
 * Utilitário do Design System Semântico para Mapas Mentais Interativos no corpo do artigo (`content_html`).
 *
 * Responsabilidades:
 * 1. Traçar automaticamente curvas cúbicas de Bézier em `<svg>` conectando nós HTML (`[data-node]` / `[data-parent]`),
 *    eliminando cálculo manual de coordenadas pela IA e garantindo word-wrap perfeito em qualquer tela.
 * 2. Recalcular conexões automaticamente via `ResizeObserver` (mudança de janela, Modo Foco, zoom de fonte A+/A++).
 * 3. Gerenciar seleção de nós (clique + teclado Enter/Espaço), filtros de classificação (`data-filter` / `data-kind`)
 *    e salto suave (`mindmap-jump-btn`) até os subtítulos `<h2>`/`<h3>` correspondentes do artigo.
 * 4. Remover artefatos SVG gerados em runtime antes de persistir edições visuais no banco.
 */

const SVG_NS = "http://www.w3.org/2000/svg";

const stageObserverMap = new WeakMap<HTMLElement, ResizeObserver>();
const stageRafMap = new WeakMap<HTMLElement, number>();

function normalizeSlugToken(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-");
}

/**
 * Desenha ou atualiza a camada `<svg class="mindmap-edges-svg" data-mindmap-generated="true">`
 * conectando cada nó `[data-node][data-parent]` ao seu respectivo pai `[data-node]` dentro de `.mindmap-stage`.
 */
export function drawMindMapEdgesInStage(stage: HTMLElement): void {
  if (!stage || typeof document === "undefined") return;

  const tree = stage.querySelector(".mindmap-tree") as HTMLElement | null;
  if (!tree) return;

  const stageRect = stage.getBoundingClientRect();
  if (stageRect.width < 10 || stageRect.height < 10) return;

  const scaleX = stage.offsetWidth > 0 ? stageRect.width / stage.offsetWidth : 1;
  const scaleY = stage.offsetHeight > 0 ? stageRect.height / stage.offsetHeight : 1;
  const width = Math.max(stage.scrollWidth, stage.offsetWidth, Math.round(stageRect.width / scaleX));
  const height = Math.max(stage.scrollHeight, stage.offsetHeight, Math.round(stageRect.height / scaleY));

  let svg = stage.querySelector('svg.mindmap-edges-svg[data-mindmap-generated="true"]') as SVGSVGElement | null;
  if (!svg) {
    svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("class", "mindmap-edges-svg");
    svg.setAttribute("data-mindmap-generated", "true");
    svg.setAttribute("aria-hidden", "true");
    stage.insertBefore(svg, stage.firstChild);
  }

  svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
  svg.setAttribute("width", String(width));
  svg.setAttribute("height", String(height));

  while (svg.firstChild) {
    svg.removeChild(svg.firstChild);
  }

  const nodeMap = new Map<string, HTMLElement>();
  const allNodes = Array.from(tree.querySelectorAll<HTMLElement>(".mindmap-node[data-node]"));
  allNodes.forEach((node) => {
    const id = (node.getAttribute("data-node") || "").trim();
    if (id && !nodeMap.has(id)) {
      nodeMap.set(id, node);
    }
  });

  allNodes.forEach((childEl) => {
    const parentId = (childEl.getAttribute("data-parent") || "").trim();
    const childId = (childEl.getAttribute("data-node") || "").trim();
    if (!parentId || !childId) return;

    const parentEl = nodeMap.get(parentId);
    if (!parentEl) return;

    const pRect = parentEl.getBoundingClientRect();
    const cRect = childEl.getBoundingClientRect();
    if (pRect.width === 0 || cRect.width === 0) return;

    let d = "";
    const isHorizontal = cRect.left >= pRect.right - 8;

    if (isHorizontal) {
      const x1 = (pRect.right - stageRect.left) / scaleX;
      const y1 = (pRect.top + pRect.height / 2 - stageRect.top) / scaleY;
      const x2 = (cRect.left - stageRect.left) / scaleX;
      const y2 = (cRect.top + cRect.height / 2 - stageRect.top) / scaleY;
      const deltaX = Math.max(16, (x2 - x1) * 0.52);
      d = `M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${(x1 + deltaX).toFixed(1)} ${y1.toFixed(1)}, ${(x2 - deltaX).toFixed(1)} ${y2.toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`;
    } else {
      const x1 = (pRect.left + pRect.width / 2 - stageRect.left) / scaleX;
      const y1 = (pRect.bottom - stageRect.top) / scaleY;
      const x2 = (cRect.left + cRect.width / 2 - stageRect.left) / scaleX;
      const y2 = (cRect.top - stageRect.top) / scaleY;
      const deltaY = Math.max(14, (y2 - y1) * 0.5);
      d = `M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${x1.toFixed(1)} ${(y1 + deltaY).toFixed(1)}, ${x2.toFixed(1)} ${(y2 - deltaY).toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`;
    }

    const path = document.createElementNS(SVG_NS, "path");
    const classes = ["mindmap-edge"];

    if (
      childEl.classList.contains("mindmap-node--volitivo") ||
      childEl.classList.contains("mindmap-node--highlight") ||
      childEl.classList.contains("mindmap-node--lei")
    ) {
      classes.push("mindmap-edge--highlight");
    }
    if (childEl.classList.contains("mindmap-node--alert")) {
      classes.push("mindmap-edge--alert");
    }
    if (childEl.getAttribute("aria-selected") === "true" || childEl.classList.contains("is-selected")) {
      classes.push("mindmap-edge--active");
    }
    if (childEl.classList.contains("is-dimmed") || parentEl.classList.contains("is-dimmed")) {
      classes.push("is-dimmed");
    }

    path.setAttribute("class", classes.join(" "));
    path.setAttribute("d", d);
    path.setAttribute("data-edge-from", parentId);
    path.setAttribute("data-edge-to", childId);
    svg!.appendChild(path);
  });
}

function scheduleStageRedraw(stage: HTMLElement): void {
  if (typeof window === "undefined") return;
  const existing = stageRafMap.get(stage);
  if (existing !== undefined) {
    window.cancelAnimationFrame(existing);
  }
  const raf = window.requestAnimationFrame(() => {
    stageRafMap.delete(stage);
    drawMindMapEdgesInStage(stage);
  });
  stageRafMap.set(stage, raf);
}

/**
 * Seleciona um nó dentro de um `.mindmap-card` / `.mindmap-workspace`,
 * atualizando `aria-selected`, o painel lateral `[data-node-panel]` e o realce da aresta ativa.
 */
export function selectMindMapNode(mindmapRoot: Element, nodeId: string): void {
  const cleanId = nodeId.trim();
  if (!cleanId) return;

  const nodes = mindmapRoot.querySelectorAll<HTMLElement>(".mindmap-node[data-node], .map-node-group[data-node]");
  nodes.forEach((el) => {
    const isSelected = (el.getAttribute("data-node") || "").trim() === cleanId;
    el.setAttribute("aria-selected", String(isSelected));
    // `aria-pressed` é o estado ARIA válido para role="button" (leitores de tela ignoram aria-selected em botões)
    el.setAttribute("aria-pressed", String(isSelected));
    el.classList.toggle("is-selected", isSelected);
  });

  const panels = mindmapRoot.querySelectorAll<HTMLElement>(".mindmap-detail-item[data-node-panel]");
  if (panels.length > 0) {
    let matchedAny = false;
    panels.forEach((panel) => {
      const isMatch = (panel.getAttribute("data-node-panel") || "").trim() === cleanId;
      panel.classList.toggle("active", isMatch);
      if (isMatch) matchedAny = true;
    });
    if (!matchedAny) {
      panels[0].classList.add("active");
    }
  }

  const stage = mindmapRoot.querySelector<HTMLElement>(".mindmap-stage");
  if (stage) {
    scheduleStageRedraw(stage);
  }
}

/**
 * Filtra visualmente os nós de um Mapa Mental por `data-kind` (`"all"` mostra todos;
 * qualquer outro valor mantém visíveis os nós com `data-kind="all"` ou `data-kind === filterKind`).
 */
export function filterMindMapNodes(mindmapRoot: Element, filterKind: string): void {
  const cleanFilter = (filterKind || "all").trim();

  const chips = mindmapRoot.querySelectorAll<HTMLElement>(".mindmap-filter-chip[data-filter], .filter-chip[data-filter]");
  chips.forEach((chip) => {
    const isPressed = (chip.getAttribute("data-filter") || "").trim() === cleanFilter;
    chip.setAttribute("aria-pressed", String(isPressed));
  });

  const nodes = mindmapRoot.querySelectorAll<HTMLElement>(".mindmap-node[data-node], .map-node-group[data-node]");
  let selectedStillVisible = false;
  let firstVisibleNodeId: string | null = null;

  nodes.forEach((el) => {
    const nodeKind = (el.getAttribute("data-kind") || "all").trim();
    const shouldShow = cleanFilter === "all" || nodeKind === "all" || nodeKind === cleanFilter;
    el.classList.toggle("is-dimmed", !shouldShow);

    const id = (el.getAttribute("data-node") || "").trim();
    if (shouldShow && nodeKind !== "all" && !firstVisibleNodeId && id) {
      firstVisibleNodeId = id;
    }
    if (shouldShow && el.getAttribute("aria-selected") === "true" && (cleanFilter === "all" || nodeKind === cleanFilter)) {
      selectedStillVisible = true;
    }
  });

  // Se o filtro ocultou o nó atualmente inspecionado, seleciona automaticamente o primeiro nó pertinente ao filtro
  if (!selectedStillVisible && firstVisibleNodeId) {
    selectMindMapNode(mindmapRoot, firstVisibleNodeId);
    return;
  }

  const stage = mindmapRoot.querySelector<HTMLElement>(".mindmap-stage");
  if (stage) {
    scheduleStageRedraw(stage);
  }
}

/**
 * Navega suavemente até o título `<h2>`/`<h3>`/`<h4>` correspondente no container do artigo,
 * compensando o header fixo e aplicando o flash de destaque `.toc-target-highlight`.
 */
export function jumpToArticleHeadingFromMindMap(
  articleContainer: HTMLElement,
  rawHrefOrTarget: string
): boolean {
  if (typeof window === "undefined" || !articleContainer) return false;

  const cleaned = rawHrefOrTarget.replace(/^#/, "").trim();
  if (!cleaned) return false;

  let targetEl: HTMLElement | null = document.getElementById(cleaned);

  if (!targetEl) {
    const token = normalizeSlugToken(cleaned.replace(/^sec-/, ""));
    if (token) {
      const headings = Array.from(articleContainer.querySelectorAll<HTMLElement>("h2, h3, h4"));
      targetEl =
        headings.find((h) => normalizeSlugToken(h.id || "").includes(token)) ||
        headings.find((h) => normalizeSlugToken(h.textContent || "").includes(token)) ||
        null;
    }
  }

  if (!targetEl) return false;

  const stickyHeader = document.querySelector("header");
  const headerHeight = stickyHeader ? stickyHeader.getBoundingClientRect().height : 88;
  const offset = Math.ceil(headerHeight) + 20;

  const focusModal = articleContainer.closest(".fixed.inset-0.overflow-y-auto") as HTMLElement | null;
  const prefersReducedMotion =
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  if (focusModal) {
    const modalRect = focusModal.getBoundingClientRect();
    const targetTop = Math.max(
      0,
      Math.round(targetEl.getBoundingClientRect().top - modalRect.top + focusModal.scrollTop - 72)
    );
    focusModal.scrollTo({
      top: targetTop,
      behavior: prefersReducedMotion ? "auto" : "smooth",
    });
  } else {
    const currentScrollTop =
      window.scrollY ||
      window.pageYOffset ||
      document.documentElement.scrollTop ||
      document.body.scrollTop ||
      0;
    const targetTop = Math.max(0, Math.round(targetEl.getBoundingClientRect().top + currentScrollTop - offset));
    window.scrollTo({
      top: targetTop,
      behavior: prefersReducedMotion ? "auto" : "smooth",
    });
  }

  targetEl.classList.remove("toc-target-highlight");
  void targetEl.offsetWidth;
  targetEl.classList.add("toc-target-highlight");
  window.setTimeout(() => {
    targetEl?.classList.remove("toc-target-highlight");
  }, 1600);

  return true;
}

/**
 * Inicializa todos os blocos `.mindmap-card` / `.mindmap-workspace` dentro de um container DOM:
 * - Garante estado inicial consistente (`aria-selected`, `tabindex`, `role="button"`, painel ativo).
 * - Desenha as curvas Bézier SVG e registra `ResizeObserver` para responsividade contínua.
 */
export function hydrateMindMapsInContainer(container: HTMLElement): void {
  if (!container || typeof document === "undefined") return;

  const roots = Array.from(container.querySelectorAll<HTMLElement>(".mindmap-card, .mindmap-workspace")).filter(
    (el) => !(el.classList.contains("mindmap-workspace") && el.closest(".mindmap-card"))
  );

  if (roots.length === 0) return;

  roots.forEach((root) => {
    const nodes = Array.from(root.querySelectorAll<HTMLElement>(".mindmap-node[data-node], .map-node-group[data-node]"));
    if (nodes.length === 0) return;

    const isAlreadyHydrated = root.getAttribute("data-mindmap-hydrated") === "true";

    let selectedId = "";
    nodes.forEach((node) => {
      if (node.tagName.toLowerCase() !== "button") {
        if (!node.hasAttribute("role")) node.setAttribute("role", "button");
        if (!node.hasAttribute("tabindex")) node.setAttribute("tabindex", "0");
      }
      if (isAlreadyHydrated && node.getAttribute("aria-selected") === "true" && !selectedId) {
        selectedId = (node.getAttribute("data-node") || "").trim();
      }
    });

    if (!selectedId) {
      if (!isAlreadyHydrated) {
        // Na carga inicial, seleciona sempre o nó raiz (pai de todos os demais)
        const rootNode =
          nodes.find((node) => node.classList.contains("mindmap-node--root")) ||
          nodes.find((node) => !(node.getAttribute("data-parent") || "").trim()) ||
          nodes[0];
        selectedId = (rootNode?.getAttribute("data-node") || "").trim();
        root.setAttribute("data-mindmap-hydrated", "true");
      } else {
        const activePanel = root.querySelector<HTMLElement>(".mindmap-detail-item.active[data-node-panel]");
        selectedId =
          (activePanel?.getAttribute("data-node-panel") || "").trim() ||
          (nodes[0]?.getAttribute("data-node") || "").trim();
      }
    }

    if (selectedId) {
      selectMindMapNode(root, selectedId);
    }

    const stages = Array.from(root.querySelectorAll<HTMLElement>(".mindmap-stage"));
    stages.forEach((stage) => {
      drawMindMapEdgesInStage(stage);
      scheduleStageRedraw(stage);

      if (typeof ResizeObserver !== "undefined" && !stageObserverMap.has(stage)) {
        const observer = new ResizeObserver(() => {
          scheduleStageRedraw(stage);
        });
        observer.observe(stage);
        const tree = stage.querySelector<HTMLElement>(".mindmap-tree");
        if (tree) observer.observe(tree);
        stageObserverMap.set(stage, observer);
      }
    });
  });
}

/**
 * Processa cliques delegados para qualquer Mapa Mental dentro de um container de artigo ou preview.
 * Retorna `true` se o evento foi tratado pelo Mapa Mental.
 */
export function handleDelegatedMindMapClick(event: MouseEvent, articleContainer: HTMLElement): boolean {
  const target = event.target as HTMLElement | null;
  if (!target) return false;

  const filterChip = target.closest<HTMLElement>(".mindmap-filter-chip[data-filter], .filter-chip[data-filter]");
  if (filterChip) {
    const root = filterChip.closest(".mindmap-card, .mindmap-workspace");
    if (root) {
      event.preventDefault();
      filterMindMapNodes(root, filterChip.getAttribute("data-filter") || "all");
      return true;
    }
  }

  const nodeEl = target.closest<HTMLElement>(".mindmap-node[data-node], .map-node-group[data-node]");
  if (nodeEl) {
    const root = nodeEl.closest(".mindmap-card, .mindmap-workspace");
    if (root) {
      event.preventDefault();
      const nodeId = nodeEl.getAttribute("data-node") || "";
      if (nodeId) {
        selectMindMapNode(root, nodeId);
      }
      return true;
    }
  }

  const jumpBtn = target.closest<HTMLElement>(".mindmap-jump-btn");
  if (jumpBtn) {
    const targetRef =
      jumpBtn.getAttribute("data-target") ||
      jumpBtn.getAttribute("href") ||
      "";
    if (targetRef) {
      event.preventDefault();
      jumpToArticleHeadingFromMindMap(articleContainer, targetRef);
      return true;
    }
  }

  return false;
}

/**
 * Processa navegação por teclado (`Enter` e `Espaço`) em nós não-button (`div[role="button"]` ou `<g>`) do Mapa Mental.
 */
export function handleDelegatedMindMapKeyDown(event: KeyboardEvent): boolean {
  if (event.key !== "Enter" && event.key !== " ") return false;
  const target = event.target as HTMLElement | null;
  if (!target) return false;

  const nodeEl = target.closest<HTMLElement>(".mindmap-node[data-node], .map-node-group[data-node]");
  if (!nodeEl) return false;

  // Para <button> nativo, o navegador já dispara o evento `click` automaticamente
  if (nodeEl.tagName.toLowerCase() === "button") return false;

  const root = nodeEl.closest(".mindmap-card, .mindmap-workspace");
  if (!root) return false;

  event.preventDefault();
  const nodeId = nodeEl.getAttribute("data-node") || "";
  if (nodeId) {
    selectMindMapNode(root, nodeId);
  }
  return true;
}

/**
 * Remove camadas `<svg data-mindmap-generated="true">` geradas em runtime antes de salvar HTML editado,
 * mantendo o `content_html` no banco 100% enxuto e declarativo.
 */
export function stripGeneratedMindMapSvg(html: string): string {
  if (!html) return html;
  return html
    .replace(/<svg\b[^>]*\bdata-mindmap-generated=["']true["'][^>]*>[\s\S]*?<\/svg>/gi, "")
    .replace(/\s+data-mindmap-hydrated=["']true["']/gi, "");
}
