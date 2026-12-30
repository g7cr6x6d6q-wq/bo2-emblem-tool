import { useState } from "react";
import type { EmblemLayer } from "../types";
import { hsvToHex, hexToHsv } from "../shapes/color";
import { Icon } from "./Icon";

interface Props {
  layer: EmblemLayer | null;
  onChange: (patch: Partial<EmblemLayer>) => void;
}

// Keep intermediate input such as "-" or "0." local to the field.
function NumberField({value,onValue,label,step=1,min,max}:{value:number;onValue:(n:number)=>void;label:string;step?:number;min?:number;max?:number}) {
  const [draft,setDraft]=useState<string|null>(null);
  return <label className="number-field"><span>{label}</span>
    <input type="number" aria-label={label} step={step} value={draft ?? +value.toFixed(3)} min={min} max={max}
      onChange={e=>{
        setDraft(e.target.value);
        const n=e.target.valueAsNumber;
        if(Number.isFinite(n) && (min===undefined || n>=min) && (max===undefined || n<=max)) onValue(n);
      }}
      onBlur={()=>setDraft(null)} onKeyDown={e=>{if(e.key==='Enter')e.currentTarget.blur()}}/>
  </label>
}

export function PropertyPanel({ layer:l, onChange }: Props) {
  const [draft,setDraft] = useState<string|null>(null);
  const [sliders,setSliders] = useState(false);
  if (!l) return <div className="props-panel empty">Select a layer to edit its properties.</div>;
  const hex=hsvToHex(l.hue,l.saturation,l.brightness).slice(0,7);
  const color=(value:string)=>{
    if(!/^#?[\da-f]{6}([\da-f]{2})?$/i.test(value)) return;
    const v=hexToHsv(value)!;
    onChange({hue:v.h,saturation:v.s,brightness:v.v,...(value.replace('#','').length===8?{opacity:v.a}:{})});
  };
  const fixed=l.scaleMode==='fixed';
  const slider=(label:string,key:'hue'|'brightness'|'saturation'|'opacity'|'rotation',max:number,unit:string)=>{
    const divisor=key==='rotation'?1:key==='hue'?360:100;
    const value=Math.round(l[key]*divisor);
    return <label className="slider-line">{label}
      <input aria-label={label} type="range" min={0} max={max} step="1" value={value} onChange={e=>onChange({[key]:Number(e.target.value)/divisor})}/>
      <output>{Math.round(value)}{unit}</output>
    </label>
  };
  return <div className="props-panel">
    <div className="panel-title"><Icon name="settings"/>Layer {l.zIndex+1}<span className="prop-name">{l.shapeName}</span></div>
    <div className="color-line">
      <input type="color" aria-label="Layer color" value={hex} onChange={e=>color(e.target.value)}/>
      <input className="hex" aria-label="Hex color" value={draft??hex} maxLength={9} onChange={e=>{setDraft(e.target.value);color(e.target.value)}} onBlur={()=>setDraft(null)} onKeyDown={e=>{if(e.key==='Enter')e.currentTarget.blur()}}/>
      <button aria-expanded={sliders} className={'chip '+(sliders?'active':'')} onClick={()=>setSliders(!sliders)}>HSB <Icon name={sliders?'up':'down'} size={14}/></button>
      <select aria-label="Scale mode" value={l.scaleMode} onChange={e=>onChange(e.target.value==='fixed'?{scaleMode:'fixed',scaleY:Math.abs(l.scaleX)}:{scaleMode:'free'})}>
        <option value="fixed">Fixed</option><option value="free">Free</option>
      </select>
    </div>
    {sliders && <>{slider('Hue','hue',360,'°')}{slider('Saturation','saturation',100,'%')}{slider('Brightness','brightness',100,'%')}</>}
    <div className="property-grid">
      <NumberField label="X" step={.5} value={l.x} onValue={x=>onChange({x})}/>
      <NumberField label="Y" step={.5} value={l.y} onValue={y=>onChange({y})}/>
      <NumberField label={fixed?'Scale':'Scale X'} value={Math.abs(l.scaleX)} min={.001} step={.025}
        onValue={n=>onChange({scaleX:n*Math.sign(l.scaleX),...(fixed?{scaleY:n}:{})})}/>
      {!fixed && <NumberField label="Scale Y" value={l.scaleY} min={.001} step={.025} onValue={scaleY=>onChange({scaleY})}/>}
    </div>
    {slider('Rotation','rotation',359,'°')}
    {slider('Opacity','opacity',100,'%')}
    <div className="checks">
      <label><input type="checkbox" checked={l.scaleX<0} onChange={()=>onChange({scaleX:-l.scaleX})}/>Flip horizontal</label>
      <label><input type="checkbox" checked={l.outline} onChange={()=>onChange({outline:!l.outline})}/>Outline</label>
      <label title="Protect during refinement"><input aria-label="Protect during refinement" type="checkbox" checked={!!l.protected} onChange={()=>onChange({protected:!l.protected})}/>Protect</label>
    </div>
  </div>;
}
