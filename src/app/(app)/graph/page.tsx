"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import Link from "next/link";

// --- Types ---

interface Person {
  id: string;
  name: string;
  email: string | null;
  organization: string | null;
  role: string | null;
  interactionCount: number | null;
  firstSeen: string;
  lastSeen: string;
  identities: Array<{ channel: string; identifier: string; displayName: string | null }>;
  taskCount: number;
}

interface Topic {
  id: string;
  label: string;
  messageCount: number | null;
  status: string | null;
  firstSeen: string;
  lastActive: string;
}

interface Commitment {
  id: string;
  description: string;
  direction: string;
  status: string | null;
  dueDate: string | null;
  verbatimQuote: string | null;
  ownerName: string | null;
  assigneeName: string | null;
}

interface PersonTopicEdge {
  personId: string;
  topicId: string;
  role: string | null;
  messageCount: number | null;
}

interface InteractionEdge {
  personAId: string;
  personBId: string;
  channel: string;
  count: number;
}

interface GraphData {
  nodes: { people: Person[]; topics: Topic[]; commitments: Commitment[] };
  edges: { personTopics: PersonTopicEdge[]; personInteractions: InteractionEdge[] };
  stats: {
    totalMessages: number;
    totalTasks: number;
    noiseFiltered: number;
    totalPeople: number;
    totalTopics: number;
    totalCommitments: number;
    signalToNoiseRatio: string;
  };
}

// --- Force simulation node ---

interface SimNode {
  id: string;
  label: string;
  type: "person" | "topic" | "commitment";
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  color: string;
  borderColor: string;
  meta?: string;
  weight: number;
}

interface SimEdge {
  source: string;
  target: string;
  label?: string;
  strength: number;
}

// --- Force-directed graph component ---

