"use strict";
const ui=require("@opencode/ui");
const arch=require("./architecture-layout");
const art=require("./architecture-art");
const theme=require("./theme");
const {createIcons,iconButton}=require("./icons");
const {frames}=require("./frames");
const clamp=(v,a,b)=>Math.max(a,Math.min(v,b));
// Wheel: an unmodified wheel or trackpad pans. A Ctrl/Cmd/Meta wheel does nothing here; the
// installed host already turns it into a MagnifyEvent at the app root, and the view zooms only
// with its own controls (+ / -, the percentage and Ajustar).
// Display names of the wire enums (the stored values stay the real Gentle ones).
const KIND_LABEL={client:"Cliente",service:"Servicio",database:"Base de datos",queue:"Cola",cache:"Caché",
  external:"Externo",storage:"Almacenamiento",function:"Función",note:"Nota"};
const STATUS_LABEL={planned:"Planificado",existing:"Existente",deprecated:"Obsoleto",risk:"Riesgo"};
const STATUS_TONE={planned:"blue",existing:"green",deprecated:"gray",risk:"red"};
const LIMIT={label:80,tech:80,description:1000};
const cut=(s,max)=>Array.from(String(s)).slice(0,max).join("");
// A node that starts a new card lands at the middle of what the person is looking at.
const NODE_W=208,NODE_H=88;
// Zoom bounds and step shared by the toolbar, the keys and the % reset.
const ZMIN=.002,ZMAX=3.5,ZSTEP=1.3;
// Connect handle: drawn on every card in view at every zoom. Its hit disc (screen points) is
// larger than the mark: 16 at most, shrinking with the card but never below PORT_MIN.
const PORT_HIT=16,PORT_MIN=8;
// Finite retry schedule (seconds) for the board image that is still decoding; see settleLater.
const SETTLE_WAITS=[.03,.03,.05,.08,.12,.2,.2,.3,.3,.5,.5,1,1,1,1,2];
function createArchitectureView(ctx,actions={}){
  const images=ctx.GetService("Images"),frame=frames(images),signal=ctx.CreateSignal();
  // Name, technology and description are shared by the inline editor and the new-node card:
  // only one of them is open at a time and each open fills them again.
  const editor=ctx.CreateEditor(""),techEd=ctx.CreateEditor(""),descEd=ctx.CreateEditor("");
  const scheme=theme.watch(ctx,()=>signal.Fire());
  const glyphs=createIcons(images);
  let wasLocked=false;
  let identity=null,doc=null,g=null,preview=null,drag=null,sel=null,page=0;
  // A held middle button is a temporary Mano: it pans without selecting, editing, creating
  // history or changing the read-only state. It is separate from `drag` so it cannot confirm
  // or cancel a left-button node drag.
  let pan=null,middleDown=false;
  let expanded=null,mode="view",draft={kind:"service",status:"",group:null},formError="",flash="",pendingSelect=null;
  // The explicit delete confirmation: null, or the mode it would apply ("one" | "all"). It is
  // never inferred from a click on the board; only the card's Eliminar button runs it.
  let del=null;
  // The node confirmation is a separate state from the diagram one: {id} or null. It is closed
  // by Escape, Cancelar, a node/document/board/lock change, never by a click on the paper.
  let delNode=null;
  let cam={x:0,y:0,z:1},size="",auto=true,rev=0,dark=true;
  // Last decoded bitmap and the camera it was drawn for. During pan this bitmap is shifted to
  // the live camera (no SVG decode per event); when the pan settles one full frame is decoded
  // at rest and replaces it. Zoom bursts use bounded fast frames instead (see fastNow).
  let baked=null,pendingBake=null;
  // Fast gesture frame for node and link drags: a simplified SVG rasterized for a bounded pixel
  // budget and stretched back (`fit:"fill"`). The camera scales with it, so the composition is
  // identical and the decode stays short even on hosts whose SVG rasterizer is slow. Panning
  // instead shifts the last settled bitmap (see baked/movedCamera). Narrow panels always use
  // full frames, so hit-testing, the link destination and the inspector keep their detail.
  const FAST_HOLD=120;      // ms without input before a zoom burst restores the full frame
  const FAST_AREA=90000;    // logical raster area budget while a drag lasts
  const FAST_MIN=.25,FAST_MAX=.7;
  const FAST_MIN_WIDTH=640; // same boundary as the compact toolbar
  let fastWide=false,fastActive=false,fastTimer=false,fastSeq=0,fastGen=0;
  const icons=new Map();
  // `refresh` redraws the interface only; `dirty` also repaints the board image. Opening an
  // editor, picking a chip or typing a field never changes the graph, so they use `refresh`.
  const refresh=()=>{signal.Fire();};
  const dirty=()=>{rev++;signal.Fire();};
  // A link in progress: {from, mode:"drag"|"armed", x, y, moved, target, cand, restore}. It is
  // separate from `drag` and `pan`. `cancel()` (camera changes, wheel, zoom) only ends a drag
  // gesture; an armed link survives zoom and pan so a far node can be reached, and ends in
  // `dropLink()` (Escape, focus, lock, new document, size, a form, undo/redo).
  let link=null;
  // The board image can still be decoding when a gesture ends, and the host does not render
  // again when it lands (no ready event is exposed; only `Images.State` can be read). So while a
  // frame is pending the view asks for another render after a short wait, on a FINITE schedule
  // (SETTLE_WAITS, about 9 s in all, one timer at a time, no polling loop).
  //   step  : how much of the schedule this phase has used.
  //   gen   : bumped on reset/close; a timer from an older generation does nothing at all.
  // The budget restarts with every new revision (drag frame, commit, new document, lock) and
  // with every input event, so a gesture or a commit that begins after an exhausted schedule
  // gets a fresh chance to promote its frame. It is never promised forever: if the decoder
  // outlasts the schedule the board keeps its last frame until the next input or revision.
  let settleStep=0,settleGen=0,settling=false,settleRev=-1;
  function settleLater(){
    if(settling||settleStep>=SETTLE_WAITS.length)return;
    const wait=SETTLE_WAITS[settleStep++],gen=settleGen;
    const t=typeof task!=="undefined"?task:null;
    if(t&&typeof t.spawn==="function"&&typeof t.wait==="function"){
      settling=true;
      t.spawn(async()=>{
        try{await t.wait(wait);}catch(_){}
        if(gen!==settleGen)return;      // closed or reset meanwhile: no signal, no state touched
        settling=false;signal.Fire();
      });
    }else signal.Fire();                // no timers in this host: one immediate extra render
  }
  const framePending=()=>frame.pending!==null&&frame.pending!==undefined;
  function settleRearm(){
    if(settling&&settleStep>=4){settleGen++;settling=false;}   // do not sit behind a long wait
    settleStep=0;
    if(framePending())settleLater();
  }
  function settleStop(){settleGen++;settling=false;settleStep=0;settleRev=-1;}
  const cancel=()=>{drag=null;preview=null;pan=null;fastActive=false;if(link&&link.mode==="drag")link=null;};
  // A gesture renders fast; an idle board does not. `drag.moved` keeps a plain press (selection)
  // on the full frame: only an actual move simplifies.
  const fastNow=canEdit=>fastWide&&((!!drag&&drag.moved&&!!drag.node&&canEdit)||(!!link&&link.mode==="drag")||fastActive);
  const fastScaleFor=(bw,bh)=>clamp(Math.sqrt(FAST_AREA/Math.max(1,bw*bh)),FAST_MIN,FAST_MAX);
  const canTime=()=>{const t=typeof task!=="undefined"?task:null;return !!(t&&typeof t.spawn==="function"&&typeof t.wait==="function");};
  // One timer at a time. Every input bumps `fastSeq`; when the wait ends with a newer input the
  // same timer is armed again (never a second one), and with no newer input it forces exactly one
  // full revision. Closing the view bumps `fastGen` and the stale timer does nothing.
  function fastArm(){
    if(fastTimer||!fastWide||!canTime())return;
    const gen=fastGen,token=fastSeq,t=task;
    fastTimer=true;
    t.spawn(async()=>{
      try{await t.wait(FAST_HOLD/1000);}catch(_){}
      if(gen!==fastGen)return;
      if(token!==fastSeq){fastTimer=false;fastArm();return;}
      fastTimer=false;
      if(!fastActive)return;   // a release already asked for the full frame
      fastActive=false;dirty();
    });
  }
  function fastPulse(){
    if(!fastWide||!canTime())return;
    fastActive=true;fastSeq++;
    fastArm();
  }
  const CAM_HOLD=120;
  const camDirty=()=>!!baked&&(baked.x!==cam.x||baked.y!==cam.y||baked.z!==cam.z);
  let camTimer=false,camSeq=0,camGen=0;
  // One timer at a time for wheel/zoom bursts. A newer camera change invalidates the token and
  // re-arms the same wait; pointer pans finish explicitly on release.
  function armCamera(){
    if(camTimer||!canTime())return;
    const gen=camGen,token=camSeq,t=task;
    camTimer=true;
    t.spawn(async()=>{
      try{await t.wait(CAM_HOLD/1000);}catch(_){}
      if(gen!==camGen)return;
      if(token!==camSeq){camTimer=false;armCamera();return;}
      camTimer=false;
      if(pan||drag)return;
      if(camDirty())dirty();else signal.Fire();
    });
  }
  function movedCamera(){
    camSeq++;
    if(!canTime()){if(camDirty())dirty();else signal.Fire();return;}
    signal.Fire();armCamera();
  }
  function endCamera(){
    camGen++;camTimer=false;
    if(camDirty()||framePending())dirty();else signal.Fire();
  }
  function dropLink(){
    if(link&&link.restore!==undefined&&expanded===false)expanded=link.restore;
    link=null;
  }
  function releaseIcons(){for(const id of icons.values())if(id!==null&&id!==undefined)images.Release(id);icons.clear();}
  function reset(){
    settleStop();fastGen++;fastTimer=false;fastActive=false;fastSeq=0;camGen++;camTimer=false;camSeq++;baked=null;pendingBake=null;frame.reset();releaseIcons();glyphs.release();wasLocked=false;identity=null;doc=null;g=null;cancel();link=null;pan=null;middleDown=false;sel=null;expanded=null;mode="view";formError="";flash="";
    pendingSelect=null;del=null;delNode=null;page=0;size="";auto=true;rev++;
  }
  if(ctx.FocusChanged&&ctx.FocusChanged.Connect)ctx.FocusChanged.Connect(f=>{
    if(f)return;
    const wasPan=!!pan;
    pan=null;middleDown=false;
    if(wasPan)endCamera();                 // a paused pan must not leave a shifted preview
    if(drag||link){cancel();dropLink();dirty();}
  });
  function iconImage(kind){
    const k=kind+(dark?"d":"l");
    if(!icons.has(k))icons.set(k,images.FromSvg(art.iconSvg(kind,dark)));
    return icons.get(k);
  }
  function render(view,props,model={}){
    const key=JSON.stringify([props.sessionId,props.directory,model.key]);
    if(key!==identity){reset();identity=key;}
    const nowDark=scheme.dark(view);
    if(nowDark!==dark){dark=nowDark;rev++;}
    const C=theme.pick(theme.chrome,dark);
    if(doc!==model.doc){if(!doc)size="";doc=model.doc;cancel();dropLink();g=doc?arch.geometry(doc):null;mode="view";formError="";page=0;del=null;delNode=null;rev++;
      if(!g||!g.nodes.some(n=>n.id===sel))sel=null;}
    // Read-only mode (model.locked, toggled by actions.onToggleLock): pan, zoom, selection and
    // capture stay; anything that writes is refused here, and a gesture or form in progress is
    // dropped the moment the lock lands.
    const locked=!!model.locked;
    if(locked&&!wasLocked){cancel();dropLink();mode="view";formError="";del=null;delNode=null;rev++;}
    else if(locked!==wasLocked)rev++;   // the connect handles appear again on unlock
    wasLocked=locked;
    const w=Math.max(1,Math.floor(props.width)),h=Math.max(1,Math.floor(props.height));
    // Narrow panels get a second toolbar row and a collapsed inspector; wide ones keep one row
    // and show the inspector card as soon as a node is selected. Nothing takes a fixed column.
    const compact=w<640,top=compact?83:50,bw=w,bh=Math.max(1,h-top);
    fastWide=bw>=FAST_MIN_WIDTH;
    const ink=ui.hex(C.ink),muted=ui.hex(C.muted);
    const txt=(s,size=12,color=ink,extra={})=>ui.text(s,{size,color,...extra});
    const renderedDoc=doc,fn=f=>view.Handler(e=>{if(identity===key&&doc===renderedDoc){settleRearm();f(e);}});
    const btn=(k,text,help,run,disabled=false,extra={})=>ui.button({key:"arch-"+k,text,label:help,help,size:"small",disabled,onPress:fn(run),...extra});
    function fit(initial){
      if(!g)return;
      const b=g.bounds,z=clamp(Math.min((bw-32)/(b.w||1),(bh-76)/(b.h||1)),.002,1.15);
      cam={z,x:(bw-b.w*z)/2-b.x*z,y:(bh-38-b.h*z)/2-b.y*z};
      if(initial&&bw<450&&z<.68&&g.nodes.length){
        const n=g.nodes[0];cam={z:.86,x:bw/2-(n.x+n.w/2)*.86,y:bh/2-(n.y+n.h/2)*.86};
      }
    }
    if(size!==`${bw}/${bh}`){cancel();dropLink();baked=null;pendingBake=null;if(auto)fit(true);size=`${bw}/${bh}`;rev++;}
    function zoom(k,x=bw/2,y=bh/2){cancel();auto=false;const z=clamp(cam.z*k,ZMIN,ZMAX),r=z/cam.z;cam={z,x:x-(x-cam.x)*r,y:y-(y-cam.y)*r};fastPulse();dirty();}
    // A node created from the card arrives with the next document: select and show it there.
    if(pendingSelect!==null&&g){
      const made=g.nodes.find(q=>q.id===pendingSelect);pendingSelect=null;
      if(made){sel=made.id;expanded=null;auto=false;cam.z=Math.max(cam.z,.8);cam.x=bw/2-(made.x+made.w/2)*cam.z;cam.y=bh/2-(made.y+made.h/2)*cam.z;rev++;}
    }
    const picked=g&&g.nodes.find(q=>q.id===sel);
    if(delNode&&(!picked||picked.id!==delNode.id))delNode=null;
    function select(node,center=false){dropLink();delNode=null;sel=node?node.id:null;mode="view";formError="";flash="";page=0;expanded=null;
      if(center&&node){auto=false;cam.z=Math.max(cam.z,.8);cam.x=bw/2-(node.x+node.w/2)*cam.z;cam.y=bh/2-(node.y+node.h/2)*cam.z;}dirty();}
    function cycle(dir){const i=g.nodes.findIndex(a=>a.id===sel),N=g.nodes.length;if(N)select(g.nodes[(i<0?(dir>0?0:N-1):(i+dir+N)%N)],true);}
    function change(next){if(actions.onEdit)actions.onEdit(next);dirty();}
    const canPatch=!!actions.onPatchNode&&!locked,canEdit=(canPatch||!!actions.onEdit)&&!locked,canCreate=!!actions.onCreateNode&&!locked;
    const canDeleteNode=!!actions.onDeleteNode&&!locked;
    const writable=!!actions.onEdit&&!locked;
    const show=g&&(preview||g);
    // ------------------------------------------------------------ connect --
    // New links leave a card by its port (right edge in LR, bottom in TB) and land on any card.
    // Everything here reads the committed geometry `g`: no layout or preview runs per event.
    const canConnect=!!actions.onConnect&&!locked&&mode==="view"&&!!g;
    const nodeAt=(sx,sy)=>{
      const x=(sx-cam.x)/cam.z,y=(sy-cam.y)/cam.z;
      return g.nodes.slice().reverse().find(n=>x>=n.x&&x<=n.x+n.w&&y>=n.y&&y<=n.y+n.h)||null;
    };
    // Every card in view has a handle at every zoom. Which one a press means is geometric and
    // deterministic: the nearest handle disc wins (a tie goes to the card painted on top), and a
    // press that lands inside a card nearer to that card's centre than to the handle is the card's
    // own drag, so the visible interior of even a tiny card stays draggable. Handles outside the
    // viewport are culled, like the painter does.
    const portRadius=n=>clamp(n.w*cam.z*.3,PORT_MIN,PORT_HIT);
    function portAt(sx,sy){
      let best=null,bd=Infinity;
      for(let i=g.nodes.length-1;i>=0;i--){
        const n=g.nodes[i],p=arch.portOf(n,g.direction),px=cam.x+p.x*cam.z,py=cam.y+p.y*cam.z;
        if(px<-8||px>bw+8||py<-8||py>bh+8)continue;
        const d=Math.hypot(sx-px,sy-py);
        if(d<=portRadius(n)&&d<bd){best=n;bd=d;}
      }
      if(!best)return null;
      const top=nodeAt(sx,sy);
      if(top&&Math.hypot(sx-(cam.x+(top.x+top.w/2)*cam.z),sy-(cam.y+(top.y+top.h/2)*cam.z))<bd)return null;
      return best;
    }
    // "ok", or why a link cannot be made. Only the SAME direction is a duplicate: the reverse
    // edge is a different, valid connection.
    function linkCheck(from,to){
      if(!doc||!to)return "none";
      if(from===to)return "self";
      if(!doc.nodes.some(n=>n.id===from)||!doc.nodes.some(n=>n.id===to))return "none";
      if(doc.edges.some(e=>e.from===from&&e.to===to))return "dup";
      return "ok";
    }
    function aim(x,y){
      if(!link)return;
      const t=nodeAt(x,y);link.x=x;link.y=y;link.target=t?t.id:null;
    }
    function arm(from){
      if(!canConnect||!g||!g.nodes.some(n=>n.id===from))return;
      cancel();
      if(link&&link.mode==="armed")link.from=from;
      else{link={from,mode:"armed",x:null,y:null,moved:false,target:null,cand:null,restore:expanded};}
      link.mode="armed";link.x=null;link.y=null;link.target=null;link.cand=null;
      expanded=false;flash="";dirty();
    }
    // The single place that reaches the callback. The gesture is released before the call, so
    // a repeated release can never send the same link twice; only `true` counts as created.
    function commitLink(from,to){
      dropLink();
      if(!canConnect||linkCheck(from,to)!=="ok"){dirty();return false;}
      let made=false;
      try{made=actions.onConnect(from,to)===true;}catch(_){made=false;}
      flash=made?"":"No se pudo crear la conexión.";
      dirty();return made;
    }
    function reveal(n){
      const l=cam.x+n.x*cam.z,t=cam.y+n.y*cam.z,r=l+n.w*cam.z,b=t+n.h*cam.z;
      if(l<0||t<0||r>bw||b>bh){auto=false;cam.x=bw/2-(n.x+n.w/2)*cam.z;cam.y=bh/2-(n.y+n.h/2)*cam.z;}
    }
    // Armed link, keyboard: arrows pick the next candidate card (never the origin), Enter links.
    function candidate(dir){
      const list=g.nodes.filter(n=>n.id!==link.from);if(!list.length)return;
      const i=list.findIndex(n=>n.id===link.cand),N=list.length;
      const n=list[i<0?(dir>0?0:N-1):(i+dir+N)%N];
      link.cand=n.id;link.target=n.id;link.x=null;link.y=null;reveal(n);dirty();
    }
    // What the person is told while linking; also the reason a drop would be refused.
    function linkHint(){
      if(!link||!doc)return "";
      const from=doc.nodes.find(n=>n.id===link.from),name=from?"«"+art.short(from.label,12,150)+"»":"";
      const why=link.target?linkCheck(link.from,link.target):"none";
      if(why==="self")return "No se conecta consigo mismo";
      if(why==="dup")return "Ya existe esa conexión";
      if(why==="ok")return link.mode==="armed"?"Soltá o pulsá Intro para conectar":"Soltá sobre el nodo para conectar";
      return link.mode==="armed"?"Elegí el destino de "+name+" · Esc cancela":"Soltá sobre otro nodo · Esc cancela";
    }
    function move(e){
      if(pan){auto=false;cam.x=pan.cx+(e.x-pan.x);cam.y=pan.cy+(e.y-pan.y);movedCamera();return;}
      if(middleDown)return;   // a middle press never moves a card or the camera through a left drag
      if(link){
        if(link.mode==="drag"){
          if(!link.moved&&Math.hypot(e.x-link.x0,e.y-link.y0)<3)return;
          link.moved=true;aim(e.x,e.y);dirty();
        }else{const before=link.target;aim(e.x,e.y);if(link.target!==before){fastPulse();dirty();}}
        return;
      }
      if(!drag)return;
      const dx=e.x-drag.x,dy=e.y-drag.y; if(!drag.moved&&Math.hypot(dx,dy)<3)return;
      drag.moved=true;auto=false;
      if(drag.node&&writable){
        const px=drag.node.x+dx/cam.z,py=drag.node.y+dy/cam.z;
        if(px===drag.px&&py===drag.py)return;drag.px=px;drag.py=py;
        // Preview only: move the card, its group and its incident edges over the immutable
        // base geometry. The full Sugiyama pass runs once, when the gesture confirms.
        preview=arch.preview(doc,g,drag.node.id,px,py);
        dirty();
      }else{cam.x=drag.cx+dx;cam.y=drag.cy+dy;movedCamera();}
    }
    const history=(redo)=>{cancel();dropLink();if(!locked&&(redo?model.canRedo:model.canUndo)){const cb=redo?actions.onRedo:actions.onUndo;if(cb)cb();}dirty();};
    // ------------------------------------------------------------ editors --
    function startEdit(node){
      if(!canEdit)return;
      dropLink();
      editor.SetText(node.label);techEd.SetText(node.tech||"");descEd.SetText(node.description||"");
      draft={kind:node.kind,status:node.status||"",group:node.group===undefined||node.group===""?null:node.group};
      formError="";mode="edit";refresh();
    }
    function startCreate(){
      if(!canCreate)return;
      dropLink();
      editor.SetText("");techEd.SetText("");descEd.SetText("");
      draft={kind:"service",status:"",group:null};formError="";flash="";mode="create";refresh();
    }
    function closeForm(){mode="view";formError="";refresh();}
    function saveEdit(){
      if(mode!=="edit"||!picked||locked)return;
      const node=picked,label=cut(editor.Text().trim(),LIMIT.label);
      if(!label){formError="Escribí un nombre.";refresh();return;}
      if(!canPatch){
        if(label!==node.label&&actions.onEdit){mode="view";formError="";change(arch.rename(doc,node.id,label));}
        else closeForm();
        return;
      }
      // Only what changed is sent; a cleared optional field travels as null.
      const f={},nullable=(v)=>v===undefined||v===""?null:v;
      if(label!==node.label)f.label=label;
      if(draft.kind!==node.kind)f.kind=draft.kind;
      if(nullable(draft.status)!==nullable(node.status))f.status=nullable(draft.status);
      if(nullable(draft.group)!==nullable(node.group))f.group=nullable(draft.group);
      const tech=cut(techEd.Text().trim(),LIMIT.tech),text=cut(descEd.Text().trim(),LIMIT.description);
      if(tech!==(node.tech||""))f.tech=tech||null;
      if(text!==(node.description||""))f.description=text||null;
      if(!Object.keys(f).length){closeForm();return;}
      if(actions.onPatchNode(node.id,f)===false){formError="No se pudo guardar el cambio.";refresh();return;}
      mode="view";formError="";dirty();
    }
    function saveCreate(){
      if(mode!=="create"||!canCreate)return;
      const label=cut(editor.Text().trim(),LIMIT.label);
      if(!label){formError="Escribí un nombre.";refresh();return;}
      const f={label,kind:draft.kind};
      if(draft.status)f.status=draft.status;
      if(draft.group!==null&&draft.group!==undefined)f.group=draft.group;
      const tech=cut(techEd.Text().trim(),LIMIT.tech),text=cut(descEd.Text().trim(),LIMIT.description);
      if(tech)f.tech=tech;if(text)f.description=text;
      if(g){f.x=Math.round((bw/2-cam.x)/cam.z-NODE_W/2);f.y=Math.round((bh/2-cam.y)/cam.z-NODE_H/2);}
      const made=actions.onCreateNode(f);
      if(made===false){formError="No se pudo agregar el nodo.";refresh();return;}
      pendingSelect=typeof made==="string"||typeof made==="number"?made:made&&made.id!==undefined?made.id:null;
      mode="view";formError="";dirty();
    }
    function share(){
      if(!g||!actions.onExport)return;
      const vp={x:-cam.x/cam.z,y:-cam.y/cam.z,w:bw/cam.z,h:bh/cam.z,zoom:cam.z};
      flash=actions.onExport({theme:dark?"dark":"light",viewport:vp})===false?"No se pudo compartir la captura.":"";
      refresh();
    }
    // -------------------------------------------------------------- delete --
    // The trash opens a card; nothing is ever removed from a single press on the toolbar or the
    // board. Escape, a document/board/lock change and Cancelar close it without calling back.
    function openDelete(){
      if(!g||!actions.onDelete||locked)return;
      cancel();dropLink();delNode=null;mode="view";formError="";flash="";del={mode:"one"};refresh();
    }
    function closeDelete(){if(!del)return;del=null;refresh();}
    function confirmDelete(){
      if(!del||!actions.onDelete)return;
      const ask=del.mode;
      let done=false;
      try{done=actions.onDelete(ask)===true;}catch(_){done=false;}
      del=null;
      if(done){dropLink();sel=null;expanded=null;mode="view";formError="";flash="";page=0;}
      else flash="No se pudo eliminar.";
      dirty();
    }
    // Node deletion shares the card style but not the state: only one confirmation is open, and
    // the Delete/Backspace key opens the same card (never a direct delete).
    function openNodeDelete(id){
      if(!actions.onDeleteNode||locked)return;
      const node=g&&g.nodes.find(n=>n.id===id);
      if(!node)return;
      cancel();dropLink();del=null;mode="view";formError="";flash="";delNode={id:node.id};refresh();
    }
    function closeNodeDelete(){if(!delNode)return;delNode=null;refresh();}
    function confirmNodeDelete(){
      if(!delNode||!actions.onDeleteNode)return;
      const id=delNode.id;
      let done=false;
      try{done=actions.onDeleteNode(id)===true;}catch(_){done=false;}
      delNode=null;
      if(done){dropLink();sel=null;expanded=null;mode="view";formError="";flash="";page=0;}
      else flash="No se pudo eliminar el nodo.";
      dirty();
    }
    // ---------------------------------------------------------- components --
    const tone=(name)=>theme.pick(theme.tones,dark)[name];
    const tool=(k,icon,label,run,disabled=false,on=false,exact=false,size=30)=>iconButton(ui,glyphs,{key:"arch-"+k,icon,label,on,disabled,exact,color:C.ink,
      fill:"#00000000",onFill:C.chipOn,ring:C.chipOnRim,hover:C.chipHover,onPress:fn(run),size});
    function chip(k,text,on,run,dot){
      const label=text+(on?" (seleccionado)":"");
      return ui.box({key:k,role:"button",focusable:true,label,help:text,px:8,py:3,radius:7,fill:ui.hex(on?C.chipOn:C.chip),
        border:ui.hex(on?C.chipOnRim:C.chipRim),borderWidth:on?2:1,hover:ui.hex(C.chipHover),onPress:fn(run)},
        [ui.row({gap:5,align:"center"},[...(dot?[ui.box({w:8,h:8,radius:4,fill:ui.hex(dot)},[])]:[]),txt(text,11)])]);
    }
    const caption=(s)=>txt(s,10,ui.hex(C.faint),{weight:"medium"});
    function form(prefix,all,width){
      const create=prefix==="new",rows=[];
      const nameKey=create?"arch-new-name":"arch-name",p=create?"arch-new-":"arch-";
      rows.push(caption("NOMBRE"),ui.field({key:nameKey,editor,w:width,size:"small",label:"Nombre del nodo",placeholder:"Nombre",
        invalid:!!formError&&!editor.Text().trim(),onSubmit:fn(create?saveCreate:saveEdit)}));
      if(all){
        rows.push(caption("TIPO"),ui.row({gap:4,wrap:true},arch.NODE_KINDS.map(kd=>
          chip(p+"kind-"+kd,KIND_LABEL[kd]||kd,draft.kind===kd,()=>{draft={...draft,kind:kd};refresh();},tone(art.kinds[kd][0])))));
        rows.push(caption("ESTADO"),ui.row({gap:4,wrap:true},[
          chip(p+"status-none","Sin estado",!draft.status,()=>{draft={...draft,status:""};refresh();}),
          ...arch.STATUSES.map(st=>chip(p+"status-"+st,STATUS_LABEL[st]||st,draft.status===st,()=>{draft={...draft,status:st};refresh();},tone(STATUS_TONE[st])))]));
        if(g&&g.groups.length)rows.push(caption("GRUPO"),ui.row({gap:4,wrap:true},[
          chip(p+"group-none","Sin grupo",draft.group===null,()=>{draft={...draft,group:null};refresh();}),
          ...g.groups.map((gr,i)=>chip(p+"group-"+i,art.short(gr.label||String(gr.id),11,120),draft.group===gr.id,()=>{draft={...draft,group:gr.id};refresh();}))]));
        rows.push(caption("TECNOLOGÍA"),ui.field({key:p+"tech",editor:techEd,w:width,size:"small",label:"Tecnología",placeholder:"Go, PostgreSQL…"}),
          caption("DESCRIPCIÓN"),// A multiline field takes no ControlSize here: the host rejects a string for `size` on it.
          ui.field({key:p+"desc",editor:descEd,w:width,label:"Descripción",placeholder:"Qué hace este nodo",multiline:true,minH:64,maxH:132}));
      }
      if(formError)rows.push(txt(formError,12,ui.hex(C.error),{role:"alert"}));
      rows.push(ui.row({gap:6,pt:2},[
        btn(create?"new-save":"save",create?"Agregar":"Guardar",create?"Agregar el nodo al diagrama":"Confirmar los cambios",create?saveCreate:saveEdit,false,{variant:"primary"}),
        btn(create?"new-cancel":"cancel","Cancelar",create?"Descartar el nodo nuevo":"Descartar los cambios",closeForm)]));
      return rows;
    }
    const cardW=Math.max(180,Math.min(compact?300:288,w-24)),inner=cardW-24;
    // The no-op press makes the card a hit target. Without it a click on its padding, or on the
    // empty part of the multiline field, fell through to the board and cleared the selection.
    const cardStyle={w:cardW,pin:{top:12,right:12},pad:12,gap:8,fill:ui.hex(C.card),border:ui.hex(C.rim),radius:12,shadow:"floating",
      maxH:Math.max(120,bh-24),scrollY:true,onPress:fn(()=>{})};
    function inspector(node){
      const open=expanded===null?!compact:expanded,color=art.tone(node,dark);
      const icon=iconImage(node.kind);
      const tile=icon===null||icon===undefined?ui.box({w:28,h:28,radius:8,fill:ui.hex(color)},[]):ui.image({image:icon,w:28,h:28,radius:8,fit:"fill",placeholder:ui.hex(color)});
      if(!open){
        return ui.box({key:"arch-detail",role:"button",focusable:true,label:"Mostrar el detalle de "+node.label,help:"Mostrar el detalle del nodo",
          pin:{top:12,right:12},maxW:Math.max(140,w-24),px:7,py:6,radius:10,fill:ui.hex(C.card),border:ui.hex(C.rim),shadow:"floating",
          hover:ui.hex(C.chipHover),onPress:fn(()=>{expanded=true;refresh();})},
          [ui.row({gap:8,align:"center"},[tile,txt(node.label,13,ink,{weight:"semibold",truncate:true,shrink:true,maxW:Math.max(70,w-130)}),txt("▾",11,muted)])]);
      }
      const head=ui.row({gap:8,align:"center"},[tile,
        ui.col({grow:1,shrink:true,gap:0},[txt(node.label,15,ink,{weight:"semibold",truncate:true})]),
        tool("detail","up","Plegar el detalle del nodo",()=>{expanded=false;refresh();},false,false,false,26),
        ...(actions.onDeleteNode?[tool("delete-node","trash","Eliminar este nodo",()=>openNodeDelete(node.id),locked,false,true,28)]:[]),
        tool("close","close","Cerrar el detalle (Escape)",()=>select(null),false,false,false,26)]);
      const rows=[head];
      if(mode==="edit")rows.push(...form("edit",canPatch,inner));
      else{
        const meta=[chip0(KIND_LABEL[node.kind]||node.kind,color)];
        if(node.status)meta.push(chip0(STATUS_LABEL[node.status]||node.status,tone(STATUS_TONE[node.status]||"gray"),true));
        const gr=node.group!==undefined&&g.groups.find(x=>x.id===node.group);
        if(gr)meta.push(txt(art.short(gr.label||String(gr.id),11,150),11,muted));
        rows.push(ui.row({gap:6,wrap:true,align:"center"},meta));
        if(node.tech)rows.push(txt(node.tech,12,muted,{mono:true,selectable:true}));
        rows.push(txt(node.description||"Sin descripción.",12.5,node.description?ink:muted,{lineHeight:18,selectable:true,w:inner}));
        const acts=[];
        if(locked&&(actions.onEdit||actions.onPatchNode||actions.onConnect))rows.push(txt("Solo lectura: desbloqueá la edición para modificar.",11,muted));
        if(canEdit)acts.push(btn("rename",canPatch?"Editar":"Renombrar",canPatch?"Editar este nodo (Enter)":"Cambiar el nombre de este nodo",()=>startEdit(node)));
        if(actions.onConnect)acts.push(btn("connect","Conectar",locked?"Desbloqueá la edición para conectar nodos":"Elegir el nodo de destino de una conexión nueva (C)",()=>arm(node.id),locked||!canConnect));
        if(actions.onAsk)acts.push(btn("ask","Preguntar","Preguntar al agente por este nodo",()=>actions.onAsk(node.id)));
        if(acts.length)rows.push(ui.row({gap:6,pt:2},acts));
      }
      return ui.col({key:"arch-inspector",...cardStyle},rows);
    }
    // A small tinted label: kind or status, in the node's own tone.
    function chip0(text,color,dot){
      return ui.box({px:7,py:2,radius:6,fill:ui.hex(color+(dark?"26":"1a"))},[ui.row({gap:5,align:"center"},[
        ...(dot?[ui.box({w:6,h:6,radius:3,fill:ui.hex(color)},[])]:[]),txt(text,11,ui.hex(color),{weight:"medium"})])]);
    }
    function creator(){
      return ui.col({key:"arch-create",...cardStyle},[
        ui.row({align:"center"},[txt("Nuevo nodo",15,ink,{weight:"semibold",grow:1}),tool("new-close","close","Cerrar sin agregar",closeForm,false,false,false,26)]),
        ...form("new",true,inner)]);
    }
    // The confirmation reuses the inspector card (same pin, width and shadow). "all" is only a
    // second step of the same card; Cancelar and Escape always leave the Store untouched.
    function deleteCard(){
      const all=del.mode==="all",n=model.count;
      const title=all?"Eliminar los "+n+" diagramas":"Eliminar \u201c"+(doc&&doc.title||"el diagrama")+"\u201d";
      const body=all?"Se quitarán todos los diagramas de este tablero. No se puede deshacer."
        :"Se quitará del tablero. No se puede deshacer.";
      const rows=[txt(title,15,ink,{weight:"semibold",truncate:true,w:inner}),
        txt(body,12.5,ink,{lineHeight:18,w:inner})];
      if(!all&&n>1)rows.push(ui.row({gap:6},[btn("delete-all","Eliminar todos los "+n,"Quitar todos los diagramas de este tablero",()=>{del={mode:"all"};refresh();},false,{variant:"ghost"})]));
      rows.push(ui.row({gap:6,pt:2},[
        btn("delete-cancel","Cancelar","Cerrar sin eliminar nada",closeDelete),
        btn("delete-confirm","Eliminar",all?"Eliminar todos los diagramas del tablero":"Eliminar este diagrama del tablero",confirmDelete,false,{variant:"primary"})]));
      return ui.col({key:"arch-delete-card",...cardStyle},rows);
    }
    function nodeDeleteCard(){
      const node=delNode&&g?g.nodes.find(n=>n.id===delNode.id):null;
      const name=node&&node.label?node.label:delNode.id;
      return ui.col({key:"arch-delete-node-card",...cardStyle},[
        txt("Eliminar \u201c"+name+"\u201d",15,ink,{weight:"semibold",truncate:true,w:inner}),
        txt("Se quitará el nodo y sus conexiones. Se puede deshacer.",12.5,ink,{lineHeight:18,w:inner}),
        ui.row({gap:6,pt:2},[
          btn("delete-node-cancel","Cancelar","Cerrar sin eliminar el nodo",closeNodeDelete),
          btn("delete-node-confirm","Eliminar","Eliminar este nodo y sus conexiones",confirmNodeDelete,false,{variant:"primary"})])]);
    }
    // -------------------------------------------------------------- board --
    const overlays=[];
    if(delNode)overlays.push(nodeDeleteCard());
    else if(del)overlays.push(deleteCard());
    else if(g&&mode!=="create"&&picked)overlays.push(inspector(picked));
    if(!del&&!delNode&&mode==="create"&&canCreate)overlays.push(creator());
    if(show){
      // The minimap always describes the committed document; while a drag is in progress it is
      // drawn as a coarse overview, so its paths are not rebuilt or re-emitted every event.
      // The connect layer is opt-in: without `onConnect` (or while locked) the options carry no
      // `link`, so the image is the legacy one.
      if(settleRev!==rev){settleRev=rev;settleRearm();}   // a new revision restarts the schedule
      const fast=fastNow(writable);
      const fscale=fast?fastScaleFor(bw,bh):1;
      // The connect layer uses screen-point marks: at rest and during a link drag it is drawn
      // (so the line and target follow the pointer); other fast frames omit it. A fast SVG lives
      // in a scaled coordinate space (then the host stretches it back), so free pointer
      // coordinates are scaled too and mark sizes use linkScale.
      const linkDragging=!!link&&link.mode==="drag";
      const linkOpt=canConnect&&(!fast||linkDragging||(!!link&&link.mode==="armed"))?{all:true,source:link?link.from:null,
        x:link&&link.x!==null&&link.x!==undefined?(fast?link.x*fscale:link.x):link?link.x:null,
        y:link&&link.y!==null&&link.y!==undefined?(fast?link.y*fscale:link.y):link?link.y:null,
        target:link?link.target:null,ok:!!link&&!!link.target&&linkCheck(link.from,link.target)==="ok"}:undefined;
      // The version carries an "f" while fast, so it can never collide with the full frame of the
      // same revision; the restore is a new revision.
      const want=rev+(fast?"f":"")+(dark?"d":"l");
      const fw=fast?Math.max(1,Math.round(bw*fscale)):bw,fh=fast?Math.max(1,Math.round(bh*fscale)):bh;
      const fcam=fast?{x:cam.x*fscale,y:cam.y*fscale,z:cam.z*fscale}:cam;
      const image=frame.pick(want,()=>{
        // pick() promotes the previous pending frame before calling make() for the next one:
        // keep that promoted frame's camera before pendingBake is overwritten.
        if(pendingBake&&frame.version===pendingBake.version&&frame.image!=null)baked=pendingBake;
        pendingBake={version:want,x:cam.x,y:cam.y,z:cam.z};
        return images.FromSvg(art.svg(show,fw,fh,fcam,sel,{mini:g,interact:!!drag||(!!link&&link.mode==="drag"),dark,fast,displayZoom:cam.z,...(linkOpt?{link:linkOpt,...(fast?{linkScale:fscale}:{})}:{})}));
      });
      if(pendingBake&&frame.version===pendingBake.version&&frame.image!=null)baked=pendingBake;
      // See settleLater: a pending frame gets another render on a finite schedule.
      if(framePending())settleLater();else settleStep=0;
      // Pure translation (pan) keeps the bitmap's width and height: the host draws it instantly
      // with a shifted pin. Zoom changes use fast frames (see fastNow) because changing an
      // image's size triggers a host crossfade that would dim the preview.
      const previewing=!!baked&&baked.version===frame.version&&image!=null&&baked.z===cam.z&&(baked.x!==cam.x||baked.y!==cam.y);
      let previewNode=null;
      if(previewing){
        previewNode=ui.image({key:"arch-preview",image,w:bw,h:bh,fit:"fill",pin:{left:cam.x-baked.x,top:cam.y-baked.y}});
      }
      overlays.unshift(ui.surface({key:"arch-board",w:bw,h:bh,...(previewing?{}:{image}),fit:"fill",placeholder:ui.hex("#00000000"),focusable:true,cursor:pan||(link&&link.mode==="drag")?"grabbing":"grab",
        label:"Mapa de arquitectura. Flecha derecha o izquierda: seleccionar nodo. Intro: editar. C: conectar. F: ajustar. Más o menos: zoom.",
        onPointerDown:fn(e=>{
          // A held middle button is a temporary Mano: it pans only, over a card or the paper,
          // with the pen selected and on a locked board, and never opens a node drag.
          if(e.button==="middle"){
            middleDown=true;
            if(!drag&&!(link&&link.mode==="drag"))pan={x:e.x,y:e.y,cx:cam.x,cy:cam.y};
            return;
          }
          if(e.button!=="left"||pan||middleDown)return;
          if(e.x>=bw-(bw<420?86:124)-12&&e.x<=bw-12&&e.y>=bh-(bw<420?51:69)-12&&e.y<=bh-12)return;
          if(link&&link.mode==="drag")return;
          if(link){   // armed: a click on a card links it; its own port, or the paper, cancels
            const t=nodeAt(e.x,e.y),own=portAt(e.x,e.y);
            if(t&&t.id!==link.from){
              if(linkCheck(link.from,t.id)==="ok")commitLink(link.from,t.id);
              else{link.target=t.id;link.x=e.x;link.y=e.y;dirty();}   // refused: stays armed, says why
              return;
            }
            if(t||(own&&own.id===link.from)){dropLink();dirty();return;}
            dropLink();dirty();
          }else if(canConnect){
            const n=portAt(e.x,e.y);
            if(n){link={from:n.id,mode:"drag",x:e.x,y:e.y,x0:e.x,y0:e.y,moved:false,target:null,cand:null};drag=null;dirty();return;}
          }
          const node=nodeAt(e.x,e.y);
          drag={node,x:e.x,y:e.y,cx:cam.x,cy:cam.y,px:node?node.x:0,py:node?node.y:0};if(node)select(node);
        }),onPointerMove:fn(move),onPointerUp:fn(e=>{
          if(e.button==="middle"||(middleDown&&(!e.button||e.button==="none"))){middleDown=false;pan=null;endCamera();return;}
          const wasFast=fastActive;   // a release always ends the fast frame, even for a click
          fastActive=false;
          if(link&&link.mode==="drag"){
            // Only the left button drops a link; any other releases it without writing.
            if(e.button&&e.button!=="left"&&e.button!=="none"){dropLink();dirty();return;}
            const l=link;aim(e.x,e.y);
            if(!l.moved&&Math.hypot(e.x-l.x0,e.y-l.y0)<3){arm(l.from);return;}   // a click on the port arms it
            const to=l.target;dropLink();
            if(to&&linkCheck(l.from,to)==="ok")commitLink(l.from,to);else dirty();
            return;
          }
          if(pan||middleDown){if(wasFast)dirty();return;}
          if(!drag||(e.button&&e.button!=="left"&&e.button!=="none")){if(wasFast)dirty();return;}
          move(e);const d=drag;cancel();
          if(d.node&&(d.px!==d.node.x||d.py!==d.node.y))change(arch.move(doc,d.node.id,d.px,d.py));
          else if(!d.node&&!d.moved)select(null);else dirty();
        }),onScroll:fn(e=>{
          // Ctrl/Cmd/Meta+wheel is inert in the panel (the host consumes it at the app root as a
          // magnify); an unmodified wheel or trackpad pans.
          if(e.mod||e.ctrl||e.meta)return;
          cancel();auto=false;cam.x-=e.dx;cam.y-=e.dy;movedCamera();
        }),
        onKeyDown:fn(e=>{const k=e.key.toLowerCase(),bare=!e.mod&&!e.ctrl&&!e.meta&&!e.alt;
          // Escape closes the node confirmation first, then the diagram one, before any
          // other gesture.
          if(delNode&&k==="escape"){delNode=null;refresh();return;}
          if(del&&k==="escape"){del=null;refresh();return;}
          if(link&&(k==="escape"||(link.mode==="armed"&&k==="c"&&bare))){cancel();dropLink();dirty();return;}
          if(link&&link.mode==="armed"){
            if(k==="right"||k==="arrowright"){candidate(1);return;}
            if(k==="left"||k==="arrowleft"){candidate(-1);return;}
            // A refused candidate (same card, existing link) keeps the gesture armed and says why.
            if(k==="enter"){if(link.cand!==null&&link.cand!==undefined&&linkCheck(link.from,link.cand)==="ok")commitLink(link.from,link.cand);return;}
          }
          if(k==="escape"){cancel();if(mode!=="view"){closeForm();}else select(null);}
          else if((k==="delete"||k==="backspace")&&bare&&picked&&canDeleteNode&&mode==="view"&&!link&&!drag&&!pan&&!del&&!delNode)openNodeDelete(picked.id);
          else if(k==="c"&&bare&&picked&&canConnect)arm(picked.id);
          else if(e.mod&&k==="z")history(!!e.shift);
          else if(k==="right"||k==="arrowright")cycle(1);else if(k==="left"||k==="arrowleft")cycle(-1);
          else if(k==="enter"&&picked&&canEdit&&mode==="view")startEdit(picked);
          else if(k==="+"||k==="=")zoom(ZSTEP);else if(k==="-")zoom(1/ZSTEP);
          else if(k==="f"){cancel();fit(false);auto=false;fastPulse();dirty();}})}));
      // The surface owns input. During camera motion the last settled bitmap is drawn underneath
      // it with the live camera transform; at rest the previous opaque raster covers upload gaps.
      if(previewing){
        overlays.unshift(previewNode);
      }else if(frame.previous!=null){
        overlays.unshift(ui.image({key:"arch-frame",image:frame.previous,w:bw,h:bh,fit:"fill",pin:{left:0,top:0}}));
      }
    }else{
      overlays.unshift(ui.col({pad:20,gap:10,w:Math.max(1,bw-24)},[txt("Todavía no hay diagramas",18,ink),
        txt(canCreate?"Agregá un primer nodo o pedile al agente un mapa de arquitectura.":"Pedile al agente un mapa de arquitectura para este proyecto.",13,muted),
        ...(canCreate&&mode!=="create"?[ui.row({},[btn("add-empty","+ Agregar nodo","Crear el primer nodo del diagrama",startCreate,false,{variant:"primary"})])]:[])]));
    }
    // ------------------------------------------------------------ toolbar --
    const sub=(locked?"Solo lectura   ·   ":"")+(g?`${g.nodes.length} nodos   ·   ${g.edges.length} conexiones   ·   ${g.groups.length} grupos`:"MAPA DE SISTEMAS");
    const heading=ui.col({grow:1,shrink:true,minW:0,gap:1},[
      txt(doc&&doc.title||"Arquitectura del proyecto",15,ink,{weight:"semibold",truncate:true}),
      (()=>{const hint=link?linkHint():"";
        return txt(hint||flash||sub,11,hint?ink:flash?ui.hex(C.error):muted,{truncate:true});})()]);
    const nav=model.count>1?[btn("prev","‹","Diagrama anterior",()=>actions.onPrev(),!actions.onPrev||model.index<=0,{variant:"ghost",w:28}),
      txt(`${model.index+1}/${model.count}`,11,muted),
      btn("next","›","Diagrama siguiente",()=>actions.onNext(),!actions.onNext||model.index>=model.count-1,{variant:"ghost",w:28})]:[];
    // The trash lives in the existing bar, next to the diagram navigation, and is disabled with
    // the lock. It only opens the confirmation card: the Store is written after Eliminar.
    const delBtn=g&&actions.onDelete?[tool("delete","trash",
      model.count>1?"Eliminar diagramas del tablero (con confirmación)":"Eliminar el diagrama (con confirmación)",
      openDelete,locked,false,true)]:[];
    const lockHelp=locked?"Edición bloqueada (solo lectura). Tocá para desbloquear":"Bloquear edición (solo lectura)";
    // [−] [N %] [+] [Ajustar]: zoom never writes, so the lock leaves all four enabled. On narrow
    // panels Ajustar is an icon (same key and label) and Compartir moves to the title row.
    const pct=Math.round(cam.z*100)+"%";
    const fitRun=()=>{cancel();auto=false;fit(false);fastPulse();dirty();};
    const view1=g?[tool("zoom-out","minus","Alejar (−)",()=>zoom(1/ZSTEP),cam.z<=ZMIN*1.0001,false,true,28),
      btn("zoom",pct,"Zoom actual "+pct+". Tocá para volver al 100 %.",()=>zoom(1/cam.z),false,{variant:"ghost"}),
      tool("zoom-in","plus","Acercar (+)",()=>zoom(ZSTEP),cam.z>=ZMAX/1.0001,false,true,28),
      compact?tool("fit","fit","Ajustar: encuadrar todo el diagrama (F)",fitRun,false,false,true,28)
        :btn("fit","Ajustar","Encuadrar todo el diagrama (F)",fitRun),
      ...(actions.onUndo?[tool("undo","undo","Deshacer edición",()=>history(false),locked||!model.canUndo)]:[]),
      ...(actions.onRedo?[tool("redo","redo","Rehacer edición",()=>history(true),locked||!model.canRedo)]:[]),
      ...(actions.onToggleLock?[tool("lock",locked?"lock":"unlock",lockHelp,()=>{cancel();mode="view";formError="";actions.onToggleLock();dirty();},false,locked,true)]:[])]:[];
    const shareBtn=g&&actions.onExport?[compact?tool("share","share","Compartir una captura del diagrama",share)
      :btn("share","Compartir","Compartir una captura del diagrama",share)]:[];
    const make=[...(actions.onCreateNode?[btn("add","+ Nodo",locked?"Desbloqueá la edición para agregar nodos":"Agregar un nodo al diagrama",startCreate,locked,{variant:"primary"})]:[]),
      // Narrow panels carry the capture icon on the title row so the zoom row fits in 350 pt.
      ...(compact?[]:shareBtn)];
    const bar=compact
      ?ui.col({gap:0,fill:ui.hex(C.bar)},[
          ui.row({h:44,px:10,gap:4,align:"center"},[heading,...nav,...delBtn,...shareBtn]),
          ui.row({h:38,px:8,gap:4,align:"center"},[...view1,ui.spacer({grow:1}),...make])])
      // No spacer nodes here: a spacer takes a share of the free space and starves the title.
      :ui.row({h:49,px:12,gap:4,align:"center",fill:ui.hex(C.bar)},[heading,...nav,...delBtn,
        ui.row({ml:8,gap:4,align:"center"},view1),ui.row({ml:8,gap:4,align:"center"},make)]);
    return ui.col({w,h,clip:true,fill:ui.hex(C.paper)},[bar,ui.box({h:1,fill:ui.hex(C.rim)},[]),
      ui.box({w:bw,h:bh-1,clip:true,fill:ui.hex(C.paper)},overlays)]);
  }
  return {render,reset};
}
module.exports={createArchitectureView};
