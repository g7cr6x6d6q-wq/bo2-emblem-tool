import { Icon } from "./Icon";
import { useMemo, useState } from "react";
import type { ShapeCategory, ShapeMeta } from "../types";
import { shapeUrl } from "../shapes/catalog";

interface Props {
  onPick: (shape: ShapeMeta) => void;
  disabled?: boolean;
  onReplace: (shape: ShapeMeta) => void;
  selectedName?: string;
  busy?: boolean;
  available: ShapeMeta[];
}

const TABS: { id: ShapeCategory; label: string }[] = [
  { id: "tools", label: "TOOLS" },
  { id: "type", label: "TYPE" },
  { id: "emblems", label: "EMBLEMS" },
  { id: "gear", label: "GEAR" },
  { id: "ranks", label: "RANKS" },
];

/** Cap grid size so we never mount hundreds of <img> at once. */
const PAGE = 48;

export function ShapeBrowser({ onPick, onReplace, selectedName, disabled, busy, available }: Props) {
  const [replace, setReplace] = useState(false);
  const [tab, setTab] = useState<ShapeCategory>("tools");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(0);

  const filtered = useMemo(() => {
    let s = available.filter((x) => x.category === tab);
    if (q.trim()) {
      const qq = q.toLowerCase();
      s = s.filter((x) => x.name.toLowerCase().includes(qq));
    }
    return s;
  }, [tab, q, available]);

  const list = filtered.slice(page * PAGE, page * PAGE + PAGE);
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE));

  return (
    <div id="library" className="shape-browser">
      <div className="library-header">
      <div className="panel-title"><Icon name="shapes" size={20}/>Shape library <span className="layer-count">{available.length}</span></div>
      <label>

        <select aria-label="Use chosen shape to" value={replace ? 'replace' : 'add'} disabled={busy}
          onChange={(e) => setReplace(e.target.value === 'replace')}>
          <option value="add">Add layer</option>
          <option value="replace">Replace selected</option>
        </select>
      </label>
      <input
        className="search"
        placeholder="Search shapes…"
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setPage(0);
        }}
      />
      </div>
      <div className="tabs">
        {TABS.filter(t=>available.some(s=>s.category===t.id)).map((t) => (
          <button
            key={t.id}
            type="button"
            className={tab === t.id ? "active" : ""}
            onClick={() => {
              setTab(t.id);
              setPage(0);
            }}
          >
            {t.label}
          </button>
        ))}
      </div>
      {replace && <p className="panel-hint">{selectedName ? `Replace ${selectedName} and keep its position, color and order.` : "Select a layer to replace."}</p>}
      {!list.length && <p className="panel-hint">No matches in this category.</p>}
      <div className="shape-grid">
        {list.map((s) => (
          <button
            key={s.id}
            type="button"
            className="shape-cell"
            disabled={busy || (replace ? !selectedName : disabled)}
            title={s.name}
            onClick={() => replace ? onReplace(s) : onPick(s)}
          >
            <img src={shapeUrl(s)} alt="" loading="lazy" decoding="async" />
            <span>{s.name}</span>
          </button>
        ))}
      </div>
      {pages > 1 && (
        <div className="shape-pager">
          <button
            type="button"
            disabled={page === 0}
            onClick={() => setPage((p) => p - 1)}
          >
            ←
          </button>
          <span>
            {page + 1}/{pages}
          </span>
          <button
            type="button"
            disabled={page >= pages - 1}
            onClick={() => setPage((p) => p + 1)}
          >
            →
          </button>
        </div>
      )}
    </div>
  );
}
