import { useEffect, useMemo, useRef, useState } from "react";
import type { EmblemLayer, EmblemProject, ShapeMeta, ShapeSet, SolverProgress, SolverQuality } from "./types";
import { CANVAS_SIZE, MAX_LAYERS } from "./types";
import { allShapes, loadCatalog, loadShapeImage } from "./shapes/catalog";
import { createLayerId, defaultLayer, renderEmblem } from "./shapes/renderer";
import { imageToImageData, fidelityFromError, mseAlphaWeighted } from "./solver/imageData";
import { fitShapeAtPoint } from "./solver/solve";
import { ensurePrepared, runAuto, type PreparedShape } from "./solver/pipeline";
import { EmblemCanvas } from "./editor/EmblemCanvas";
import { DiffHeatmap } from "./editor/DiffHeatmap";
import { LayerPanel } from "./editor/LayerPanel";
import { PropertyPanel } from "./editor/PropertyPanel";
import { ShapeBrowser } from "./editor/ShapeBrowser";
import { Icon } from "./editor/Icon";
import { centered, decodeImage, frameImage, position, type Frame } from "./editor/frame";
import { download, readProject } from "./editor/project";
import { GuideStepper } from "./guide/GuideStepper";
import sample from "./assets/wolf.json";
import "./App.css";

declare const __SAVED_PROJECT__: boolean;
const savedStartup = typeof __SAVED_PROJECT__ !== 'undefined' && __SAVED_PROJECT__;

type Mode = 'emblem'|'compare'|'diff';
interface Stack { layers:EmblemLayer[]; selected:string|null }
interface Source { name:string; image:HTMLImageElement; frame:Frame }
const empty: Stack = {layers:[],selected:null};
const errorText = (e:unknown) => e instanceof Error ? e.message : 'Something went wrong. Try a different image.';
const stackOf = (layers:EmblemLayer[]) => ({layers,selected:layers.at(-1)?.id ?? null});
const status = (message:string):SolverProgress => ({message,phase:'idle',layer:0,maxLayers:MAX_LAYERS,bestError:0});

