"use client";

import React, { useEffect, useRef, useState } from "react";
import { drawMindMapEdgesInStage } from "@/lib/mindmapHelper";

export type MindMapNodeVariant = "default" | "root" | "volitivo" | "lei" | "alert" | "dica";
export type MindMapBadgeVariant = "concept" | "lei" | "dica" | "alert";

export interface MindMapFilterItem {
  id: string;
  label: string;
}

export interface MindMapNodeItem {
  id: string;
  parentId?: string;
  title: string;
  subtitle?: string;
  kind?: string;
  variant?: MindMapNodeVariant;
  column: number; // 0 = raiz, 1 = troncos, 2 = sub-ramos
  groupLabel?: string;
  badge: string;
  badgeVariant?: MindMapBadgeVariant;
  description: string;
  example?: string;
  alert?: string;
  jumpHref?: string;
  jumpLabel?: string;
}

export interface MindMapWorkspaceProps {
  badge?: string;
  subtitle?: string;
  filters?: MindMapFilterItem[];
  nodes: MindMapNodeItem[];
  defaultSelectedId?: string;
  className?: string;
}

export function MindMapWorkspace({
  badge = "🗺️ MAPA MENTAL INTERATIVO",
  subtitle = "Clique em qualquer nó para inspecionar",
  filters = [],
  nodes,
  defaultSelectedId,
  className = "",
}: MindMapWorkspaceProps) {
  const stageRef = useRef<HTMLDivElement>(null);
  const initialId =
    defaultSelectedId ||
    nodes.find((n) => n.variant === "root")?.id ||
    nodes.find((n) => !n.parentId || n.column === 0)?.id ||
    nodes[0]?.id ||
    "";

  const [selectedId, setSelectedId] = useState<string>(initialId);
  const [activeFilter, setActiveFilter] = useState<string>("all");

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    drawMindMapEdgesInStage(stage);

    if (typeof ResizeObserver === "undefined") return;
    const obs = new ResizeObserver(() => drawMindMapEdgesInStage(stage));
    obs.observe(stage);
    return () => obs.disconnect();
  }, [nodes, selectedId, activeFilter]);

  const columns = Array.from(new Set(nodes.map((n) => n.column))).sort((a, b) => a - b);

  const renderNodeButton = (node: MindMapNodeItem) => {
    const nodeKind = node.kind || "all";
    const isVisible = activeFilter === "all" || nodeKind === "all" || nodeKind === activeFilter;
    const isSelected = selectedId === node.id;
    const variantClass =
      node.variant === "root"
        ? "mindmap-node--root"
        : node.variant === "volitivo" || node.variant === "lei"
        ? "mindmap-node--volitivo"
        : node.variant === "alert"
        ? "mindmap-node--alert"
        : node.variant === "dica"
        ? "mindmap-node--dica"
        : "";

    return (
      <div
        key={node.id}
        role="button"
        tabIndex={0}
        aria-pressed={isSelected}
        data-node={node.id}
        data-parent={node.parentId || undefined}
        data-kind={nodeKind}
        onClick={() => setSelectedId(node.id)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            setSelectedId(node.id);
          }
        }}
        className={`mindmap-node ${variantClass} ${isSelected ? "is-selected" : ""} ${
          !isVisible ? "is-dimmed" : ""
        }`}
      >
        <strong className="mindmap-node-title">{node.title}</strong>
        {node.subtitle && <span className="mindmap-node-sub">{node.subtitle}</span>}
      </div>
    );
  };

  return (
    <section className={`mindmap-card ${className}`} aria-label={badge}>
      <div className="mindmap-header">
        <div className="mindmap-header-left">
          <span className="mindmap-badge">{badge}</span>
          {subtitle && <span className="mindmap-subtitle">{subtitle}</span>}
        </div>
      </div>

      {filters.length > 0 && (
        <div className="mindmap-toolbar" role="group" aria-label="Filtrar classificação do mapa mental">
          <span className="mindmap-toolbar-label">Filtrar classificação:</span>
          <div className="mindmap-filter-row">
            {filters.map((f) => (
              <button
                key={f.id}
                type="button"
                className="mindmap-filter-chip"
                data-filter={f.id}
                aria-pressed={activeFilter === f.id}
                onClick={() => setActiveFilter(f.id)}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="mindmap-workspace">
        <div className="mindmap-canvas-wrap">
          <div className="mindmap-stage" ref={stageRef}>
            <div className="mindmap-tree">
              {columns.map((colIdx) => {
                const colNodes = nodes.filter((n) => n.column === colIdx);
                const grouped = new Map<string, MindMapNodeItem[]>();
                const ungrouped: MindMapNodeItem[] = [];

                colNodes.forEach((n) => {
                  if (n.groupLabel) {
                    const list = grouped.get(n.groupLabel) || [];
                    list.push(n);
                    grouped.set(n.groupLabel, list);
                  } else {
                    ungrouped.push(n);
                  }
                });

                return (
                  <div className="mindmap-col" key={colIdx}>
                    {Array.from(grouped.entries()).map(([groupName, groupItems]) => (
                      <div className="mindmap-group-box" key={groupName}>
                        <span className="mindmap-group-label">{groupName}</span>
                        {groupItems.map(renderNodeButton)}
                      </div>
                    ))}
                    {ungrouped.map(renderNodeButton)}
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        <aside className="mindmap-detail-panel" aria-live="polite">
          {nodes.map((node) => {
            const isActive = node.id === selectedId;
            const badgeClass =
              node.badgeVariant === "lei"
                ? "mindmap-detail-badge--lei"
                : node.badgeVariant === "dica"
                ? "mindmap-detail-badge--dica"
                : node.badgeVariant === "alert"
                ? "mindmap-detail-badge--alert"
                : "";

            return (
              <div
                key={node.id}
                data-node-panel={node.id}
                className={`mindmap-detail-item ${isActive ? "active" : ""}`}
              >
                <span className={`mindmap-detail-badge ${badgeClass}`}>{node.badge}</span>
                <h4 className="mindmap-detail-title">{node.title}</h4>
                <p className="mindmap-detail-desc">{node.description}</p>
                {node.example && (
                  <div className="mindmap-detail-example">
                    <strong>💡 Exemplo prático:</strong> {node.example}
                  </div>
                )}
                {node.alert && (
                  <div className="mindmap-detail-alert">
                    <strong>⚠️ Ponto crítico:</strong> {node.alert}
                  </div>
                )}
                {node.jumpHref && (
                  <a href={node.jumpHref} className="mindmap-jump-btn">
                    {node.jumpLabel || "Explorar seção no artigo ➔"}
                  </a>
                )}
              </div>
            );
          })}
        </aside>
      </div>
    </section>
  );
}