function ForceGraph({
  nodes: inputNodes,
  edges: inputEdges,
  width,
  height,
}: {
  nodes: SimNode[];
  edges: SimEdge[];
  width: number;
  height: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const nodesRef = useRef<SimNode[]>([]);
  const edgesRef = useRef<SimEdge[]>([]);
  const hoveredRef = useRef<SimNode | null>(null);
  const dragRef = useRef<{ node: SimNode; offsetX: number; offsetY: number } | null>(null);
  const animRef = useRef<number>(0);

  // Initialize nodes with positions
  useEffect(() => {
    const cx = width / 2;
    const cy = height / 2;

    nodesRef.current = inputNodes.map((n, i) => ({
      ...n,
      x: cx + (Math.cos((i / inputNodes.length) * Math.PI * 2) * Math.min(width, height) * 0.3) + (Math.random() - 0.5) * 40,
      y: cy + (Math.sin((i / inputNodes.length) * Math.PI * 2) * Math.min(width, height) * 0.3) + (Math.random() - 0.5) * 40,
      vx: 0,
      vy: 0,
    }));
    edgesRef.current = inputEdges;
  }, [inputNodes, inputEdges, width, height]);

  const simulate = useCallback(() => {
    const nodes = nodesRef.current;
    const edges = edgesRef.current;
    const cx = width / 2;
    const cy = height / 2;

    // Forces
    for (let i = 0; i < nodes.length; i++) {
      const a = nodes[i];

      // Center gravity
      a.vx += (cx - a.x) * 0.001;
      a.vy += (cy - a.y) * 0.001;

      // Repulsion between all nodes
      for (let j = i + 1; j < nodes.length; j++) {
        const b = nodes[j];
        const dx = a.x - b.x;
        const dy = a.y - b.y;
        const dist = Math.sqrt(dx * dx + dy * dy) || 1;
        const minDist = (a.radius + b.radius) * 3;

        if (dist < minDist) {
          const force = ((minDist - dist) / dist) * 0.05;
          a.vx += dx * force;
          a.vy += dy * force;
          b.vx -= dx * force;
          b.vy -= dy * force;
        }
      }
    }

    // Spring attraction along edges
    for (const edge of edges) {
      const source = nodes.find((n) => n.id === edge.source);
      const target = nodes.find((n) => n.id === edge.target);
      if (!source || !target) continue;

      const dx = target.x - source.x;
      const dy = target.y - source.y;
      const dist = Math.sqrt(dx * dx + dy * dy) || 1;
      const idealDist = 120;
      const force = (dist - idealDist) * 0.003 * edge.strength;

      source.vx += (dx / dist) * force;
      source.vy += (dy / dist) * force;
      target.vx -= (dx / dist) * force;
      target.vy -= (dy / dist) * force;
    }

    // Apply velocity with damping
    for (const node of nodes) {
      if (dragRef.current?.node.id === node.id) continue;
      node.vx *= 0.85;
      node.vy *= 0.85;
      node.x += node.vx;
      node.y += node.vy;

      // Bounds
      node.x = Math.max(node.radius + 10, Math.min(width - node.radius - 10, node.x));
      node.y = Math.max(node.radius + 10, Math.min(height - node.radius - 10, node.y));
    }
  }, [width, height]);

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const nodes = nodesRef.current;
    const edges = edgesRef.current;
    const hovered = hoveredRef.current;
    const dpr = window.devicePixelRatio || 1;

    canvas.width = width * dpr;
    canvas.height = height * dpr;
    ctx.scale(dpr, dpr);

    // Clear
    ctx.fillStyle = "#f9fafb";
    ctx.fillRect(0, 0, width, height);

    // Draw edges
    for (const edge of edges) {
      const source = nodes.find((n) => n.id === edge.source);
      const target = nodes.find((n) => n.id === edge.target);
      if (!source || !target) continue;

      const isHighlighted = hovered && (hovered.id === source.id || hovered.id === target.id);

      ctx.beginPath();
      ctx.moveTo(source.x, source.y);
      ctx.lineTo(target.x, target.y);
      ctx.strokeStyle = isHighlighted ? "#6366f1" : "#e5e7eb";
      ctx.lineWidth = isHighlighted ? 2 : 1;
      ctx.stroke();

      // Edge label at midpoint
      if (edge.label && isHighlighted) {
        const mx = (source.x + target.x) / 2;
        const my = (source.y + target.y) / 2;
        ctx.font = "10px system-ui";
        ctx.fillStyle = "#6366f1";
        ctx.textAlign = "center";
        ctx.fillText(edge.label, mx, my - 4);
      }
    }

    // Draw nodes
    for (const node of nodes) {
      const isHovered = hovered?.id === node.id;
      const isConnected = hovered && edges.some(
        (e) => (e.source === hovered.id && e.target === node.id) ||
               (e.target === hovered.id && e.source === node.id)
      );
      const dimmed = hovered && !isHovered && !isConnected;

      // Shadow
      if (isHovered) {
        ctx.shadowColor = "rgba(0,0,0,0.15)";
        ctx.shadowBlur = 12;
        ctx.shadowOffsetX = 0;
        ctx.shadowOffsetY = 2;
      }

      // Circle
      ctx.beginPath();
      ctx.arc(node.x, node.y, node.radius, 0, Math.PI * 2);
      ctx.fillStyle = dimmed ? `${node.color}40` : node.color;
      ctx.fill();
      ctx.strokeStyle = isHovered ? "#1f2937" : dimmed ? `${node.borderColor}40` : node.borderColor;
      ctx.lineWidth = isHovered ? 2.5 : 1.5;
      ctx.stroke();

      ctx.shadowColor = "transparent";
      ctx.shadowBlur = 0;

      // Icon/letter inside
      ctx.font = `bold ${node.radius * 0.8}px system-ui`;
      ctx.fillStyle = dimmed ? `${node.borderColor}40` : node.borderColor;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(
        node.type === "topic" ? "#" : node.type === "commitment" ? "!" : node.label.charAt(0).toUpperCase(),
        node.x,
        node.y
      );

      // Label below
      ctx.font = `${isHovered ? "600" : "400"} 11px system-ui`;
      ctx.fillStyle = dimmed ? "#d1d5db" : "#374151";
      ctx.textAlign = "center";
      ctx.textBaseline = "top";

      const label = node.label.length > 18 ? node.label.slice(0, 16) + "..." : node.label;
      ctx.fillText(label, node.x, node.y + node.radius + 4);

      // Meta on hover
      if (isHovered && node.meta) {
        ctx.font = "10px system-ui";
        ctx.fillStyle = "#6b7280";
        ctx.fillText(node.meta, node.x, node.y + node.radius + 18);
      }
    }

    // Legend
    const legendItems = [
      { color: "#f3e8ff", border: "#7c3aed", label: "Person" },
      { color: "#fef3c7", border: "#d97706", label: "Topic" },
      { color: "#dbeafe", border: "#2563eb", label: "Commitment" },
    ];
    ctx.font = "11px system-ui";
    legendItems.forEach((item, i) => {
      const lx = 16;
      const ly = height - 60 + i * 20;
      ctx.beginPath();
      ctx.arc(lx, ly, 6, 0, Math.PI * 2);
      ctx.fillStyle = item.color;
      ctx.fill();
      ctx.strokeStyle = item.border;
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.fillStyle = "#6b7280";
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(item.label, lx + 12, ly);
    });
  }, [width, height]);

  // Animation loop
  useEffect(() => {
    let running = true;
    const loop = () => {
      if (!running) return;
      simulate();
      draw();
      animRef.current = requestAnimationFrame(loop);
    };
    loop();
    return () => {
      running = false;
      cancelAnimationFrame(animRef.current);
    };
  }, [simulate, draw]);

  // Mouse interactions
  const getNodeAt = (x: number, y: number): SimNode | null => {
    for (const node of nodesRef.current) {
      const dx = node.x - x;
      const dy = node.y - y;
      if (dx * dx + dy * dy < node.radius * node.radius * 1.5) return node;
    }
    return null;
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return;
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;

    if (dragRef.current) {
      dragRef.current.node.x = x - dragRef.current.offsetX;
      dragRef.current.node.y = y - dragRef.current.offsetY;
      dragRef.current.node.vx = 0;
      dragRef.current.node.vy = 0;
      return;
    }

    const node = getNodeAt(x, y);
    hoveredRef.current = node;
    if (canvasRef.current) {
      canvasRef.current.style.cursor = node ? "grab" : "default";
    }
  };

  const handleMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return;
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const node = getNodeAt(x, y);
    if (node) {
      dragRef.current = { node, offsetX: x - node.x, offsetY: y - node.y };
      if (canvasRef.current) canvasRef.current.style.cursor = "grabbing";
    }
  };

  const handleMouseUp = () => {
    dragRef.current = null;
  };

  return (
    <canvas
      ref={canvasRef}
      style={{ width, height }}
      onMouseMove={handleMouseMove}
      onMouseDown={handleMouseDown}
      onMouseUp={handleMouseUp}
      onMouseLeave={() => { hoveredRef.current = null; dragRef.current = null; }}
    />
  );
}