export default function App() {
  const [ready,setReady]=useState(false);
  const [source,setSource]=useState<Source|null>(null);
  const [stack,setStack]=useState<Stack>(empty);
  const {layers,selected}=stack;
  const active=layers.find(l=>l.id===selected)??null;
  const undo=useRef<Stack[]>([]), redo=useRef<Stack[]>([]);
  const lastEdit=useRef({key:'',time:0});
  const [limit,setLimit]=useState('32');
  const maxLayers=Math.max(1,Math.min(MAX_LAYERS,Math.floor(Number(limit)||MAX_LAYERS)));
  const [shapeSet,setShapeSet]=useState<ShapeSet>('all');
  const [quality,setQuality]=useState<SolverQuality>('balanced');
  const [busy,setBusy]=useState(false);
  const [loading,setLoading]=useState(false);
  const [error,setError]=useState('');
  const [progress,setProgress]=useState<SolverProgress|null>(null);
  const [showGuide,setShowGuide]=useState(false);
  const [view,setView]=useState<Mode>('emblem');
  const [split,setSplit]=useState(50);
  const [grid,setGrid]=useState(false);
  const [fit,setFit]=useState(false);
  const [ghost,setGhost]=useState(0);
  const [match,setMatch]=useState<number|null>(null);
  const [dragging,setDragging]=useState(false);
  const fileRef=useRef<HTMLInputElement>(null), jsonRef=useRef<HTMLInputElement>(null);
  const prepared=useRef<PreparedShape[]>([]);
  const cancel=useRef({cancelled:false});
  const pan=useRef<{x:number;y:number;frame:Frame}|null>(null);
  const locked=busy||loading;
  const board=useMemo(()=>source?frameImage(source.image,source.frame):null,[source]);
  const url=useMemo(()=>board?.toDataURL('image/png'),[board]);
  const catalog=useMemo(()=>ready?allShapes().filter(s=>shapeSet==='all'||s.category==='tools'||(shapeSet==='basic'&&s.category==='type')):[],[ready,shapeSet]);
  const exceeds=layers.length>maxLayers || layers.some(l=>!catalog.some(s=>s.name===l.shapeName));
  const full=layers.length>=maxLayers;
  const visible=busy && progress?.preview ? progress.preview : layers;

  useEffect(()=>{
    let ignore=false;
    (async()=>{
      await loadCatalog();
      const demo=readProject(sample as EmblemProject);
      const image=await decodeImage(demo.sourceImageDataUrl!);
      if(ignore) return;
      setStack(stackOf(demo.layers));
      if(savedStartup) {
        setShapeSet(demo.shapeSet);
        setLimit(String(demo.layerLimit));
      }
      setSource({image,frame:centered,name:savedStartup ? demo.sourceImageName || 'Saved project' : 'Wolf at sunset'});
      setProgress(status(savedStartup ? 'Saved project · '+demo.layers.length+' layers' : 'Example conversion · 32 layers from Tools'));
      setReady(true);
    })().catch(e=>{ if(!ignore) setError(errorText(e)); });
    return ()=>{ignore=true};
  },[]);

  // Recheck the rendered stack after manual edits or a change of crop.
  useEffect(()=>{
    if(!board||!layers.length||busy) return;
    let stopped=false;
    const timer=setTimeout(async()=>{
      const canvas=await renderEmblem(layers);
      if(stopped) return;
      const actual=canvas.getContext('2d')!.getImageData(0,0,CANVAS_SIZE,CANVAS_SIZE);
      setMatch(fidelityFromError(mseAlphaWeighted(imageToImageData(board),actual)));
    },130);
    return ()=>{stopped=true;clearTimeout(timer)};
  },[board,layers,busy]);

  function clearView() {
    setFit(false); setGhost(0); setView('emblem'); setMatch(null); setError('');
  }
  function resetStack(next:Stack) {
    redo.current=[];undo.current=[];lastEdit.current.key='';setStack(next);
    clearView();
  }
  function commit(next:Stack,key='') {
    const now=Date.now();
    if(!key || lastEdit.current.key!==key || now-lastEdit.current.time>500) {
      undo.current=[...undo.current.slice(-49),stack];
    }
    redo.current=[];lastEdit.current={key,time:now};
    setStack(next);setMatch(null);setProgress(null);
    if(!next.layers.length) clearView();
  }
  function history(back:boolean) {
    const previous=(back?undo:redo).current.pop();
    if(!previous) return;
    (back?redo:undo).current.push(stack);
    lastEdit.current.key=''; setStack(previous); setProgress(null); clearView();
  }
  function patch(id:string,changes:Partial<EmblemLayer>) {
    commit({selected:id,layers:layers.map(l=>l.id===id?{...l,...changes}:l)},id+Object.keys(changes).join(','));
  }
  function reorder(from:number,to:number) {
    const sorted=layers.slice();
    sorted.splice(to,0,...sorted.splice(from,1));
    commit({selected,layers:sorted.map((l,zIndex)=>({...l,zIndex}))});
  }
  function remove(id:string) {
    const next=layers.filter(l=>l.id!==id).map((l,zIndex)=>({...l,zIndex}));
    commit({layers:next,selected:id===selected?next.at(-1)?.id??null:selected});
  }
  function add(layer:EmblemLayer) {
    if(full) return;
    commit(stackOf([...layers,{...layer,id:createLayerId(),zIndex:layers.length}]));
    setView('emblem');
  }
  function choose(shape:ShapeMeta) {add(defaultLayer(shape.name,shape.category,layers.length));}
  function updateFrame(frame:Frame) {
    if(!source || locked) return;
    const {x,y}=position(source.image,frame);
    setSource({...source,frame:{...frame,x,y}});
    setMatch(null); setProgress(status("Framing changed · Run Auto convert to rebuild the emblem."));
  }
  async function loadFile(file:File) {
    if(locked) return;
    setLoading(true);setError('');
    try {
      if(file.name.toLowerCase().endsWith('.json') || file.type==='application/json') {
        const saved=readProject(JSON.parse(await file.text()));
        const image=saved.sourceImageDataUrl?await decodeImage(saved.sourceImageDataUrl):null;
        setSource(image?{image,name:saved.sourceImageName||file.name,frame:centered}:null);
        setLimit(String(saved.layerLimit));setShapeSet(saved.shapeSet);
        resetStack(stackOf(saved.layers));
        setProgress(status('Loaded '+file.name+(image?'':' · Upload its source to continue refining.')));
      } else {
        const objectUrl=URL.createObjectURL(file);
        let image;
        try { image=await decodeImage(objectUrl); } finally { URL.revokeObjectURL(objectUrl); }
        const frame:Frame={...centered,mode:/^image\/(jpeg|avif)$/.test(file.type)?'fill':'fit'};
        if(source && frameImage(image,frame).toDataURL()!==url) resetStack(empty);
        clearView();
        setSource({image,name:file.name,frame});
        setProgress(status('Drag to reframe or zoom, then choose Auto convert.'));
      }
    } catch(e){setError(errorText(e));}
    finally {setLoading(false);}
  }
  useEffect(()=>{
    const paste=(e:ClipboardEvent)=>{
      const file=e.clipboardData?.files[0];
      if(file?.type.startsWith('image/') && !showGuide) {
        e.preventDefault(); void loadFile(file);
      }
    };
    const key=(e:KeyboardEvent)=>{
      if(locked || showGuide || e.target instanceof HTMLInputElement) return;
      if((e.ctrlKey||e.metaKey)&&['z','y'].includes(e.key.toLowerCase())){
        e.preventDefault(); history(e.key.toLowerCase()==='z'&&!e.shiftKey);
      }
    };
    window.addEventListener('paste',paste);window.addEventListener('keydown',key);
    return ()=>{window.removeEventListener('paste',paste);window.removeEventListener('keydown',key)};
  });
  async function logo() {
    const canvas=await renderEmblem([
      {...defaultLayer('Square Full','tools',0),scaleX:2,scaleY:2,brightness:.15},
      {...defaultLayer('Full Circle','tools',1),scaleX:.9,scaleY:.9,hue:.1,saturation:.9,brightness:.95},
      {...defaultLayer('Triangle Wide','tools',2),x:145,y:160,scaleX:.45,scaleY:.45,rotation:25,hue:.56,saturation:.9,brightness:.8}
    ]);
    canvas.toBlob(blob=>{ if(blob) void loadFile(new File([blob],'demo-logo.png',{type:'image/png'})); });
  }

  async function solve(refine=false) {
    if(!board||locked) return;
    clearView();setBusy(true);
    cancel.current={cancelled:false};
    setProgress(status('Preparing shapes…'));
    try {
      const result=await runAuto(board,{
        quality,maxLayers,catalog,loadShapeImage,prepared:prepared.current,
        onProgress:setProgress,cancel:cancel.current,initialLayers:refine?layers:undefined
      });
      prepared.current=result.prepared;
      const stopped=cancel.current.cancelled;
      if(!result.layers.length) {
        setProgress(status(stopped?'Cancelled before placing a layer. Your previous result is preserved.':'No shapes matched. Try a closer crop or an image with stronger contrast.'));
        return;
      }
      if(!result.keptPrevious) commit(stackOf(result.layers));
      setMatch(result.fidelity);
      const action=stopped?'Stopped · best partial result':result.keptPrevious?'Kept previous result':result.sceneSimplified?'Scene fills simplified':result.sunRaysTraded?'Details reallocated':'Search complete';
      const detail=result.detailAgreement===undefined?'':' · detail agreement '+result.detailAgreement+'% (+'+result.detailGain+' points)';
      const trade=result.sunRaysTraded?' · '+result.sunRaysTraded+' sun rays traded for details':'';
      setProgress(status(action+' · '+result.layers.length+' layers · '+(result.elapsedMs/1000).toFixed(1)+'s'+detail+trade));
    } catch(e){setProgress(null);setError(errorText(e));}
    finally {setBusy(false);}
  }

  async function fitAt(x:number,y:number) {
    if(!board || locked || full) return;
    setBusy(true);setError('');cancel.current={cancelled:false};
    setProgress(status('Matching the selected point…'));
    try {
      prepared.current=await ensurePrepared(catalog,quality,loadShapeImage,prepared.current,setProgress,cancel.current);
      const canvas=await renderEmblem(layers);
      if(cancel.current.cancelled) return;
      const composite=canvas.getContext('2d')!.getImageData(0,0,CANVAS_SIZE,CANVAS_SIZE);
      const layer=fitShapeAtPoint(imageToImageData(board),prepared.current,x,y,undefined,quality,composite);
      if(layer) add(layer);
      else setError('No good match at that point. Try another area.');
    } catch(e){setError(errorText(e));}
    finally {setBusy(false);setProgress(null);}
  }
  const project:EmblemProject={
    version:1,canvasSize:CANVAS_SIZE,layers,sourceImageName:source?.name,sourceImageDataUrl:url,
    fidelity:match??undefined,createdAt:new Date().toISOString(),layerLimit:maxLayers,shapeSet
  };

  if(!ready) return <div className="boot">{error||"Loading emblem studio…"}</div>;
  const frame=source?.frame??centered;
  const noExport=locked||!layers.length;
  const comparing=view==='compare'&&!!board;
  return <div className="app"
    onDragOver={e=>{e.preventDefault();if(!locked&&!showGuide)setDragging(true)}}
    onDragLeave={e=>{if(!e.relatedTarget)setDragging(false)}}
    onDrop={e=>{e.preventDefault();setDragging(false);const file=e.dataTransfer.files[0];if(file&&!showGuide)void loadFile(file)}}>
    {dragging&&<div className="drop"><Icon name="upload" size={34}/>Drop an image or project here</div>}
    <input hidden type="file" accept="image/*" ref={fileRef} onChange={e=>{const f=e.target.files?.[0];if(f)void loadFile(f);e.target.value=''}}/>
    <input hidden type="file" accept=".json,application/json" ref={jsonRef} onChange={e=>{const f=e.target.files?.[0];if(f)void loadFile(f);e.target.value=''}}/>
    <header className="topbar">
      <div className="container bar">
        <div className="brand">
          <svg width="37" height="40" viewBox="0 0 40 42" fill="currentColor" aria-hidden="true">
            <path d="M2 3h36v22L20 40 2 25V13l5 4v6l13 11 13-11V8H7v3L2 7Z"/>
            <path d="M10 11h7v16l-7-6zm13 0h7v10l-7 6z"/>
          </svg>
          <h1>BO2 <span>Emblem Studio</span></h1>
        </div>
        <div className="actions">
          <button aria-label="Load JSON" title="Load an editable JSON project" disabled={locked} onClick={()=>jsonRef.current?.click()}><Icon name="open"/>Open project</button>
          <button aria-label="Save JSON" title="Save layers and framed source as JSON" disabled={noExport} onClick={()=>download('bo2-emblem.json',new Blob([JSON.stringify(project,null,2)],{type:'application/json'}))}><Icon name="save"/>Save project</button>
          <span className="sep"/>
          <button className="btn" aria-label="Save PNG" disabled={noExport} onClick={async()=>download('bo2-emblem.png',(await renderEmblem(layers)).toDataURL())}><Icon name="download"/>Save PNG</button>
          <button className="btn guide-button" disabled={noExport} onClick={()=>setShowGuide(true)}><Icon name="book"/>Recreation guide</button>
        </div>
      </div>
    </header>
    <main className="container">
      {error&&<div className="error" role="alert"><span>{error}</span><button aria-label="Dismiss" onClick={()=>setError('')}><Icon name="cross"/></button></div>}
      <div className="workspace">
        <section className="desk">
          <div className="boards">
            <div className="board">
              <div className="board-head">
                <h2>Source image</h2>
                <button className="btn upload push" disabled={locked} onClick={()=>fileRef.current?.click()}><Icon name="upload" size={16}/>Upload image</button>
              </div>
              <div className={'stage source '+(board?'':'missing')} title="Drop or paste an image. Drag to pan when zoomed in."
                onPointerDown={e=>{
                  if(!source||locked)return;
                  e.currentTarget.setPointerCapture(e.pointerId);
                  pan.current={x:e.clientX,y:e.clientY,frame};
                }}
                onPointerMove={e=>{
                  if(!pan.current)return;
                  const {frame:base,x,y}=pan.current, scale=CANVAS_SIZE/e.currentTarget.clientWidth;
                  updateFrame({...base,x:base.x+scale*(e.clientX-x),y:base.y+scale*(e.clientY-y)});
                }}
                onLostPointerCapture={()=>{pan.current=null}}>
                {url && source ? <img src={url} alt="Source" draggable={false}/> :
                  <button disabled={locked} onClick={()=>fileRef.current?.click()}><Icon name="upload" size={36}/>Drop or click to upload</button>}
              </div>
              <div className="row-tools">
                <div className="segmented">
                  {(['fit','fill'] as const).map(mode=><button key={mode} aria-pressed={frame.mode===mode} disabled={!board||locked} onClick={()=>updateFrame({...centered,mode})}>{mode==='fit'?'Fit':'Fill'}</button>)}
                </div>
                <div className="zoom"><Icon name="zoom" size={16}/>
                  <input aria-label="Zoom" type="range" min="1" max="4" step=".01" value={frame.zoom} disabled={!board||locked} onChange={e=>updateFrame({...frame,zoom:Number(e.target.value)})}/>
                  <output>{Math.round(frame.zoom*100)}%</output>
                </div>
                <button title="Reset crop" aria-label="Reset crop" className="icon-btn" disabled={!board||locked} onClick={()=>updateFrame(centered)}><Icon name="reset"/></button>
              </div>
            </div>
            <div className="board">
              <div className="board-head">
                <h2>Emblem</h2>
                <div className="segmented push modes">
                  {(['emblem','compare','diff'] as const).map(mode=><button key={mode} disabled={!board||locked||!layers.length} aria-pressed={view===mode} onClick={()=>{setView(mode);setFit(false);setGhost(0)}}>
                    {mode==='emblem'?'Result':mode==='compare'?'Compare':'Diff'}
                  </button>)}
                </div>
              </div>
              <div className="stage output">
                {view==='diff'?<DiffHeatmap sourceImg={board} layers={visible}/>:
                  <EmblemCanvas layers={visible} selectedId={selected} reference={comparing||ghost?board:null}
                    referenceOpacity={comparing?1:ghost} split={comparing?split:undefined}
                    showGrid={grid&&!comparing} fitMode={fit&&!full&&!locked} onFitClick={fitAt}
                    onDragLayer={locked||comparing?undefined:(id,x,y)=>patch(id,{x,y})}/>}
                {!visible.length && !fit && !ghost && <div className="empty-result">
                  <Icon name="stack" size={42}/>
                  {busy?'Finding shapes…':'Choose Auto convert to start'}
                </div>}
                {comparing&&<>
                  <span className="split" style={{left:split+'%'}}><Icon name="compare"/></span>
                  <input className="split-control" aria-label="Compare original and emblem" type="range" min={0} max={100} value={split} onChange={e=>setSplit(Number(e.target.value))}/>
                </>}
              </div>
              <div className="row-tools">
                {view==='diff'?<span>Dark areas match. Brighter areas differ.</span>:comparing?<span>Drag to compare the source on the left with the emblem.</span>:<>
                  <button className="tool" disabled={locked} aria-pressed={grid} onClick={()=>setGrid(!grid)}><Icon name="grid" size={15}/>Grid</button>
                  <button className="tool" disabled={locked||full||!board} aria-pressed={fit&&!full} title="Click the emblem to fit one shape" onClick={()=>{setFit(!fit);setGhost(fit?0:.4)}}><Icon name="align" size={17}/>Click-fit</button>
                  <button className="tool" disabled={locked||!board} aria-pressed={!!ghost} onClick={()=>setGhost(ghost?0:.4)}>Ghost</button>
                  {ghost>0 ? <input aria-label="Ghost opacity" type="range" min=".1" max=".9" step=".05" value={ghost} onChange={e=>setGhost(Number(e.target.value))}/>:
                    <div className="undo-redo push">
                      <button className="icon-btn" title="Undo (Ctrl+Z)" disabled={locked||!undo.current.length} onClick={()=>history(true)}><Icon name="undo"/></button>
                      <button className="icon-btn" title="Redo (Ctrl+Y)" disabled={locked||!redo.current.length} onClick={()=>history(false)}><Icon name="redo"/></button>
                    </div>}
                </>}
              </div>
            </div>
          </div>
          <div className="conversion">
            <div className="settings">
              <label>Quality
                <select aria-label="Quality" value={quality} disabled={locked} onChange={e=>setQuality(e.target.value as SolverQuality)}>
                  <option value="quick">Quick · 5s</option><option value="balanced">Balanced · 25s</option>
                  <option value="thorough">Thorough · 50s</option><option value="maximum">Maximum · 90s</option>
                </select>
              </label>
              <label>Shape set
                <select aria-label="Shape set" value={shapeSet} disabled={locked} onChange={e=>setShapeSet(e.target.value as ShapeSet)}>
                  <option value="all">All shapes · 261</option><option value="basic">Tools + Type · 97</option><option value="tools">Tools only · 61</option>
                </select>
              </label>
              <label className="limit">Layer limit
                <input aria-label="Layer limit" type="number" disabled={locked} min={1} max={MAX_LAYERS} value={limit}
                  onChange={e=>setLimit(e.target.value===''?'':String(Math.min(32,Math.max(1,Math.floor(e.target.valueAsNumber)||1))))}
                  onBlur={()=>setLimit(String(maxLayers))}/>
              </label>
              {busy?<div className="solving-card">
                <button className="btn cancel" onClick={()=>{cancel.current.cancelled=true}}><Icon name="cross"/>Cancel</button>
              </div>:<button className="btn primary" disabled={locked||!board} onClick={()=>solve()}><Icon name="magic" size={19}/>Auto convert</button>}
              <button className="btn refine" disabled={noExport||!board||exceeds} title="Improve existing layers within your settings" onClick={()=>solve(true)}><Icon name="refine"/>Refine result</button>
            </div>
            <div className={'info banner'+(busy?' solving-overlay':'')} role="status">
              {busy&&<span className="spinner"/>}
              <span>{!busy && exceeds?'Run Auto convert to use these limits, or restore them to refine.':progress?.message??source?.name??'Upload an image to begin.'}</span>
              {match!=null && !busy && board && layers.length>0&&<span className="match push" title="Based on pixel color and alpha differences"><b>{match}%</b> pixel agreement</span>}
            </div>
          </div>
        </section>
        <aside className="sidebar" inert={locked}>
          <LayerPanel layers={visible} selectedId={selected} disabled={full||exceeds}
            onSelect={id=>setStack({...stack,selected:id})} onReorder={reorder} onDelete={remove}
            onClone={l=>add({...l,protected:false,componentRole:undefined,sceneRole:undefined})}/>
          <PropertyPanel key={selected} layer={active} onChange={changes=>{if(active)patch(active.id,changes)}}/>
        </aside>
      </div>
      <ShapeBrowser key={shapeSet} available={catalog} onPick={choose} disabled={full} busy={locked}
        selectedName={active?.shapeName} onReplace={s=>{if(active)patch(active.id,{shapeName:s.name,category:s.category})}}/>
      <footer className="page-footer">
        <span>Files stay on this device. <a href="https://github.com/505e06b2/Black-Ops-2-Emblem-Editor" target="_blank" rel="noreferrer">Community catalog</a> · Unofficial fan tool</span>
        <button disabled={locked} onClick={logo}>Try a demo logo</button>
      </footer>
    </main>
    {showGuide&&<GuideStepper project={project} onClose={()=>setShowGuide(false)}/>}
  </div>;
}
