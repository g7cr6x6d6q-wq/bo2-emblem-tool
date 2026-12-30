import { useEffect, useRef } from "react";
import type { EmblemLayer } from "../types";
import { CANVAS_SIZE } from "../types";
import { renderEmblem } from "../shapes/renderer";

interface Props {
  layers: EmblemLayer[];
  reference: HTMLCanvasElement | null;
  referenceOpacity: number;
  selectedId: string | null;
  split?: number;
  showGrid?: boolean;
  /** Click empty canvas to fit a catalog shape at that point */
  fitMode?: boolean;
  onFitClick?: (x: number, y: number) => void;
  onDragLayer?: (id: string, x: number, y: number) => void;
}

function drawGrid(ctx: CanvasRenderingContext2D, size: number) {
  ctx.save();
  ctx.strokeStyle = "rgba(255,255,255,0.12)";
  ctx.lineWidth = 1;
  const step = size / 4;
  for (let i = 1; i < 4; i++) {
    const p = Math.round(i * step) + 0.5;
    ctx.beginPath();
    ctx.moveTo(p, 0);
    ctx.lineTo(p, size);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, p);
    ctx.lineTo(size, p);
    ctx.stroke();
  }
  // center crosshair
  ctx.strokeStyle = "rgba(255,140,26,0.28)";
  ctx.beginPath();
  ctx.moveTo(size / 2 + 0.5, 0);
  ctx.lineTo(size / 2 + 0.5, size);
  ctx.moveTo(0, size / 2 + 0.5);
  ctx.lineTo(size, size / 2 + 0.5);
  ctx.stroke();
  ctx.restore();
}

export function EmblemCanvas({
  layers,
  reference,
  referenceOpacity,
  selectedId,
  split,
  showGrid = false,
  fitMode = false,
  onFitClick,
  onDragLayer,
}: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const dragRef = useRef<{
    id: string;
    lastX: number;
    lastY: number;
    moved: boolean;
  } | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d")!;
    let cancelled = false;
    let timer = 0;

    const paint = async () => {
      const result = await renderEmblem(layers);
      if (cancelled) return;
      ctx.clearRect(0,0,CANVAS_SIZE,CANVAS_SIZE);
      ctx.drawImage(result,0,0);
      if (reference && referenceOpacity > 0) {
        ctx.save();
        if (split !== undefined) {
          ctx.beginPath();
          ctx.rect(0,0,CANVAS_SIZE*split/100,CANVAS_SIZE);
          ctx.clip();
          ctx.clearRect(0,0,CANVAS_SIZE,CANVAS_SIZE);
        }
        ctx.globalAlpha = referenceOpacity;
        ctx.drawImage(reference,0,0);
        ctx.restore();
      }
      if (showGrid) drawGrid(ctx, CANVAS_SIZE);
      const sel = layers.find((l) => l.id === selectedId);
      if (sel && showGrid) {
        ctx.save();
        ctx.strokeStyle = "#ff8c1a";
        ctx.lineWidth = 1.5;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.arc(sel.x, sel.y, 8, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
    };

    // Debounce rapid drag updates so the page doesn't thrash
    timer = window.setTimeout(() => {
      void paint();
    }, 16);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [layers, reference, referenceOpacity, selectedId, showGrid, split]);

  const toCanvas = (e: React.PointerEvent) => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * CANVAS_SIZE;
    const y = ((e.clientY - rect.top) / rect.height) * CANVAS_SIZE;
    return { x, y };
  };

  return (
    <canvas
      ref={canvasRef}
      width={CANVAS_SIZE}
      height={CANVAS_SIZE}
      className={`emblem-canvas${fitMode ? " fit-mode" : ""}`}
      title={
        fitMode
          ? "Click to place best TOOLS shape at cursor"
          : "Drag selected layer"
      }
      onPointerDown={(e) => {
        const { x, y } = toCanvas(e);
        if (fitMode && onFitClick) {
          onFitClick(x, y);
          return;
        }
        if (!selectedId || !onDragLayer) return;
        dragRef.current = { id: selectedId, lastX: x, lastY: y, moved: false };
        (e.target as HTMLCanvasElement).setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        if (!dragRef.current || !onDragLayer) return;
        const { x, y } = toCanvas(e);
        const dx = x - dragRef.current.lastX;
        const dy = y - dragRef.current.lastY;
        if (Math.abs(dx) + Math.abs(dy) > 0.5) dragRef.current.moved = true;
        dragRef.current.lastX = x;
        dragRef.current.lastY = y;
        const layer = layers.find((l) => l.id === dragRef.current!.id);
        if (layer) onDragLayer(layer.id, layer.x + dx, layer.y + dy);
      }}
      onPointerCancel={() => { dragRef.current = null; }}
      onPointerUp={() => {
        dragRef.current = null;
      }}
    />
  );
}
