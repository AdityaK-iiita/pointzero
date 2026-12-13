import React, { useMemo } from 'react';
import { CutoverTask, PlanEvaluationResult } from '../types';

interface Props {
  tasks: CutoverTask[];
  evaluation: PlanEvaluationResult;
  selectedKey: string | null;
  onSelectTask: (key: string) => void;
}

interface NodePos {
  task: CutoverTask;
  x: number;
  y: number;
  w: number;
  h: number;
}

const NODE_W = 210;
const NODE_H = 82;
const COL_GAP = 64;
const ROW_GAP = 26;
const PAD_X = 28;
const PAD_Y = 46;

export const TopologicalDag: React.FC<Props> = ({
  tasks,
  evaluation,
  selectedKey,
  onSelectTask,
}) => {
  const { nodes, edges, rollbackEdges, width, height, dividerY, cycleNodeSet } =
    useMemo(() => {
      const forward = tasks.filter((t) => t.phase !== 'ROLLBACK');
      const rollback = tasks.filter((t) => t.phase === 'ROLLBACK');
      const rcpsIntervals = evaluation.rcps?.intervals ?? {};
      const rbIntervals = evaluation.rollback?.rollbackIntervals ?? {};

      const phaseOrder: Record<string, number> = {
        PREFLIGHT: 0,
        CUTOVER: 1,
        VALIDATE: 2,
        GO_LIVE: 3,
        POST_LIVE: 4,
      };

      const colMap = new Map<number, CutoverTask[]>();
      for (const t of forward) {
        const depth = rcpsIntervals[t.key]?.topologicalDepth ?? phaseOrder[t.phase] ?? 0;
        const list = colMap.get(depth) ?? [];
        list.push(t);
        colMap.set(depth, list);
      }

      const sortedCols = [...colMap.keys()].sort((a, b) => a - b);
      const posMap = new Map<string, NodePos>();
      let maxForwardY = PAD_Y + NODE_H;

      sortedCols.forEach((col, colIdx) => {
        const colTasks = (colMap.get(col) ?? []).sort((a, b) =>
          a.key.localeCompare(b.key)
        );
        colTasks.forEach((t, rowIdx) => {
          const x = PAD_X + colIdx * (NODE_W + COL_GAP);
          const y = PAD_Y + rowIdx * (NODE_H + ROW_GAP);
          posMap.set(t.key, { task: t, x, y, w: NODE_W, h: NODE_H });
          maxForwardY = Math.max(maxForwardY, y + NODE_H);
        });
      });

      const divY = maxForwardY + 34;
      const rbStartY = divY + 38;
      const sortedRollback = [...rollback].sort((a, b) => {
        const da = rbIntervals[a.key]?.topologicalDepth ?? a.predecessors.length;
        const db = rbIntervals[b.key]?.topologicalDepth ?? b.predecessors.length;
        if (da !== db) return da - db;
        return a.key.localeCompare(b.key);
      });

      sortedRollback.forEach((t, idx) => {
        const x = PAD_X + idx * (NODE_W + COL_GAP);
        posMap.set(t.key, { task: t, x, y: rbStartY, w: NODE_W, h: NODE_H });
      });

      const allNodes = [...posMap.values()];
      const maxX = allNodes.reduce((m, n) => Math.max(m, n.x + n.w), 640);
      const maxY = allNodes.reduce((m, n) => Math.max(m, n.y + n.h), divY + 120);

      const cyclePairs = new Set<string>();
      const cycleSet = new Set<string>(evaluation.cyclePath ?? []);
      const cp = evaluation.cyclePath ?? [];
      for (let i = 0; i < cp.length - 1; i++) {
        cyclePairs.add(`${cp[i]}->${cp[i + 1]}`);
      }

      const blocksEdges: Array<{
        from: NodePos;
        to: NodePos;
        isCritical: boolean;
        isCycle: boolean;
      }> = [];
      const criticalSet = new Set(evaluation.rcps?.criticalPathKeys ?? []);

      for (const node of allNodes) {
        for (const predKey of node.task.predecessors) {
          const fromPos = posMap.get(predKey);
          if (fromPos) {
            const isCycle =
              cyclePairs.has(`${fromPos.task.key}->${node.task.key}`) ||
              (cycleSet.has(fromPos.task.key) &&
                cycleSet.has(node.task.key) &&
                fromPos.x >= node.x);
            blocksEdges.push({
              from: fromPos,
              to: node,
              isCritical:
                !isCycle &&
                criticalSet.has(fromPos.task.key) &&
                criticalSet.has(node.task.key),
              isCycle,
            });
          }
        }
      }

      const rbLinks: Array<{ from: NodePos; to: NodePos }> = [];
      if (selectedKey && posMap.has(selectedKey)) {
        const selNode = posMap.get(selectedKey)!;
        for (const rk of selNode.task.rollbackKeys) {
          const target = posMap.get(rk);
          if (target) rbLinks.push({ from: selNode, to: target });
        }
      }

      return {
        nodes: allNodes,
        edges: blocksEdges,
        rollbackEdges: rbLinks,
        width: maxX + PAD_X,
        height: maxY + 32,
        dividerY: divY,
        cycleNodeSet: cycleSet,
      };
    }, [tasks, evaluation, selectedKey]);

  const conflictKeys = new Set(evaluation.resourceConflicts.map((c) => c.delayedTaskKey));
  const activeRollbackSet = new Set(evaluation.rollback?.activeRollbackKeys ?? []);
  const criticalSet = new Set(evaluation.rcps?.criticalPathKeys ?? []);

  return (
    <div className="pz-dag-shell">
      <div className="pz-dag-legend">
        <span><i className="dot dot-crit" /> Critical Path</span>
        <span><i className="dot dot-conflict" /> Resource Bottleneck</span>
        <span><i className="dot dot-irrev" /> Irreversible / Cycle Error</span>
        <span><i className="dot dot-rb" /> Active Rollback Scope</span>
        <span className="pz-muted">Click any node to inspect, transition, or log slip</span>
      </div>

      <div className="pz-dag-scroll">
        <svg width={width} height={height} className="pz-dag-svg">
          <defs>
            <marker id="arrow-std" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M 0 1 L 10 5 L 0 9 z" fill="#8993A4" />
            </marker>
            <marker id="arrow-crit" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M 0 1 L 10 5 L 0 9 z" fill="#0C66E4" />
            </marker>
            <marker id="arrow-cycle" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
              <path d="M 0 1 L 10 5 L 0 9 z" fill="#AE2E24" />
            </marker>
            <marker id="arrow-rb" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M 0 1 L 10 5 L 0 9 z" fill="#D97706" />
            </marker>
          </defs>

          <line
            x1={16}
            y1={dividerY}
            x2={width - 16}
            y2={dividerY}
            stroke="#DFE1E6"
            strokeDasharray="6 4"
            strokeWidth={1.5}
          />
          <text x={24} y={dividerY + 20} className="pz-swimlane-label">
            ROLLBACK &amp; COMPENSATION DAG (DYNAMICALLY ACTIVATED BY IN-PROGRESS / DONE FORWARD TASKS)
          </text>

          {edges.map((e, idx) => {
            const isBackEdge = e.from.x >= e.to.x;
            let path: string;
            if (isBackEdge) {
              // Loop cleanly above nodes so backward cycle links stand out visually
              const x1 = e.from.x + e.from.w / 2;
              const y1 = e.from.y;
              const x2 = e.to.x + e.to.w / 2;
              const y2 = e.to.y;
              const archY = Math.max(8, Math.min(y1, y2) - 34);
              path = `M ${x1} ${y1} C ${x1} ${archY}, ${x2} ${archY}, ${x2} ${y2}`;
            } else {
              const x1 = e.from.x + e.from.w;
              const y1 = e.from.y + e.from.h / 2;
              const x2 = e.to.x;
              const y2 = e.to.y + e.to.h / 2;
              const cx = (x1 + x2) / 2;
              path = `M ${x1} ${y1} C ${cx} ${y1}, ${cx} ${y2}, ${x2} ${y2}`;
            }

            return (
              <path
                key={idx}
                d={path}
                fill="none"
                stroke={e.isCycle ? '#AE2E24' : e.isCritical ? '#0C66E4' : '#B3BAC5'}
                strokeWidth={e.isCycle ? 2.8 : e.isCritical ? 2.4 : 1.5}
                strokeDasharray={e.isCycle ? '6 4' : undefined}
                markerEnd={
                  e.isCycle
                    ? 'url(#arrow-cycle)'
                    : e.isCritical
                      ? 'url(#arrow-crit)'
                      : 'url(#arrow-std)'
                }
              />
            );
          })}

          {rollbackEdges.map((e, idx) => {
            const x1 = e.from.x + e.from.w / 2;
            const y1 = e.from.y + e.from.h;
            const x2 = e.to.x + e.to.w / 2;
            const y2 = e.to.y;
            const cy = (y1 + y2) / 2;
            return (
              <path
                key={`rb-${idx}`}
                d={`M ${x1} ${y1} C ${x1} ${cy}, ${x2} ${cy}, ${x2} ${y2}`}
                fill="none"
                stroke="#D97706"
                strokeWidth={2}
                strokeDasharray="5 4"
                markerEnd="url(#arrow-rb)"
              />
            );
          })}

          {nodes.map((n) => {
            const t = n.task;
            const isSelected = selectedKey === t.key;
            const isInCycle = cycleNodeSet.has(t.key);
            const isConflict = conflictKeys.has(t.key);
            const isIrrev = t.reversibility === 'IRREVERSIBLE';
            const isActiveRb = activeRollbackSet.has(t.key);
            const isCrit = criticalSet.has(t.key);
            const iv =
              t.phase === 'ROLLBACK'
                ? evaluation.rollback?.rollbackIntervals[t.key]
                : evaluation.rcps?.intervals[t.key];

            let stroke = '#DFE1E6';
            let strokeWidth = 1.5;
            let fill = '#FFFFFF';

            if (t.status === 'DONE') fill = '#EEFBF3';
            else if (t.status === 'IN_PROGRESS') fill = '#E9F2FF';
            if (isActiveRb) fill = '#FFFBEB';
            if (isInCycle) fill = '#FFF5F5';

            if (isInCycle || isIrrev) {
              stroke = '#AE2E24';
              strokeWidth = 2.4;
            } else if (isConflict) {
              stroke = '#E56910';
              strokeWidth = 2.4;
            } else if (isCrit) {
              stroke = '#0C66E4';
              strokeWidth = 2;
            } else if (isActiveRb) {
              stroke = '#D97706';
              strokeWidth = 2;
            }
            if (isSelected) strokeWidth = 3;

            const shortSummary =
              t.summary.length > 29 ? `${t.summary.slice(0, 28)}…` : t.summary;

            return (
              <g
                key={t.key}
                transform={`translate(${n.x}, ${n.y})`}
                className="pz-dag-node"
                onClick={() => onSelectTask(t.key)}
              >
                <rect
                  width={n.w}
                  height={n.h}
                  rx={8}
                  fill={fill}
                  stroke={stroke}
                  strokeWidth={strokeWidth}
                />
                <text x={10} y={19} className="pz-node-key">
                  {t.key}
                </text>
                <text x={n.w - 10} y={19} textAnchor="end" className="pz-node-status">
                  {isInCycle ? 'CYCLE' : t.status}
                </text>
                <text x={10} y={39} className="pz-node-title">
                  {shortSummary}
                </text>
                <text x={10} y={58} className="pz-node-meta">
                  {t.ownerName ?? 'Unassigned'} · {t.plannedMinutes + (t.reportedSlipMin ?? 0)}m
                  {t.reportedSlipMin ? ` (+${t.reportedSlipMin}m)` : ''}
                </text>
                <text x={10} y={74} className="pz-node-window">
                  {iv ? `t=${iv.start}→${iv.end}m` : t.phase}
                  {t.consumesRto ? ' · RTO' : ''}
                  {isIrrev ? ' · IRREVERSIBLE' : ''}
                  {isConflict ? ' · WAIT' : ''}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
};