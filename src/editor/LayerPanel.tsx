import type { EmblemLayer } from "../types";
import { MAX_LAYERS } from "../types";
import { Icon } from "./Icon";
import { hsvToHex } from "../shapes/color";
import { shapeUrl, findShape } from "../shapes/catalog";

interface Props {
  layers: EmblemLayer[];
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onReorder: (from: number, to: number) => void;
  disabled?: boolean;
  onClone: (layer:EmblemLayer) => void;
  onDelete: (id: string) => void;
}

export function LayerPanel({
  layers,
  selectedId,
  onSelect,
  onReorder,
  onDelete, onClone, disabled,
}: Props) {
  return (
    <div className="layer-panel">
      <div className="panel-title">
        <Icon name="stack"/> Layers <span className="layer-count">{layers.length} / {MAX_LAYERS}</span>
        <a href="#library" title="Browse shapes" className="icon-btn push" aria-label="Browse shapes"><Icon name="plus" size={20}/></a>
      </div>
      <ul className="layer-list">
        {layers.slice().reverse().map(layer => {
          const meta = findShape(layer.shapeName);
          const color = hsvToHex(layer.hue, layer.saturation, layer.brightness).slice(0,7);
          const active = layer.id === selectedId;
          const role = layer.sceneRole || layer.componentRole;
          return <li key={layer.id} className={active ? 'selected' : ''}>
            <button className="layer-select" type="button" onClick={()=>onSelect(layer.id)}
              aria-pressed={active} title={role?.replaceAll('-',' ') ?? layer.shapeName}>
              <span className="num">{String(layer.zIndex+1).padStart(2,'0')}</span>
              <span className="thumb">{meta && <img src={shapeUrl(meta)} alt=""/>}</span>
              <strong>{layer.shapeName}</strong>
              {layer.protected && <Icon name="lock" size={13}/>}
              <span className="layer-opacity">{Math.round(layer.opacity*100)}%</span>
              <span className="swatch" style={{background:color}}/>
            </button>
            <div className="layer-btns">
              <button disabled={layer.zIndex===layers.length-1} title="Move up (toward top)" onClick={()=>onReorder(layer.zIndex,layer.zIndex+1)}><Icon name="up"/></button>
              <button disabled={!layer.zIndex} title="Move down" onClick={()=>onReorder(layer.zIndex,layer.zIndex-1)}><Icon name="down"/></button>
              <button disabled={disabled} title="Duplicate layer" onClick={()=>onClone(layer)}><Icon name="copy" size={15}/></button>
              <button title="Delete" onClick={()=>onDelete(layer.id)}><Icon name="trash" size={15}/></button>
            </div>
          </li>
        })}
        {!layers.length && <li className="empty"><Icon name="stack" size={30}/>Your layers will appear here.</li>}
      </ul>
    </div>
  );
}
