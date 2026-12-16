// Rune-native adaptation of Gentle Shell v0.1.31 look.rs / paint.rs.
// All marks are original geometry. User strings only select bundled glyphs;
// they are never interpolated into SVG markup or resource URLs.
"use strict";
const font=require("./glyphs");
const theme=require("./theme");
const arch=require("./architecture-layout");
const palette=theme.tones.dark;
const kinds={
  client:["blue","M3 4h14v10H3z M7 17h6 M10 14v3"],
  service:["teal","M4 4h12v5H4z M4 11h12v5H4z M6 6.5h2 M6 13.5h2"],
  database:["purple","M3 5c0-4 14-4 14 0s-14 4-14 0v10c0 4 14 4 14 0V5 M3 10c0 4 14 4 14 0"],
  queue:["amber","M3 5h14 M3 10h11 M3 15h8"],
  cache:["yellow","M11 2 4 11h5l-1 7 8-11h-6z"],
  external:["pink","M9 4H4v12h12v-5 M10 3h7v7 M17 3l-8 8"],
  storage:["orange","M2 6h6l2 2h8v8H2z"],
  function:["cyan","M7 5l-5 5 5 5 M13 5l5 5-5 5"],
  note:["gray","M4 2h9l3 3v13H4z M7 9h6 M7 12h5"]
};
const has=(name)=>Object.prototype.hasOwnProperty.call(palette,name);
// `dark` defaults to true: every caller that passes no theme keeps the dark look.
const color=(name,fallback,dark=true)=>(dark===false?theme.tones.light:palette)[has(name)?name:fallback];
const tone=(n,dark=true)=>color(n.color,kinds[n.kind][0],dark);
const rect=(x,y,w,h,r,fill,extra="")=>`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${fill}" ${extra}/>`;
const path=(d,stroke,width,extra="")=>`<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${width}" stroke-linejoin="round" stroke-linecap="round" ${extra}/>`;
const glyph=c=>font.chars[c.codePointAt(0)]||font.chars[63];
const measure=(s,size)=>Array.from(s).reduce((a,c)=>a+glyph(c)[0],0)*size/font.em;
function short(s,size,max){
  const chars=Array.from(s); if(measure(s,size)<=max)return s;
  let len=measure("…",size),out="";
  for(const c of chars){len+=measure(c,size);if(len>max)break;out+=c;}return out+"…";
}
function lines(s,size,max,count){
  let words=(s||"").trim().split(/\s+/),result=[],row="";
  for(const word of words){
    if(row&&measure(row+" "+word,size)>max){
      if(result.length===count-1)return result.concat(short(row+" "+word,size,max));
      result.push(short(row,size,max));row=word;
    }else row=row?row+" "+word:word;
  }
  return result.concat(short(row,size,max));
}
// The minimap's overview does not depend on the camera; only its viewport rectangle does.
// One string per (geometry, size, selection, detail, theme) keeps pan and zoom from rebuilding
// every edge path per frame, and the WeakMap lets a preview geometry (or an old document) go
// away. The scheme is part of the key: a theme change can never reuse the other scheme's string.
const minimapCache=new WeakMap();
function minimapStatic(g,w,h,sel,simple,dark){
  const P=theme.pick(theme.diagram,dark);
  const key=w+"x"+h+":"+String(sel)+":"+(simple?"s":"f")+":"+(dark?"d":"l");
  const hit=minimapCache.get(g);
  if(hit&&hit.key===key)return hit.html;
  const b=g.bounds,mw=w<420?86:124,mh=w<420?51:69,x=w-mw-12,y=h-mh-12;
  const s=Math.min((mw-10)/(b.w||1),(mh-10)/(b.h||1)),ox=x+(mw-b.w*s)/2-b.x*s,oy=y+(mh-b.h*s)/2-b.y*s;
  // While the pointer moves, straight slices are enough for a 124 pt overview and keep the
  // per-frame SVG small; at rest the exact routed paths are drawn again.
  const paths=g.edges.map(e=>{
    const p=e.points;
    if(!p.length)return "";
    const d=simple?"M"+p[0][0]+" "+p[0][1]+" L"+p[p.length-1][0]+" "+p[p.length-1][1]:e.path;
    return path(d,P.miniEdge,.8/s,"transform=\"translate("+ox+" "+oy+") scale("+s+")\"");
  }).join("");
  const html=rect(x,y,mw,mh,6,P.miniFill,`stroke="${P.miniStroke}"`)+paths+
    g.nodes.map(n=>rect(ox+n.x*s,oy+n.y*s,n.w*s,n.h*s,.6,n.id===sel?P.miniSelect:tone(n,dark))).join("");
  minimapCache.set(g,{key,html});
  return html;
}
function minimap(g,w,h,cam,sel,simple,dark){
  const P=theme.pick(theme.diagram,dark);
  const b=g.bounds,mw=w<420?86:124,mh=w<420?51:69,x=w-mw-12,y=h-mh-12;
  const s=Math.min((mw-10)/(b.w||1),(mh-10)/(b.h||1)),ox=x+(mw-b.w*s)/2-b.x*s,oy=y+(mh-b.h*s)/2-b.y*s;
  const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
  const l=clamp(ox-cam.x/cam.z*s,x,x+mw),t=clamp(oy-cam.y/cam.z*s,y,y+mh),
    r=clamp(ox+(w-cam.x)/cam.z*s,x,x+mw),bt=clamp(oy+(h-cam.y)/cam.z*s,y,y+mh);
  return minimapStatic(g,w,h,sel,simple,dark)+
    rect(l,t,r-l,bt-t,1,"none",`stroke="${P.miniView}" stroke-width="1"`);
}
function svg(g,w,h,cam,sel,opts){
  const options=opts||{},fast=!!options.fast,mini=options.mini||g,interact=!!options.interact,dark=options.dark!==false;
  // A fast frame is stretched by the host; screen-point link marks are scaled down so they keep
  // their real size once displayed, exactly like a full frame.
  const linkScale=options.link&&options.linkScale?options.linkScale:1;
  const P=theme.pick(theme.diagram,dark),tones=theme.pick(theme.tones,dark);
  const toneOf=n=>color(n.color,kinds[n.kind][0],dark);
  const used=new Set(),detail=(options.displayZoom??cam.z)>=.34;
  // Conservative document-space viewport: an edge or card wholly outside it cannot paint.
  const vl=-cam.x/cam.z,vt=-cam.y/cam.z,vr=(w-cam.x)/cam.z,vb=(h-cam.y)/cam.z,PAD=4;
  const edgeVisible=e=>{
    let l=Infinity,t=Infinity,r=-Infinity,b=-Infinity;
    for(const [x,y] of e.points){if(x<l)l=x;if(x>r)r=x;if(y<t)t=y;if(y>b)b=y;}
    if(e.labelAt){const [x,y]=e.labelAt;l=Math.min(l,x-120);r=Math.max(r,x+120);t=Math.min(t,y-14);b=Math.max(b,y+14);}
    return r>=vl-PAD&&l<=vr+PAD&&b>=vt-PAD&&t<=vb+PAD;
  };
  function text(s,x,y,size,fill,max){
    let pen=0,out="";for(const c of short(s,size,max)){
      const ch=glyph(c),id=font.chars[c.codePointAt(0)]?c.codePointAt(0):63;
      if(ch[1]){used.add(id);out+=`<use xlink:href="#g${id}" x="${pen}"/>`;}pen+=ch[0];
    }
    return `<g transform="translate(${x} ${y}) scale(${size/font.em} ${-size/font.em})" fill="${fill}">${out}</g>`;
  }
  let marks="";
  const visible=n=>cam.x+(n.x+n.w)*cam.z>=0&&cam.x+n.x*cam.z<=w&&cam.y+(n.y+n.h)*cam.z>=0&&cam.y+n.y*cam.z<=h;
  for(const n of g.groups){
    if(!visible(n))continue;
    const c=tones[Object.prototype.hasOwnProperty.call(tones,n.color)?n.color:"teal"],label=short(n.label.toUpperCase(),12,n.w-42),tag=measure(label,12)+18;
    marks+=rect(n.x,n.y,n.w,n.h,16,c,`fill-opacity="${P.groupFill}" stroke="${c}" stroke-opacity=".5"`)+
      rect(n.x+12,n.y+9,tag,22,5,c,`fill-opacity="${P.tagFill}"`)+text(label,n.x+21,n.y+24,12,c,tag);
  }
  let pills="";
  for(const e of g.edges){
    if(!edgeVisible(e))continue;
    const c=color(e.color,e.from===sel||e.to===sel?"cyan":"gray",dark),[x,y]=e.points[e.points.length-1],[dx,dy]=e.endDirection;
    marks+=path(e.path,c,1.7,e.style==="async"||e.style==="dependency"?'stroke-dasharray="6 4"':"")+
      path(`M${x-9*dx-5*dy} ${y-9*dy+5*dx} L${x} ${y} L${x-9*dx+5*dy} ${y-9*dy-5*dx}`,c,2);
    if(detail&&e.labelAt){
      const [cx,cy]=e.labelAt,label=short(e.label,12,208),lw=measure(label,12)+16;
      pills+=rect(cx-lw/2,cy-10,lw,20,7,P.pill,`stroke="${P.pillStroke}"`)+
        text(label,cx-lw/2+8,cy+4,12,P.pillText,lw);
    }
  }
  marks+=pills;
  for(const n of g.nodes){
    if(!visible(n))continue;
    const {x,y,w:nw,h:nh}=n,c=toneOf(n);
    // Fast gesture frame: the card, its tone and the selection stroke stay; the drop shadow,
    // and kind glyph are dropped, but readable text stays. Text positions do not move, so the
    // switch back to the full frame does not jump.
    marks+=(fast?"":rect(x,y+3,nw,nh,12,P.shadow,P.shadowOpacity===1?"":`fill-opacity="${P.shadowOpacity}"`))+
      rect(x,y,nw,nh,12,P.card)+
      rect(x,y,nw,nh,12,c,`fill-opacity="${P.tint}" stroke="${n.id===sel?P.select:c}" stroke-width="${n.id===sel?3:1.25}"`)+
      rect(x+10,y+10,26,26,7,c)+(fast?"":path(kinds[n.kind][1],P.glyph,1.7,`transform="translate(${x+13} ${y+13})"`));
    marks+=text(n.label,x+43,y+29,16,P.title,nw-52);
    if(detail){
      lines(n.description,12,nw-22,2).forEach((s,i)=>{marks+=text(s,x+11,y+50+i*14,12,P.desc,nw-22);});
      marks+=text([n.kind.toUpperCase(),n.tech].filter(Boolean).join("  /  "),x+11,y+80,10.5,c,nw-22);
    }
  }
  // Connect layer (opt-in: `opts.link`). Drawn in screen points after the camera group, so the
  // handle keeps its size at every zoom and no geometry or layout is recomputed for it. With no
  // `link` option nothing here runs and the SVG is byte-identical to the legacy one.
  let linkLayer="";
  if(options.link){
    const L=options.link,dir=g.direction||"LR",at=p=>[cam.x+p.x*cam.z,cam.y+p.y*cam.z];
    const src=L.source!==null&&L.source!==undefined?g.nodes.find(n=>n.id===L.source):null;
    const tgt=L.target!==null&&L.target!==undefined?g.nodes.find(n=>n.id===L.target):null;
    const ok=!!tgt&&!!L.ok,hue=tgt&&!ok?tones.red:P.select;
    if(tgt&&visible(tgt)){
      const r=12*cam.z+4*linkScale;
      linkLayer+=rect(cam.x+tgt.x*cam.z-4*linkScale,cam.y+tgt.y*cam.z-4*linkScale,tgt.w*cam.z+8*linkScale,tgt.h*cam.z+8*linkScale,r,hue,
        `fill-opacity=".1" stroke="${hue}" stroke-width="${3*linkScale}"${ok?"":` stroke-dasharray="${6*linkScale} ${4*linkScale}"`}`);
    }
    if(src){
      const [x0,y0]=at(arch.portOf(src,dir));
      let x1=null,y1=null;
      if(ok){[x1,y1]=at(arch.entryOf(tgt,dir));}
      else if(L.x!==null&&L.x!==undefined&&L.y!==null&&L.y!==undefined){x1=L.x;y1=L.y;}
      if(x1!==null){
        const len=Math.hypot(x1-x0,y1-y0);
        if(len>1){
          const dx=(x1-x0)/len,dy=(y1-y0)/len;
          linkLayer+=path(`M${x0} ${y0} L${x1} ${y1}`,hue,2*linkScale,ok?"":`stroke-dasharray="${6*linkScale} ${4*linkScale}"`)+
            path(`M${x1-10*linkScale*dx-5*linkScale*dy} ${y1-10*linkScale*dy+5*linkScale*dx} L${x1} ${y1} L${x1-10*linkScale*dx+5*linkScale*dy} ${y1-10*linkScale*dy-5*linkScale*dx}`,hue,2*linkScale);
        }
      }
    }
    for(const n of g.nodes){
      const origin=src&&n.id===src.id;
      if(!(L.all||origin||n.id===sel))continue;
      const [px,py]=at(arch.portOf(n,dir));
      if(px<-8||px>w+8||py<-8||py>h+8)continue;      // culled with the viewport, like the cards
      linkLayer+=`<circle cx="${px}" cy="${py}" r="${7.5*linkScale}" fill="${origin?P.select:P.card}" stroke="${P.select}" stroke-width="${1.5*linkScale}"/>`+
        path(`M${px-3.5*linkScale} ${py} h${7*linkScale} M${px} ${py-3.5*linkScale} v${7*linkScale}`,origin?P.card:P.select,1.6*linkScale);
    }
  }
  // The dot grid keeps its on-screen spacing and dot size in a fast frame too (the host then
  // stretches that frame by 1/fscale). Without displayZoom (plain art tests) gridScale is 1.
  const gridZoom=options.displayZoom??cam.z;
  const gridScale=fast&&options.displayZoom?cam.z/options.displayZoom:1;
  let step=20*gridZoom;while(step<13)step*=2;
  const pstep=step*gridScale;
  const dots=fast?`<pattern id="dots" x="${cam.x%pstep}" y="${cam.y%pstep}" width="${pstep}" height="${pstep}" patternUnits="userSpaceOnUse"><circle cx="${gridScale}" cy="${gridScale}" r="${gridScale}" fill="${P.dots}"/></pattern>`:`<pattern id="dots" x="${cam.x%step}" y="${cam.y%step}" width="${step}" height="${step}" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r="1" fill="${P.dots}"/></pattern>`;
  const defs=Array.from(used,id=>`<path id="g${id}" d="${font.chars[id][1]}"/>`).join("");
  const mm=fast||options.noMini?"":minimap(mini,w,h,cam,sel,interact,dark);
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${w}" height="${h}"><defs>${defs}${dots}</defs>${rect(0,0,w,h,0,P.paper)}${rect(0,0,w,h,0,"url(#dots)")}<g transform="translate(${cam.x} ${cam.y}) scale(${cam.z})">${marks}</g>${linkLayer}${mm}</svg>`;
}
// The whole diagram at 100%, with its own margin, no camera and no minimap: what a capture or
// an export wants. `dark:false` paints it on white. Pure: it reads only the geometry.
function fullSvg(g,opts){
  const options=opts||{},pad=Number.isFinite(options.pad)?options.pad:32,b=g.bounds;
  const w=Math.max(1,Math.ceil(b.w+pad*2)),h=Math.max(1,Math.ceil(b.h+pad*2));
  return {width:w,height:h,svg:svg(g,w,h,{x:pad-b.x,y:pad-b.y,z:1},null,{dark:options.dark!==false,noMini:true})};
}
// A 28 pt tile with the kind's glyph, for the inspector header. The kind only selects a bundled
// path: nothing from the document reaches the markup.
function iconSvg(kind,dark){
  const k=kinds[kind]||kinds.service,P=theme.pick(theme.diagram,dark!==false),c=theme.pick(theme.tones,dark!==false)[k[0]];
  return `<svg xmlns="http://www.w3.org/2000/svg" width="28" height="28"><rect width="28" height="28" rx="8" fill="${c}"/>${path(k[1],P.glyph,1.7,'transform="translate(4 4)"')}</svg>`;
}
module.exports={svg,fullSvg,iconSvg,short,lines,tone,measure,kinds};