// --- Main page ---

export default function KnowledgeGraphPage() {
  const [data, setData] = useState<GraphData | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<"graph" | "people" | "topics" | "commitments">("graph");

  useEffect(() => {
    fetch("/api/graph")
      .then((r) => r.json())
      .then((d) => { setData(d); setLoading(false); })
      .catch(() => setLoading(false));
  }, []);

  if (loading) {
    return <div className="min-h-screen bg-gray-50 flex items-center justify-center text-gray-400">Loading knowledge graph...</div>;
  }
  if (!data) {
    return <div className="min-h-screen bg-gray-50 flex items-center justify-center text-gray-400">Failed to load</div>;
  }

  const { nodes, edges, stats } = data;

  // Build simulation nodes
  const simNodes: SimNode[] = [
    ...nodes.people.map((p) => ({
      id: p.id,
      label: p.name,
      type: "person" as const,
      x: 0, y: 0, vx: 0, vy: 0,
      radius: Math.max(16, Math.min(30, 14 + (p.taskCount || 0) * 3)),
      color: "#f3e8ff",
      borderColor: "#7c3aed",
      meta: `${p.interactionCount || 0} interactions, ${p.taskCount} tasks`,
      weight: p.taskCount || 1,
    })),
    ...nodes.topics.map((t) => ({
      id: t.id,
      label: t.label,
      type: "topic" as const,
      x: 0, y: 0, vx: 0, vy: 0,
      radius: Math.max(14, Math.min(28, 12 + (t.messageCount || 0) * 2)),
      color: "#fef3c7",
      borderColor: "#d97706",
      meta: `${t.messageCount || 0} messages`,
      weight: t.messageCount || 1,
    })),
    ...nodes.commitments.slice(0, 10).map((c) => ({
      id: c.id,
      label: c.description.slice(0, 20),
      type: "commitment" as const,
      x: 0, y: 0, vx: 0, vy: 0,
      radius: 12,
      color: c.status === "overdue" ? "#fecaca" : "#dbeafe",
      borderColor: c.status === "overdue" ? "#dc2626" : "#2563eb",
      meta: `${c.status || "detected"} — ${c.direction.replace(/_/g, " ")}`,
      weight: 1,
    })),
  ];

  const simEdges: SimEdge[] = [
    ...edges.personTopics.map((e) => ({
      source: e.personId,
      target: e.topicId,
      label: e.role || undefined,
      strength: Math.min(1, (e.messageCount || 1) * 0.3),
    })),
    ...edges.personInteractions.map((e) => ({
      source: e.personAId,
      target: e.personBId,
      label: `${e.channel} (${e.count}x)`,
      strength: Math.min(1, e.count * 0.2),
    })),
  ];

  const hasGraphData = simNodes.length > 0;

  return (
    <div className="min-h-screen bg-gray-50">
      <header className="bg-white border-b border-gray-200">
        <div className="max-w-6xl mx-auto px-4 py-4">
          <div className="flex items-center justify-between">
            <div>
              <Link href="/" className="text-sm text-blue-600 hover:text-blue-700 mb-1 inline-block">&larr; Back to tasks</Link>
              <h1 className="text-xl font-semibold text-gray-900">Knowledge Graph</h1>
              <p className="text-sm text-gray-500">Persistent context — people, topics, commitments, relationships</p>
            </div>
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 py-6 space-y-6">
        {/* Impact Stats */}
        <section className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-7 gap-3">
          {[
            { label: "Processed", value: stats.totalMessages, color: "text-gray-900" },
            { label: "Noise Filtered", value: stats.noiseFiltered, color: "text-red-600" },
            { label: "Signal Rate", value: `${stats.signalToNoiseRatio}%`, color: "text-green-600" },
            { label: "Tasks", value: stats.totalTasks, color: "text-blue-600" },
            { label: "People", value: stats.totalPeople, color: "text-purple-600" },
            { label: "Topics", value: stats.totalTopics, color: "text-amber-600" },
            { label: "Commitments", value: stats.totalCommitments, color: "text-indigo-600" },
          ].map((s) => (
            <div key={s.label} className="bg-white border border-gray-200 rounded-lg p-3 text-center">
              <p className={`text-2xl font-bold ${s.color}`}>{s.value}</p>
              <p className="text-xs text-gray-400 mt-1">{s.label}</p>
            </div>
          ))}
        </section>

        {/* Tabs */}
        <div className="flex gap-2">
          {(["graph", "people", "topics", "commitments"] as const).map((tab) => (
            <button
              key={tab}
              onClick={() => setActiveTab(tab)}
              className={`px-4 py-1.5 text-sm rounded-full border capitalize ${
                activeTab === tab
                  ? "bg-gray-900 text-white border-gray-900"
                  : "bg-white text-gray-600 border-gray-200 hover:bg-gray-50"
              }`}
            >
              {tab === "graph" ? "Visual Graph" : tab}
            </button>
          ))}
        </div>

        {/* Visual Graph Tab */}
        {activeTab === "graph" && (
          <section className="bg-white border border-gray-200 rounded-lg overflow-hidden">
            {!hasGraphData ? (
              <div className="flex items-center justify-center h-[500px] text-gray-400">
                <div className="text-center">
                  <p className="text-lg mb-1">No graph data yet</p>
                  <p className="text-sm">Sync messages to populate the knowledge graph</p>
                </div>
              </div>
            ) : (
              <div>
                <div className="px-4 py-2 border-b border-gray-100 flex items-center justify-between">
                  <p className="text-xs text-gray-400">
                    {simNodes.length} nodes, {simEdges.length} edges &mdash; drag nodes to rearrange, hover for details
                  </p>
                </div>
                <ForceGraph nodes={simNodes} edges={simEdges} width={1100} height={550} />
              </div>
            )}
          </section>
        )}

        {/* People Tab */}
        {activeTab === "people" && (
          <section className="space-y-3">
            {nodes.people.length === 0 ? (
              <p className="text-gray-400 text-center py-12">No people tracked yet</p>
            ) : (
              nodes.people.map((p) => (
                <div key={p.id} className="bg-white border border-gray-200 rounded-lg p-4">
                  <div className="flex items-start justify-between">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-full bg-purple-100 flex items-center justify-center text-purple-700 font-bold text-lg">
                        {p.name.charAt(0).toUpperCase()}
                      </div>
                      <div>
                        <h3 className="font-medium text-gray-900">{p.name}</h3>
                        {p.email && <p className="text-xs text-gray-400">{p.email}</p>}
                        {(p.organization || p.role) && (
                          <p className="text-xs text-gray-500">{p.role}{p.role && p.organization ? " at " : ""}{p.organization}</p>
                        )}
                      </div>
                    </div>
                    <div className="text-right text-xs text-gray-400 space-y-1">
                      <p>{p.interactionCount || 0} interactions</p>
                      <p>{p.taskCount} tasks</p>
                      <p>Since {new Date(p.firstSeen).toLocaleDateString()}</p>
                    </div>
                  </div>
                  {p.identities.length > 0 && (
                    <div className="mt-3 flex gap-2 flex-wrap">
                      {p.identities.map((id, i) => (
                        <span key={i} className="text-xs bg-gray-50 border border-gray-100 rounded px-2 py-0.5 text-gray-500">
                          <span className="font-medium text-gray-600">{id.channel}</span>: {id.displayName || id.identifier}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              ))
            )}
          </section>
        )}

        {/* Topics Tab */}
        {activeTab === "topics" && (
          <section className="space-y-3">
            {nodes.topics.length === 0 ? (
              <p className="text-gray-400 text-center py-12">No topics detected yet</p>
            ) : (
              nodes.topics.map((t) => {
                const linkedPeople = edges.personTopics
                  .filter((e) => e.topicId === t.id)
                  .map((e) => nodes.people.find((p) => p.id === e.personId))
                  .filter(Boolean);
                return (
                  <div key={t.id} className="bg-white border border-gray-200 rounded-lg p-4">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-full bg-amber-100 flex items-center justify-center text-amber-700 font-bold text-lg">#</div>
                      <div>
                        <h3 className="font-medium text-gray-900">{t.label}</h3>
                        <p className="text-xs text-gray-400">{t.messageCount} messages &middot; Last active {new Date(t.lastActive).toLocaleDateString()}</p>
                      </div>
                    </div>
                    {linkedPeople.length > 0 && (
                      <div className="mt-2 flex gap-1 flex-wrap">
                        {linkedPeople.map((p, i) => (
                          <span key={i} className="text-xs bg-purple-50 text-purple-600 px-2 py-0.5 rounded-full">{p!.name}</span>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </section>
        )}

        {/* Commitments Tab */}
        {activeTab === "commitments" && (
          <section className="space-y-3">
            {nodes.commitments.length === 0 ? (
              <p className="text-gray-400 text-center py-12">No commitments detected yet</p>
            ) : (
              nodes.commitments.map((c) => (
                <div key={c.id} className="bg-white border border-gray-200 rounded-lg p-4">
                  <div className="flex items-start justify-between">
                    <div>
                      <p className="text-sm text-gray-700">{c.description}</p>
                      {c.verbatimQuote && <p className="text-xs text-gray-400 mt-1 italic">&ldquo;{c.verbatimQuote}&rdquo;</p>}
                      <div className="flex items-center gap-2 mt-2">
                        {c.ownerName && <span className="text-xs bg-gray-100 text-gray-500 px-2 py-0.5 rounded">From: {c.ownerName}</span>}
                        {c.assigneeName && <span className="text-xs bg-gray-100 text-gray-500 px-2 py-0.5 rounded">To: {c.assigneeName}</span>}
                        <span className="text-xs text-gray-400">{c.direction.replace(/_/g, " ")}</span>
                      </div>
                    </div>
                    <div className="text-right">
                      <span className={`text-xs px-2 py-0.5 rounded font-medium ${
                        c.status === "active" ? "bg-green-100 text-green-700" :
                        c.status === "overdue" ? "bg-red-100 text-red-700" :
                        c.status === "fulfilled" ? "bg-blue-100 text-blue-700" :
                        "bg-gray-100 text-gray-500"
                      }`}>{c.status || "detected"}</span>
                      {c.dueDate && <p className="text-xs text-gray-400 mt-1">Due: {new Date(c.dueDate).toLocaleDateString()}</p>}
                    </div>
                  </div>
                </div>
              ))
            )}
          </section>
        )}
      </main>
    </div>
  );
}
