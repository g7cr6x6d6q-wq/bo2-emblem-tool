import { jsPDF } from "jspdf";
import type { EmblemProject } from "../types";
import { CANVAS_SIZE } from "../types";
import { hsvToHex, displayHsb } from "../shapes/color";
import { drawLayer, renderEmblem } from "../shapes/renderer";
import { placement } from "./placement";

export async function exportGuidePdf(project: EmblemProject, finalPreviewDataUrl?: string) {
  const doc = new jsPDF({ unit:"pt", format:"letter", compress:true });
  const layers = [...project.layers].sort((a,b)=>a.zIndex-b.zIndex);
  const ink='#191c21', gray='#565c65', orange='#b7460b', line='#d7dade';
  function text(value:string,x:number,y:number,size=11,bold=false,color=ink) {
    doc.setFont('helvetica',bold?'bold':'normal');
    doc.setFontSize(size);
    doc.setTextColor(color);
    doc.text(value,x,y);
  }
  function header(page:number) {
    doc.setFillColor('#ff812e').rect(40,37,6,15,'F');
    text('BO2   /   EMBLEM STUDIO',55,49,11,true);
    text('RECREATION GUIDE',454,49,10,true,gray);
    doc.setDrawColor(line).line(40,735,572,735);
    text('Community BO2 catalog  /  505e06b2  /  Black-Ops-2-Emblem-Editor',40,757,9,false,gray);
    text(page+'  /  '+(layers.length+1),520,757,10,true);
  }
  function picture(url:string,x:number,y:number,size:number,grid:boolean) {
    doc.setFillColor('#a3a6ad').rect(x,y,size,size,'F');
    doc.addImage(url,'PNG',x,y,size,size);
    doc.setDrawColor('#8a8e94').setLineWidth(.5).rect(x,y,size,size);
    if (!grid) return;
    doc.setLineDashPattern([2,2],0);
    for(let g=1;g<4;g++) {
      const pos=g*size/4;
      doc.setDrawColor(g===2?'#8b9096':'#b2b5ba');
      doc.line(x+pos,y,x+pos,y+size);
      doc.line(x,y+pos,x+size,y+pos);
    }
    doc.setLineDashPattern([],0);
  }

  header(1);
  text('Build your emblem',40,103,29,true);
  text(layers.length+' layers   /   '+new Set(layers.map(l=>l.shapeName)).size+' distinct shapes   /   300 x 300 board',40,130,12,false,gray);
  if(finalPreviewDataUrl) picture(finalPreviewDataUrl,40,165,300,false);
  text('SHAPE TABS',367,185,11,true,orange);
  const categories=[...new Set(layers.map(l=>l.category))];
  categories.forEach((category,i)=>{
    text(category.toUpperCase(),367,215+27*i,11,true);
    text(String(layers.filter(l=>l.category===category).length),520,215+27*i,11);
  });
  text('BUILD ORDER',40,510,11,true,orange);
  const steps=[
    'Start with layer 1 at the back. Each new layer sits above the last one.',
    'Choose the pictured shape in its tab. Match the color chip and set the opacity.',
    'Apply the flip and outline settings. Set the size before rotating the shape.',
    'Move the pivot to match the guides. Each grid interval is 25% of the board.',
    'Compare your emblem with the build so far before adding the next layer.'
  ];
  steps.forEach((step,i)=>{text(String(i+1),41,542+27*i,11,true,orange);text(step,64,542+27*i,11)});
  text('Use the pictures for alignment. The scale values describe the local editor.',40,700,10,false,gray);
  const build=document.createElement('canvas');
  build.width=build.height=CANVAS_SIZE;
  for(const [i,layer] of layers.entries()) {
    doc.addPage();
    header(i+2);
    const info=await placement(layer);
    text('LAYER '+(i+1)+' OF '+layers.length+'    /    '+layer.category.toUpperCase(),40,94,11,true,orange);
    text(layer.shapeName.trim(),40,128,23,true);
    doc.setFillColor(ink).roundedRect(499,71,73,73,6,6,'F');
    doc.addImage(info.original,'PNG',506,78,59,59);
    const hex=hsvToHex(layer.hue,layer.saturation,layer.brightness).slice(0,7);
    const rows=[
      ['Color',hex+'     '+displayHsb(layer.hue,layer.saturation,layer.brightness)],
      ['Opacity',Math.round(layer.opacity*100)+'%'],
      ['Appearance',(layer.scaleX<0?'Flip horizontally':'No flip')+'   /   '+(layer.outline?'Outline':'Filled')],
      ['Size before rotation',info.size],
      ['Studio scale',info.scale],
      ['Rotation',info.rotation],
      ['Pivot',info.position]
    ];
    rows.forEach(([key,value],j)=>{
      const y=188+j*30;
      doc.setDrawColor(line).setLineWidth(.45).line(40,y-19,572,y-19);
      text(key,40,y,11,false,gray);text(value,j===0?226:200,y,11,true);
    });
    doc.setFillColor(hex).setDrawColor(line).rect(200,175,16,16,'FD');
    const solo=await renderEmblem([layer]);
    await drawLayer(build.getContext('2d')!,layer);
    text('THIS LAYER',40,421,11,true,orange);
    text('BUILD SO FAR',316,421,11,true,orange);
    picture(solo.toDataURL(),40,436,256,true);
    picture(build.toDataURL(),316,436,256,true);
    if(layer.x>3 && layer.x<297 && layer.y>3 && layer.y<297){
      const x=40+256*layer.x/300, y=436+256*layer.y/300;
      doc.setLineWidth(1).setDrawColor('#ffffff').setFillColor('#25272b').circle(x,y,2.7,'FD');
    }
    text('The dot marks the pivot when visible. Gray shows uncovered space.',40,714,9,false,gray);
  }
  doc.save("bo2-emblem-guide.pdf");
}
