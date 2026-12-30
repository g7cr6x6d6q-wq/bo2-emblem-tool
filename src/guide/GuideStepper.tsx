import { useEffect, useMemo, useState } from "react";
import type { EmblemLayer, EmblemProject } from "../types";
import { CANVAS_SIZE } from "../types";
import { hsvToHex, displayHsb } from "../shapes/color";
import { renderEmblem } from "../shapes/renderer";
import { placement } from "./placement";
import { exportGuidePdf } from "./exportPdf";

interface Props {
  project: EmblemProject;
  onClose: () => void;
}

export function GuideStepper({ project, onClose }: Props) {
  const sorted = useMemo(
    () => [...project.layers].sort((a, b) => a.zIndex - b.zIndex),
    [project.layers]
  );
  const [step, setStep] = useState(0);
  const [cumulUrl, setCumulUrl] = useState<string | null>(null);
  const [soloUrl, setSoloUrl] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  const [info,setInfo] = useState<Awaited<ReturnType<typeof placement>>>();
  const [grid,setGrid] = useState(true);

  useEffect(()=>{
    function key(e:KeyboardEvent) {
      if (e.key==='Escape') onClose();
      if (e.target instanceof HTMLInputElement) return;
      if (e.key==='ArrowRight') setStep(n=>Math.min(sorted.length-1,n+1));
      if (e.key==='ArrowLeft') setStep(n=>Math.max(0,n-1));
    }
    window.addEventListener('keydown',key);
    return ()=>window.removeEventListener('keydown',key);
  },[onClose, sorted.length]);

  const layer: EmblemLayer | undefined = sorted[step];

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!layer) return;
      const solo = await renderEmblem([layer], CANVAS_SIZE);
      const cumul = await renderEmblem(sorted.slice(0, step + 1), CANVAS_SIZE);
      const details = await placement(layer);
      if (cancelled) return;
      setInfo(details);
      setSoloUrl(solo.toDataURL("image/png"));
      setCumulUrl(cumul.toDataURL("image/png"));
    })();
    return () => {
      cancelled = true;
    };
  }, [step, layer, sorted]);

  if (!layer) {
    return (
      <div className="modal">
        <div className="modal-card">
          <h2>No layers</h2>
          <button type="button" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="modal">
      <div className="modal-card guide-card" role="dialog" aria-modal="true" aria-label="Recreation guide">
        <header className="guide-header">
          <div>
            <h2>Recreation guide</h2>
            <p>Step {step + 1} of {sorted.length} · Build from the bottom layer up.</p>
            <p>Match the size before rotating. Use the grid to position the pivot. Each square spans 25% of the board. Scales are studio values.</p>
          </div>
          <div className="guide-actions">
            <button
              type="button"
              className="btn secondary"
              disabled={exporting}
              onClick={async () => {
                setExporting(true);
                try {
                  const full = await renderEmblem(sorted, CANVAS_SIZE);
                  await exportGuidePdf(project, full.toDataURL("image/png"));
                } finally {
                  setExporting(false);
                }
              }}
            >
              {exporting ? "Exporting…" : "Download PDF"}
            </button>
            <button type="button" className="btn ghost" onClick={onClose}>
              Close
            </button>
          </div>
        </header>

        <div className="guide-body">
          <div className={"guide-previews"+(grid?" with-grid":"")}>
            <figure>
              <div className="guide-board">
              {soloUrl ? <img src={soloUrl} alt="This layer" /> : <div className="ph" />}
              {grid && <span className="pivot" style={{left:100*layer.x/CANVAS_SIZE+'%',top:100*layer.y/CANVAS_SIZE+'%'}}/>}
              </div>
              <figcaption>This layer only</figcaption>
            </figure>
            <figure>
              <div className="guide-board">
              {cumulUrl ? (
                <img src={cumulUrl} alt="Cumulative" />
              ) : (
                <div className="ph" />
              )}
              </div>
              <figcaption>Cumulative result</figcaption>
            </figure>
          </div>

          <dl className="guide-specs">
            <div>
              <dt>Shape</dt>
              <dd className="original">{info && <img src={info.original} alt="Original shape"/>}<strong>{layer.shapeName}</strong>
                <span className="tag">{layer.category.toUpperCase()}</span>
              </dd>
            </div>
            <div><dt>Appearance</dt><dd>{layer.scaleX<0?'Flip horizontally':'No flip'} · {layer.outline?'Outline':'Filled'}</dd></div>
            <div><dt>Size</dt><dd>{info?.size}</dd></div>
            <div><dt>Scale</dt><dd>{info?.scale}</dd></div>
            <div><dt>Rotation</dt><dd>{info?.rotation}</dd></div>
            <div><dt>Pivot</dt><dd>{info?.position}</dd></div>
            <div>
              <dt>Color</dt>
              <dd>
                <span
                  className="swatch"
                  style={{
                    background: hsvToHex(
                      layer.hue,
                      layer.saturation,
                      layer.brightness
                    ).slice(0, 7),
                  }}
                />
                {hsvToHex(layer.hue, layer.saturation, layer.brightness).slice(0,7)} ·{" "}
                {displayHsb(layer.hue, layer.saturation, layer.brightness)}
              </dd>
            </div>
            <div>
              <dt>Opacity</dt>
              <dd>{Math.round(layer.opacity * 100)}%</dd>
            </div>

          </dl>
        </div>

        <footer className="guide-nav">
          <button
            type="button"
            className="btn secondary"
            disabled={step === 0}
            onClick={() => setStep((s) => s - 1)}
          >
            ← Previous
          </button>
          <input aria-label="Guide step"
            type="range"
            min={0}
            max={Math.max(0, sorted.length - 1)}
            value={step}
            onChange={(e) => setStep(Number(e.target.value))}
          />
          <button
            type="button"
            className="btn primary"
            disabled={step >= sorted.length - 1}
            onClick={() => setStep((s) => s + 1)}
          >
            Next →
          </button>
          <label className="guide-toggle"><input type="checkbox" checked={grid} onChange={()=>setGrid(!grid)}/>Grid</label>
        </footer>
      </div>
    </div>
  );
}
