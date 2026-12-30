import { useEffect, useRef } from "react";
import type { EmblemLayer } from "../types";
import { CANVAS_SIZE } from "../types";
import { imageToImageData } from "../solver/imageData";
import { renderEmblem } from "../shapes/renderer";

interface Props {
  sourceImg: CanvasImageSource | null;
  layers: EmblemLayer[];
  /** Optional free-primitive preview data URL to compare instead of layers */
  softPreviewUrl?: string | null;
}

/**
 * False-color difference: dark = match, red/yellow = mismatch.
 * Compares source (contain-fit) vs current emblem or soft preview.
 */
export function DiffHeatmap({ sourceImg, layers, softPreviewUrl }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !sourceImg) return;
    let cancelled = false;

    (async () => {
      const target = imageToImageData(sourceImg, CANVAS_SIZE);
      let comp: ImageData;

      if (softPreviewUrl) {
        const img = new Image();
        await new Promise<void>((res) => {
          img.onload = () => res();
          img.onerror = () => res();
          img.src = softPreviewUrl;
        });
        if (cancelled) return;
        comp = imageToImageData(img, CANVAS_SIZE);
      } else if (layers.length > 0) {
        const emblem = await renderEmblem(layers, CANVAS_SIZE);
        if (cancelled) return;
        comp = emblem.getContext("2d")!.getImageData(0, 0, CANVAS_SIZE, CANVAS_SIZE);
      } else {
        comp = new ImageData(CANVAS_SIZE, CANVAS_SIZE);
      }

      const out = canvas.getContext("2d")!;
      const heat = out.createImageData(CANVAS_SIZE, CANVAS_SIZE);
      const t = target.data;
      const c = comp.data;
      const h = heat.data;

      for (let i = 0; i < t.length; i += 4) {
        const ta = t[i + 3] / 255, ca = c[i + 3] / 255;
        const dr = Math.abs(t[i] * ta - c[i] * ca) / 255;
        const dg = Math.abs(t[i + 1] * ta - c[i + 1] * ca) / 255;
        const db = Math.abs(t[i + 2] * ta - c[i + 2] * ca) / 255;
        const da = Math.abs(t[i + 3] - c[i + 3]) / 255;
        const err = Math.min(1, (dr + dg + db) * 0.55 + da * 0.35);
        // black → amber → red
        h[i] = Math.min(255, err * 320);
        h[i + 1] = Math.min(255, err * err * 180);
        h[i + 2] = Math.min(255, err * 40);
        h[i + 3] = 255;
      }
      out.putImageData(heat, 0, 0);
    })();

    return () => {
      cancelled = true;
    };
  }, [sourceImg, layers, softPreviewUrl]);

  if (!sourceImg) {
    return <div className="diff-empty">Upload a source image to see the difference map.</div>;
  }

  return (
    <canvas
      ref={canvasRef}
      width={CANVAS_SIZE}
      height={CANVAS_SIZE}
      className="emblem-canvas diff-canvas"
      title="Difference heatmap — darker = closer match"
    />
  );
}
