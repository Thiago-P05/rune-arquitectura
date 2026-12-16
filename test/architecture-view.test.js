const test=require("node:test"),a=require("node:assert/strict"),Module=require("node:module");
const arch=require("../plugin/architecture-layout"),art=require("../plugin/architecture-art");
const load=Module._load, ui=new Proxy({},{get:(_,k)=>k==="hex"?c=>c:(p,children)=>({p,children:Array.isArray(children)?children:[]})});
Module._load=function(s){return s==="@opencode/ui"?ui:load.apply(this,arguments);};
const view=require("../plugin/architecture-view");Module._load=load;
const {createArchitectureView}=view;
// Every call of the stubbed Images service is recorded: board SVGs carry the dot pattern.
function host(doc,opts={}){
  const editors=[],fires={n:0},svgs=[];
  const newEditor=()=>{const e={v:"",Text(){return this.v;},SetText(v){this.v=v;}};editors.push(e);return e;};
  const edits=[],calls={create:[],patch:[],export:[],lock:0,ask:[]};
  const pending=new Set(),focusHandlers=[];
  const images={FromSvg:s=>{svgs.push(s);if(!opts.async)return s;const id="svg:"+svgs.length;if(s.includes('id="dots"'))pending.add(id);return id;},
    State:id=>opts.async&&typeof id==="string"?{status:pending.has(id)?"loading":"loaded"}:{status:"loaded"},Release(){}};
  const model={key:"a",doc:doc||arch.create({nodes:[{id:"n",label:"Checkout"}]}),locked:!!opts.locked,canUndo:!!opts.canUndo,canRedo:false},props={width:opts.width||500,height:opts.height||500};
  const theme={dark:opts.dark!==false,handlers:[]};
  const services={Images:images};
  if(!opts.noTheme)services.Theme={IsDark:()=>theme.dark,Changed:{Connect(f){theme.handlers.push(f);return {};}}};
  const ctx={GetService:n=>services[n],CreateEditor:newEditor,CreateSignal:()=>({Fire(){fires.n++;}}),FocusChanged:{Connect(f){focusHandlers.push(f);return {};}}};
  const actions={onEdit:n=>{edits.push(n);model.doc=n;},...(opts.actions||{})};
  const v=createArchitectureView(ctx,actions);
  const view={Handler:f=>f};if(opts.viewDark!==undefined)view.dark=opts.viewDark;
  function render(){const t=v.render(view,props,model), keys={}, texts=[];
    function visit(t){if(typeof t.p==="string")texts.push(t.p);else if(t.p&&t.p.key)keys[t.p.key]=t.p;t.children.forEach(visit);}visit(t);keys.__texts=texts;keys.__tree=t;return keys;}
  const boards=()=>svgs.filter(s=>s.includes('id="dots"'));
  return {editor:editors[0],tech:editors[1],desc:editors[2],edits,model,props,render,calls,theme,fires,svgs,boards,v,pending,
    complete(id){pending.delete(id);},blur(){focusHandlers.forEach(f=>f(false));}};
}
const tree=(t,out=[])=>{out.push(t);(t.children||[]).forEach(c=>tree(c,out));return out;};
test("drag is one edit at release only; a duplicate release cannot write twice",()=>{
  const h=host(),s=h.render()["arch-board"],e=(x,y)=>({x,y,button:"left"});
  s.onPointerDown(e(250,180));s.onPointerMove(e(275,200));a.equal(h.edits.length,0);
  s.onPointerUp(e(295,215));s.onPointerUp(e(295,215));a.equal(h.edits.length,1);
  a.ok(h.edits[0].nodes[0].x>35);
});
test("switching destination during drag invalidates its handlers",()=>{
  const h=host(),s=h.render()["arch-board"];s.onPointerDown({x:250,y:180,button:"left"});
  h.model.key="other";h.render();s.onPointerUp({x:300,y:220,button:"left"});a.equal(h.edits.length,0);
});
test("node keyboard navigation, folding and explicit rename confirmation",()=>{
  const h=host();h.render()["arch-board"].onKeyDown({key:"ArrowRight"});
  let k=h.render();a.ok(!k["arch-rename"]);k["arch-detail"].onPress();
  h.render()["arch-rename"].onPress();a.equal(h.editor.Text(),"Checkout");
  h.editor.SetText("Entrada");h.render()["arch-save"].onPress();a.equal(h.edits.length,1);
  a.equal(h.edits[0].nodes[0].label,"Entrada");
});
test("agent labels, color, icon and title cannot introduce SVG markup",()=>{
  const g=arch.geometry(arch.create({nodes:[{id:"a",label:"<image/>",color:"__proto__",description:"</svg>",icon:"file:///x"}]}));
  for(const dark of [true,false]){
    const s=art.svg(g,500,500,{x:40,y:50,z:1},null,{dark});a.ok(!s.includes("<image"));a.ok(!s.includes("file:"));a.equal(s.match(/<\/svg>/g).length,1);
  }
});
test("background drag and keyboard zoom affect the camera only; Ajustar restores the full view",()=>{
  const h=host(),k=h.render(),s=k["arch-board"];
  s.onPointerDown({x:3,y:3,button:"left"});s.onPointerUp({x:36,y:25,button:"left"});
  const pan=h.render()["arch-board"].image;a.notEqual(pan,s.image);
  h.render()["arch-board"].onKeyDown({key:"+"});a.notEqual(h.render()["arch-board"].image,pan);
  h.render()["arch-fit"].onPress();a.equal(h.render()["arch-board"].image,s.image);a.equal(h.edits.length,0);
});
test("empty or unchanged name does not emit an edit",()=>{
  const h=host();h.render()["arch-board"].onKeyDown({key:"ArrowRight"});h.render()["arch-detail"].onPress();h.render()["arch-rename"].onPress();
  h.editor.SetText(" ");h.render()["arch-save"].onPress();a.ok(h.render()["arch-save"]);
  h.editor.SetText(" Checkout ");h.render()["arch-save"].onPress();a.equal(h.edits.length,0);
});

test("Ctrl/Cmd/Meta wheel is inert: the Arquitectura panel no longer zooms from a modified scroll",()=>{
  a.equal(view.zoomFactor,undefined);
  const h=host(),s=h.render()["arch-board"],image=s.image,z0=h.render()["arch-zoom"].text;
  for(const ev of [{ctrl:true,precise:false,dy:-1},{mod:true,precise:true,dy:-2},{meta:true,precise:false,dy:1},
                   {ctrl:true,mod:true,precise:true,dx:0,dy:-2},{mod:true,precise:false,dx:6,dy:0}])
    s.onScroll({...ev,x:200,y:200});
  const after=h.render();
  a.equal(after["arch-board"].image,image);
  a.equal(after["arch-zoom"].text,z0);
});

test("a drag preview changes only the dragged node and adds no edit before release",()=>{
  const doc=arch.create({nodes:[{id:"a"},{id:"b"},{id:"c"}],edges:[{from:"a",to:"b"},{from:"b",to:"c"}]});
  const h=host(doc),g=arch.geometry(doc);
  const bw=500,bh=500-83,b=g.bounds,z=Math.min((bw-32)/b.w,(bh-76)/b.h),cam={z,x:(bw-b.w*z)/2-b.x*z,y:(bh-38-b.h*z)/2-b.y*z};
  const n=g.nodes.find(v=>v.id==="a"),sx=cam.x+(n.x+n.w/2)*cam.z,sy=cam.y+(n.y+n.h/2)*cam.z;
  const s=h.render()["arch-board"];
  s.onPointerDown({x:sx,y:sy,button:"left"});
  s.onPointerMove({x:sx+20,y:sy+15});
  s.onPointerMove({x:sx+35,y:sy+25});
  a.equal(h.edits.length,0);
  a.equal(JSON.stringify(h.model.doc),JSON.stringify(doc));
  s.onPointerUp({x:sx+40,y:sy+30,button:"left"});
  a.equal(h.edits.length,1);
  const after=h.edits[0];
  for(const node of after.nodes){
    const before=doc.nodes.find(v=>v.id===node.id);
    if(node.id==="a"){a.ok(node.x!==before.x||node.y!==before.y);}
    else{a.equal(node.x,before.x);a.equal(node.y,before.y);}
  }
});

test("a camera change during a node drag discards the preview without writing",()=>{
  const h=host(),before=JSON.stringify(h.model.doc),s=h.render()["arch-board"];
  s.onPointerDown({x:250,y:180,button:"left"});
  s.onPointerMove({x:280,y:205});
  s.onScroll({precise:true,dx:0,dy:-3,x:280,y:205});
  s.onPointerUp({x:280,y:205,button:"left"});
  a.equal(h.edits.length,0);
  a.equal(JSON.stringify(h.model.doc),before);
});

test("a plain wheel pans, a modified wheel (even horizontal) is inert, and Ajustar restores the view",()=>{
  const h=host(),s=h.render()["arch-board"],initial=s.image;
  s.onScroll({precise:true,dx:0,dy:-3,x:100,y:100});
  a.notEqual(h.render()["arch-board"].image,initial);
  h.render()["arch-fit"].onPress();
  a.equal(h.render()["arch-board"].image,initial);
  s.onScroll({ctrl:true,mod:true,precise:false,dx:6,dy:0,x:100,y:100});
  a.equal(h.render()["arch-board"].image,initial); // no pan, no zoom, no re-render
});

test("plain wheel pans without zoom; a modified wheel leaves the camera exactly where it was",()=>{
  const h=host(null,{width:600,actions:{onExport:o=>{h.calls.export.push(o);return true;}}});
  let k=h.render();
  const z0=k["arch-zoom"].text;
  k["arch-share"].onPress();
  const p0=h.calls.export.at(-1).viewport;
  // A plain vertical wheel (no ctrl/mod) must pan, not zoom: the zoom indicator stays put.
  h.render()["arch-board"].onScroll({precise:true,dx:0,dy:-3,x:120,y:80});
  k=h.render();
  a.equal(k["arch-zoom"].text,z0);
  k["arch-share"].onPress();
  const p1=h.calls.export.at(-1).viewport;
  a.equal(p1.zoom,p0.zoom);
  a.notEqual(p1.y,p0.y);
  // A modified wheel no longer zooms or pans: the exported viewport is identical.
  h.render()["arch-fit"].onPress();
  h.render()["arch-share"].onPress();
  const p2=h.calls.export.at(-1).viewport,before=h.render(),image=before["arch-board"].image;
  for(const ev of [{ctrl:true,mod:true,precise:false,dy:-1},{ctrl:true,mod:true,precise:true,dy:-2},
                   {ctrl:true,mod:true,precise:false,dx:6,dy:0},{meta:true,precise:true,dy:2}])
    h.render()["arch-board"].onScroll({...ev,x:200,y:150});
  k=h.render();
  a.equal(k["arch-board"].image,image);
  a.equal(k["arch-zoom"].text,z0);
  k["arch-share"].onPress();
  const p3=h.calls.export.at(-1).viewport;
  a.deepEqual(p3,p2);
});

// ------------------------------------------------------------------ toolbar --
test("a held middle button pans like Mano: no selection, no edit, no undo entry",()=>{
  const h=host(),s=h.render()["arch-board"],image=s.image;
  s.onPointerDown({button:"middle",x:250,y:180});
  s.onPointerMove({x:300,y:220});
  a.notEqual(h.render()["arch-board"].image,image);
  a.equal(h.edits.length,0);
  a.ok(!h.render()["arch-detail"]);
  s.onPointerUp({button:"middle",x:300,y:220});
  a.equal(h.edits.length,0);
});

test("a middle pan works on a locked board and over a card",()=>{
  const h=host(undefined,{locked:true}),s=h.render()["arch-board"],image=s.image;
  s.onPointerDown({button:"middle",x:250,y:180});
  s.onPointerMove({x:290,y:210});
  s.onPointerUp({button:"middle",x:290,y:210});
  a.notEqual(h.render()["arch-board"].image,image);
  a.equal(h.edits.length,0);
  a.equal(h.calls.lock,0);
});

test("a middle press never moves or confirms an open left-button node drag",()=>{
  const h=host(),s=h.render()["arch-board"];
  s.onPointerDown({button:"left",x:250,y:180});
  s.onPointerMove({x:275,y:200});
  const image=h.render()["arch-board"].image;
  s.onPointerDown({button:"middle",x:300,y:250});
  s.onPointerMove({x:350,y:300});
  a.equal(h.render()["arch-board"].image,image);
  s.onPointerUp({button:"middle",x:350,y:300});
  a.equal(h.edits.length,0);
  s.onPointerUp({button:"left",x:295,y:215});
  a.equal(h.edits.length,1);
});

test("zoom lives in the existing bar as [−][N %][+][Ajustar]; there is no bottom toolbar",()=>{
  const h=host(),k=h.render();
  for(const gone of ["arch-plus","arch-minus"])a.ok(!k[gone],gone);
  a.ok(k["arch-zoom-out"]&&k["arch-zoom-in"]&&k["arch-fit"]&&k["arch-zoom"]);
  const before=h.render()["arch-board"].image;
  h.render()["arch-board"].onScroll({ctrl:true,mod:true,precise:false,dx:0,dy:-1,x:200,y:200});
  a.equal(h.render()["arch-board"].image,before);   // a modified wheel is inert
  h.render()["arch-board"].onKeyDown({key:"+"});a.notEqual(h.render()["arch-board"].image,before);
  h.render()["arch-zoom"].onPress();
  a.equal(h.render()["arch-zoom"].text,"100%");
  // The board takes the whole panel below the toolbar: nothing is stacked underneath it.
  const root=h.render().__tree;a.equal(root.children.length,3);a.equal(root.children[2].p.h,500-84);
});
test("toolbar buttons exist only when their callback is wired; undo/redo follow history",()=>{
  let h=host();let k=h.render();
  for(const gone of ["arch-undo","arch-redo","arch-add","arch-share","arch-lock"])a.ok(!k[gone],gone);
  h=host(null,{canUndo:true,actions:{onUndo(){},onRedo(){},onCreateNode(){},onExport(){},onToggleLock(){}}});k=h.render();
  for(const there of ["arch-undo","arch-redo","arch-add","arch-share","arch-lock"])a.ok(k[there],there);
  a.ok(!k["arch-undo"].disabled&&k["arch-redo"].disabled);
});
test("narrow panels use two toolbar rows and wide ones one, with no fixed side column",()=>{
  const narrow=host(null,{width:350,height:600}).render().__tree,wide=host(null,{width:950,height:600}).render().__tree;
  a.equal(narrow.children[0].p.gap,0);a.equal(narrow.children[0].children.length,2);
  a.equal(wide.children[0].p.h,49);
  for(const root of [narrow,wide])a.equal(root.children[2].p.w,root.p.w);
});

// ----------------------------------------------------------------- inspector --
test("the inspector exists only with a selection: a chip at 350, a card at 950, never a column",()=>{
  let h=host(null,{width:350});let k=h.render();a.ok(!k["arch-inspector"]&&!k["arch-detail"]);
  k["arch-board"].onKeyDown({key:"ArrowRight"});k=h.render();
  a.ok(k["arch-detail"]&&!k["arch-inspector"]);
  k["arch-detail"].onPress();k=h.render();a.ok(k["arch-inspector"]&&k["arch-detail"]);
  k["arch-detail"].onPress();k=h.render();a.ok(!k["arch-inspector"]);
  k["arch-board"].onKeyDown({key:"Escape"});k=h.render();a.ok(!k["arch-detail"]);
  h=host(null,{width:950});k=h.render();a.ok(!k["arch-inspector"]);
  k["arch-board"].onKeyDown({key:"ArrowRight"});k=h.render();
  a.ok(k["arch-inspector"]);a.equal(k["arch-inspector"].pin.right,12);a.ok(k["arch-inspector"].w<=300);
  a.equal(k["arch-board"].w,950);                            // the board is not narrowed
  k["arch-close"].onPress();a.ok(!h.render()["arch-inspector"]);
});
test("the inspector reads naturally: name, kind/status/group, tech and a plain description",()=>{
  const doc=arch.create({groups:[{id:"core",label:"Núcleo"}],nodes:[{id:"api",label:"API de cobro",kind:"service",group:"core",status:"risk",tech:"Go",description:"Valida el pedido y cobra."}]});
  const h=host(doc,{width:950});h.render()["arch-board"].onKeyDown({key:"ArrowRight"});
  const t=h.render().__texts;
  for(const s of ["API de cobro","Servicio","Riesgo","Núcleo","Go","Valida el pedido y cobra."])a.ok(t.includes(s),s);
  a.ok(!t.includes("INSPECTOR DE NODO"));
});
test("rename-only editing needs no patch callback; Ask appears only when wired",()=>{
  let h=host(null,{width:950});h.render()["arch-board"].onKeyDown({key:"ArrowRight"});let k=h.render();
  a.ok(k["arch-rename"]&&!k["arch-ask"]);
  h=host(null,{width:950,actions:{onAsk:id=>h.calls.ask.push(id)}});h.render()["arch-board"].onKeyDown({key:"ArrowRight"});
  h.render()["arch-ask"].onPress();a.deepEqual(h.calls.ask,["n"]);
});
test("onPatchNode receives only the changed fields; cleared optionals travel as null",()=>{
  const doc=arch.create({groups:[{id:"core",label:"Núcleo"}],nodes:[{id:"api",label:"API",kind:"service",group:"core",status:"risk",tech:"Go",description:"Antes."}]});
  const h=host(doc,{width:950,actions:{onPatchNode:(id,f)=>{h.calls.patch.push([id,f]);}}});
  h.render()["arch-board"].onKeyDown({key:"ArrowRight"});
  h.render()["arch-rename"].onPress();
  a.equal(h.editor.Text(),"API");a.equal(h.tech.Text(),"Go");a.equal(h.desc.Text(),"Antes.");
  let k=h.render();a.ok(k["arch-kind-database"]&&k["arch-status-planned"]&&k["arch-group-none"]&&k["arch-tech"]&&k["arch-desc"]);
  k["arch-save"].onPress();a.deepEqual(h.calls.patch,[]);       // nothing changed: nothing sent
  h.render()["arch-rename"].onPress();
  h.editor.SetText("  API de cobro ");h.tech.SetText("");h.desc.SetText("Cobra y valida.");
  k=h.render();k["arch-kind-database"].onPress();k=h.render();k["arch-status-none"].onPress();k=h.render();k["arch-group-none"].onPress();
  h.render()["arch-save"].onPress();
  a.deepEqual(h.calls.patch,[["api",{label:"API de cobro",kind:"database",status:null,group:null,tech:null,description:"Cobra y valida."}]]);
  a.equal(h.edits.length,0);                                    // the old rename path is not used
});
test("a failed patch keeps the form open with an error; an empty name never reaches the callback",()=>{
  const h=host(null,{width:950,actions:{onPatchNode:()=>false}});
  h.render()["arch-board"].onKeyDown({key:"Enter"});h.render()["arch-board"].onKeyDown({key:"ArrowRight"});
  h.render()["arch-board"].onKeyDown({key:"Enter"});
  h.editor.SetText("Otro");h.render()["arch-save"].onPress();
  a.ok(h.render().__texts.includes("No se pudo guardar el cambio."));
  h.editor.SetText("  ");h.render()["arch-save"].onPress();a.ok(h.render().__texts.includes("Escribí un nombre."));
});
test("editing, chips and fields repaint the interface but never rebuild the diagram image",()=>{
  const h=host(null,{width:950,actions:{onPatchNode(){},onCreateNode(){}}});
  h.render()["arch-board"].onKeyDown({key:"ArrowRight"});h.render();
  const base=h.boards().length;
  h.render()["arch-rename"].onPress();let k=h.render();
  k["arch-kind-cache"].onPress();h.render()["arch-status-planned"].onPress();h.editor.SetText("x");h.desc.SetText("larga");
  h.render()["arch-cancel"].onPress();h.render()["arch-add"].onPress();h.render()["arch-new-kind-queue"].onPress();h.render();h.render()["arch-new-cancel"].onPress();h.render();
  a.equal(h.boards().length,base);
});

// -------------------------------------------------------------- create node --
test("+ Nodo opens one card and sends the exact simple payload; it is hidden without a callback",()=>{
  const doc=arch.create({groups:[{id:"core",label:"Núcleo"}],nodes:[{id:"api",label:"API",group:"core"}]});
  let h=host(doc,{width:950});a.ok(!h.render()["arch-add"]);
  h=host(doc,{width:950,actions:{onCreateNode:f=>{h.calls.create.push(f);return "nuevo";}}});
  h.render()["arch-add"].onPress();let k=h.render();a.ok(k["arch-create"]&&!k["arch-inspector"]);
  k["arch-new-save"].onPress();a.ok(h.render().__texts.includes("Escribí un nombre."));a.equal(h.calls.create.length,0);
  h.editor.SetText("  Cola de pagos ");h.tech.SetText("NATS");h.desc.SetText("Entrega los cobros.");
  k=h.render();k["arch-new-kind-queue"].onPress();k=h.render();k["arch-new-status-planned"].onPress();k=h.render();k["arch-new-group-0"].onPress();
  h.render()["arch-new-save"].onPress();
  a.equal(h.calls.create.length,1);
  const f=h.calls.create[0];
  a.deepEqual(Object.keys(f).sort(),["description","group","kind","label","status","tech","x","y"]);
  a.equal(f.label,"Cola de pagos");a.equal(f.kind,"queue");a.equal(f.status,"planned");a.equal(f.group,"core");a.equal(f.tech,"NATS");a.equal(f.description,"Entrega los cobros.");
  a.ok(Number.isInteger(f.x)&&Number.isInteger(f.y));
  a.ok(!h.render()["arch-create"]);
});
test("a minimal create sends only label and kind; false keeps the card open",()=>{
  const doc=arch.create({nodes:[{id:"api",label:"API"}]});
  const h=host(doc,{width:950,actions:{onCreateNode:f=>{h.calls.create.push(f);return false;}}});
  h.render()["arch-add"].onPress();h.editor.SetText("Solo nombre");h.render()["arch-new-save"].onPress();
  a.deepEqual(Object.keys(h.calls.create[0]).sort(),["kind","label","x","y"]);a.equal(h.calls.create[0].kind,"service");
  a.ok(h.render()["arch-create"]);a.ok(h.render().__texts.includes("No se pudo agregar el nodo."));
});
test("the created node is selected when the new document arrives with the id the callback returned",()=>{
  const doc=arch.create({nodes:[{id:"api",label:"API"}]});
  const h=host(doc,{width:950,actions:{onCreateNode:f=>{h.model.doc=arch.create({nodes:[{id:"api",label:"API"},{id:"n2",label:f.label}]});return {id:"n2"};}}});
  h.render()["arch-add"].onPress();h.editor.SetText("Segundo");h.render()["arch-new-save"].onPress();
  const k=h.render();a.ok(k["arch-inspector"]);a.ok(k.__texts.includes("Segundo"));
});
test("an empty board offers the first node only when the callback exists; Escape closes the card",()=>{
  const empty={doc:null};
  let h=host(null,{width:350});h.model.doc=null;let k=h.render();a.ok(!k["arch-board"]&&!k["arch-add-empty"]&&!k["arch-add"]);
  a.ok(k.__texts.includes("Todavía no hay diagramas"));
  h=host(null,{width:350,actions:{onCreateNode:f=>{h.calls.create.push(f);return true;}}});h.model.doc=null;
  k=h.render();a.ok(k["arch-add-empty"]&&k["arch-add"]);
  k["arch-add-empty"].onPress();k=h.render();a.ok(k["arch-create"]);
  h.editor.SetText("Primero");k["arch-new-save"].onPress();
  a.equal(h.calls.create.length,1);a.ok(!("x" in h.calls.create[0]));a.equal(h.calls.create[0].label,"Primero");
  void empty;
});

// -------------------------------------------------------------------- export --
test("Compartir sends the theme and the visible viewport; a false result shows a discreet notice",()=>{
  let result;
  const h=host(null,{width:950,actions:{onExport:o=>{h.calls.export.push(o);return result;}}});
  h.render()["arch-share"].onPress();
  a.equal(h.calls.export.length,1);a.equal(h.calls.export[0].theme,"dark");
  const vp=h.calls.export[0].viewport;a.deepEqual(Object.keys(vp).sort(),["h","w","x","y","zoom"]);a.ok(vp.w>0&&vp.h>0&&vp.zoom>0);
  result=false;h.theme.dark=false;h.render()["arch-share"].onPress();
  a.equal(h.calls.export[1].theme,"light");a.ok(h.render().__texts.includes("No se pudo compartir la captura."));
});

// --------------------------------------------------------------------- lock --
test("locking is read-only: pan, zoom, select and capture stay; every write is refused",()=>{
  const doc=arch.create({nodes:[{id:"a",label:"A"},{id:"b",label:"B"}],edges:[{from:"a",to:"b"}]});
  const log={undo:0,toggle:0};
  const h=host(doc,{width:950,canUndo:true,actions:{onUndo(){log.undo++;},onRedo(){},onCreateNode(){},onPatchNode(){},onExport(){},onToggleLock(){log.toggle++;}}});
  let k=h.render();a.ok(!k["arch-undo"].disabled);a.ok(!k["arch-add"].disabled);a.ok(!k["arch-lock"].label.includes("bloqueada"));
  a.match(k["arch-lock"].label,/Bloquear/);
  // an open form and a drag in progress are dropped when the lock lands
  k["arch-board"].onKeyDown({key:"ArrowRight"});k=h.render();k["arch-rename"].onPress();a.ok(h.render()["arch-save"]);
  h.model.locked=true;k=h.render();
  a.ok(!k["arch-save"]&&!k["arch-name"]);a.ok(!k["arch-rename"]);
  a.ok(k["arch-add"].disabled&&k["arch-undo"].disabled&&k["arch-redo"].disabled);
  a.match(k["arch-lock"].label,/desbloquear/);a.ok(k.__texts.some(t=>String(t).startsWith("Solo lectura")));
  a.ok(k["arch-share"]&&k["arch-fit"]&&k["arch-zoom"]);
  // Ctrl+Z and Enter do nothing; dragging a card pans the view instead of editing the document
  k["arch-board"].onKeyDown({key:"z",mod:true});a.equal(log.undo,0);
  k["arch-board"].onKeyDown({key:"Enter"});a.ok(!h.render()["arch-save"]);
  const before=k["arch-board"].image,s=k["arch-board"],g=arch.geometry(doc),n=g.nodes[0];
  const b=g.bounds,bw=950,bh=500-50,z=Math.min((bw-32)/b.w,(bh-76)/b.h),cx=(bw-b.w*z)/2-b.x*z,cy=(bh-38-b.h*z)/2-b.y*z;
  const sx=cx+(n.x+n.w/2)*z,sy=cy+(n.y+n.h/2)*z;
  s.onPointerDown({x:sx,y:sy,button:"left"});s.onPointerMove({x:sx+40,y:sy+30});s.onPointerUp({x:sx+40,y:sy+30,button:"left"});
  a.equal(h.edits.length,0);a.notEqual(h.render()["arch-board"].image,before);
  // the lock button itself still works while locked, and cancels nothing it should not
  h.render()["arch-lock"].onPress();a.equal(log.toggle,1);
  h.model.locked=false;k=h.render();a.ok(!k["arch-add"].disabled);a.ok(!k["arch-undo"].disabled);a.ok(k["arch-rename"]);
});
test("an in-progress node drag is dropped when the lock lands and writes nothing",()=>{
  const h=host(null,{width:950,actions:{onToggleLock(){}}}),s=h.render()["arch-board"];
  s.onPointerDown({x:300,y:230,button:"left"});s.onPointerMove({x:330,y:250});
  h.model.locked=true;h.render();s.onPointerUp({x:360,y:270,button:"left"});
  a.equal(h.edits.length,0);
});

// --------------------------------------------------------------------- theme --
test("the diagram follows Theme.IsDark; a Changed signal repaints; a missing service falls back",()=>{
  let h=host(null,{width:950});h.render();
  const dark=h.boards().pop();a.ok(dark.includes('fill="#000000"')&&!dark.includes('fill="#ffffff"/>'));
  h.theme.dark=false;h.theme.handlers.forEach(f=>f());a.ok(h.fires.n>0);
  h.render();const light=h.boards().pop();a.ok(light.includes('<rect x="0" y="0" width="950" height="450" rx="0" fill="#ffffff"'));
  h=host(null,{width:950,noTheme:true,viewDark:false});h.render();a.ok(h.boards().pop().includes('width="950" height="450" rx="0" fill="#ffffff"'));
  h=host(null,{width:950,noTheme:true});h.render();a.ok(h.boards().pop().includes('width="950" height="450" rx="0" fill="#000000"'));
});
test("flipping the scheme never reuses the other scheme's minimap or chrome colors",()=>{
  const g=arch.geometry(arch.create({nodes:[{id:"a",label:"A"},{id:"b",label:"B"}],edges:[{from:"a",to:"b"}]}));
  const cam={x:0,y:0,z:1},d1=art.svg(g,500,400,cam,null),l1=art.svg(g,500,400,cam,null,{dark:false}),d2=art.svg(g,500,400,cam,null);
  a.equal(d1,d2);a.notEqual(d1,l1);a.ok(l1.includes('#f6f6f6')&&!d2.includes('#f6f6f6'));
});

// ------------------------------------------------------------------- delete --
test("la papelera aparece con diagrama y callback, y queda deshabilitada con el candado",()=>{
  let h=host();a.ok(!h.render()["arch-delete"]);
  h=host(null,{width:950,locked:true,actions:{onDelete(){}}});
  const locked=h.render();a.ok(locked["arch-delete"]);a.equal(locked["arch-delete"].disabled,true);
  const free=host(null,{width:950,actions:{onDelete(){}}}).render();
  a.ok(free["arch-delete"]);a.equal(free["arch-delete"].disabled,false);
  const empty=host(null,{width:350,actions:{onDelete(){}}});empty.model.doc=null;
  a.ok(!empty.render()["arch-delete"]);
});

test("la papelera abre una confirmación; Cancelar y Escape cierran sin borrar",()=>{
  const deleted=[];
  const h=host(null,{width:950,actions:{onDelete:m=>{deleted.push(m);return true;}}});
  let k=h.render();k["arch-delete"].onPress();k=h.render();
  a.ok(k["arch-delete-card"]);
  a.equal(k["arch-delete-card"].pin.right,12);
  a.ok(k["arch-delete-card"].w<=950-24);
  a.ok(k.__texts.includes("Eliminar “el diagrama”"));
  a.ok(k.__texts.includes("Se quitará del tablero. No se puede deshacer."));
  k["arch-delete-cancel"].onPress();k=h.render();
  a.ok(!k["arch-delete-card"]);a.equal(deleted.length,0);
  k["arch-delete"].onPress();k=h.render();a.ok(k["arch-delete-card"]);
  k["arch-board"].onKeyDown({key:"Escape"});k=h.render();
  a.ok(!k["arch-delete-card"]);a.equal(deleted.length,0);
});

test("Eliminar llama una sola vez con el modo visible; true cierra y limpia la selección",()=>{
  const deleted=[];
  let result=true;
  const h=host(null,{width:950,actions:{onDelete:m=>{deleted.push(m);return result;}}});
  let k=h.render();k["arch-board"].onKeyDown({key:"ArrowRight"});k=h.render();
  a.ok(k["arch-inspector"]);
  k["arch-delete"].onPress();k=h.render();
  k["arch-delete-confirm"].onPress();
  a.deepEqual(deleted,["one"]);
  k=h.render();
  a.ok(!k["arch-delete-card"]);a.ok(!k["arch-inspector"]);a.ok(!k["arch-detail"]);
  // false keeps nothing open either, but it is reported instead of claimed as done.
  result=false;deleted.length=0;
  k["arch-delete"].onPress();k=h.render();k["arch-delete-confirm"].onPress();
  a.deepEqual(deleted,["one"]);
  k=h.render();
  a.ok(!k["arch-delete-card"]);
  a.ok(k.__texts.includes("No se pudo eliminar."));
});

test("con más de un diagrama la confirmación ofrece eliminar todos en el mismo paso",()=>{
  const deleted=[];
  const h=host(null,{width:350,actions:{onDelete:m=>{deleted.push(m);return true;}}});
  h.model.count=2;
  let k=h.render();k["arch-delete"].onPress();k=h.render();
  a.ok(k["arch-delete-card"]);a.equal(k["arch-delete-card"].w,300); // 350 - 24, never a fixed column
  a.ok(k.__texts.includes("Eliminar “el diagrama”"));
  a.equal(k["arch-delete-all"].text,"Eliminar todos los 2");
  k["arch-delete-all"].onPress();k=h.render();
  a.ok(k.__texts.includes("Eliminar los 2 diagramas"));
  a.ok(k.__texts.includes("Se quitarán todos los diagramas de este tablero. No se puede deshacer."));
  a.ok(!k["arch-delete-all"]);
  k["arch-delete-confirm"].onPress();
  a.deepEqual(deleted,["all"]);
});

test("un clic en el tablero con la confirmación abierta no borra",()=>{
  const deleted=[];
  const h=host(null,{width:950,actions:{onDelete:m=>{deleted.push(m);return true;}}});
  let k=h.render();k["arch-delete"].onPress();k=h.render();
  const s=k["arch-board"];
  s.onPointerDown({x:10,y:10,button:"left"});s.onPointerUp({x:10,y:10,button:"left"});
  a.equal(deleted.length,0);
  a.ok(h.render()["arch-delete-card"]);
});

test("cambiar de documento, de tablero o bloquear cierra la confirmación",()=>{
  const h=host(null,{width:950,actions:{onDelete(){return true;}}});
  let k=h.render();k["arch-delete"].onPress();k=h.render();a.ok(k["arch-delete-card"]);
  h.model.doc=arch.create({nodes:[{id:"b",label:"Otro"}]});k=h.render();
  a.ok(!k["arch-delete-card"]);
  k["arch-delete"].onPress();k=h.render();a.ok(k["arch-delete-card"]);
  h.model.locked=true;k=h.render();a.ok(!k["arch-delete-card"]);
  h.model.locked=false;k=h.render();
  k["arch-delete"].onPress();k=h.render();a.ok(k["arch-delete-card"]);
  h.model.key="other";h.render();a.ok(!h.render()["arch-delete-card"]);
});

test("Escape cierra sólo la confirmación antes de otras acciones",()=>{
  const h=host(null,{width:950,actions:{onDelete(){return true;}}});
  let k=h.render();k["arch-board"].onKeyDown({key:"ArrowRight"});k=h.render();
  a.ok(k["arch-inspector"]);
  k["arch-delete"].onPress();k=h.render();
  a.ok(k["arch-delete-card"]);
  a.ok(!k["arch-inspector"]);                      // one card at a time, same corner
  k["arch-board"].onKeyDown({key:"Escape"});k=h.render();
  a.ok(!k["arch-delete-card"]);
  a.ok(k["arch-inspector"]);                       // the selection was not cleared first
  a.equal(h.edits.length,0);
});

test("el borrado mantiene 350/720, claro/oscuro y targets de al menos 24",()=>{
  for(const width of [350,720]){
    for(const dark of [true,false]){
      const h=host(null,{width,height:600,dark,actions:{onDelete(){return false;}}});
      let k=h.render();a.ok(k["arch-delete"],width+" dark="+dark);
      a.ok(k["arch-delete"].w>=24&&k["arch-delete"].h>=24);
      if(width===350)a.equal(k.__tree.children[0].children.length,2); // two rows, no bottom toolbar
      k["arch-delete"].onPress();k=h.render();a.ok(k["arch-delete-card"]);
      a.ok(k["arch-delete-card"].w<=width-24);
      a.ok(k["arch-delete-cancel"]&&k["arch-delete-confirm"]);
      a.equal(k["arch-delete-card"].pin.right,12);
    }
  }
});

// -------------------------------------------------------------- delete node --
const TWO_NODES={direction:"LR",title:"Mapa",groups:[],
  nodes:[{id:"a",label:"Alfa",kind:"service"},{id:"b",label:"Beta",kind:"database"}],edges:[]};

test("la papelera del inspector aparece con callback, mide >=26 y se deshabilita con el candado",()=>{
  let h=host(null,{width:950});h.render()["arch-board"].onKeyDown({key:"ArrowRight"});
  let k=h.render();a.ok(k["arch-inspector"]);a.ok(!k["arch-delete-node"]);
  h=host(null,{width:950,actions:{onDeleteNode(){}}});
  h.render()["arch-board"].onKeyDown({key:"ArrowRight"});k=h.render();
  a.ok(k["arch-delete-node"]);a.ok(k["arch-delete-node"].w>=26&&k["arch-delete-node"].h>=26);
  a.equal(k["arch-delete-node"].disabled,false);
  h=host(null,{width:950,locked:true,actions:{onDeleteNode(){}}});
  h.render()["arch-board"].onKeyDown({key:"ArrowRight"});k=h.render();
  a.ok(k["arch-delete-node"]);a.equal(k["arch-delete-node"].disabled,true);
  // At 350 the trash lives in the expanded inspector, not in a new toolbar row.
  h=host(null,{width:350,actions:{onDeleteNode(){}}});
  h.render()["arch-board"].onKeyDown({key:"ArrowRight"});k=h.render();
  a.ok(k["arch-detail"]);k["arch-detail"].onPress();k=h.render();
  a.ok(k["arch-delete-node"]);a.ok(k["arch-delete-node"].w>=26);
});

test("la papelera del nodo abre su confirmación; Cancelar y Escape cierran sin borrar",()=>{
  const deleted=[];
  const h=host(null,{width:950,actions:{onDeleteNode:id=>{deleted.push(id);return true;}}});
  h.render()["arch-board"].onKeyDown({key:"ArrowRight"});
  let k=h.render();k["arch-delete-node"].onPress();k=h.render();
  a.ok(k["arch-delete-node-card"]);a.ok(!k["arch-inspector"]);
  a.ok(k.__texts.includes("Eliminar “Checkout”"));
  a.ok(k.__texts.includes("Se quitará el nodo y sus conexiones. Se puede deshacer."));
  k["arch-delete-node-cancel"].onPress();k=h.render();
  a.ok(!k["arch-delete-node-card"]);a.ok(k["arch-inspector"]);a.equal(deleted.length,0);
  k["arch-delete-node"].onPress();k=h.render();
  k["arch-board"].onKeyDown({key:"Escape"});k=h.render();
  a.ok(!k["arch-delete-node-card"]);a.equal(deleted.length,0);
  a.ok(k["arch-inspector"]);                       // Escape did not clear the selection first
});

test("Delete y Backspace abren la misma confirmación sólo en modo vista, con nodo y sin bloqueo",()=>{
  const h=host(TWO_NODES,{width:950,actions:{onDeleteNode(){},onPatchNode(){}}});
  let s=h.render()["arch-board"];
  s.onKeyDown({key:"Delete"});a.ok(!h.render()["arch-delete-node-card"]); // no selection
  s.onKeyDown({key:"ArrowRight"});s=h.render()["arch-board"];
  s.onKeyDown({key:"Delete"});let k=h.render();a.ok(k["arch-delete-node-card"]);
  k["arch-delete-node-cancel"].onPress();k=h.render();
  s=k["arch-board"];s.onKeyDown({key:"Backspace"});k=h.render();a.ok(k["arch-delete-node-card"]);
  k["arch-delete-node-cancel"].onPress();k=h.render();
  // An open editor/form blocks the shortcut.
  k["arch-rename"].onPress();k=h.render();
  s=k["arch-board"];s.onKeyDown({key:"Delete"});a.ok(!h.render()["arch-delete-node-card"]);
  a.ok(h.render()["arch-save"]);
  // Locked: neither the button nor the key act.
  const locked=host(TWO_NODES,{width:950,locked:true,actions:{onDeleteNode(){}}});
  locked.render()["arch-board"].onKeyDown({key:"ArrowRight"});
  let lk=locked.render();a.equal(lk["arch-delete-node"].disabled,true);
  lk["arch-board"].onKeyDown({key:"Delete"});a.ok(!locked.render()["arch-delete-node-card"]);
});

test("Eliminar nodo llama una sola vez; true cierra y limpia la selección, false muestra el error",()=>{
  const deleted=[];let result=true;
  const h=host(TWO_NODES,{width:950,actions:{onDeleteNode:id=>{deleted.push(id);return result;}}});
  h.render()["arch-board"].onKeyDown({key:"ArrowRight"});
  let k=h.render();k["arch-delete-node"].onPress();k=h.render();k["arch-delete-node-confirm"].onPress();
  a.deepEqual(deleted,["a"]);
  k=h.render();a.ok(!k["arch-delete-node-card"]);a.ok(!k["arch-inspector"]);a.ok(!k["arch-detail"]);
  // The parent callback is what changes the document; the view only clears on true.
  result=false;deleted.length=0;
  k["arch-board"].onKeyDown({key:"ArrowRight"});k=h.render();
  k["arch-delete-node"].onPress();k=h.render();k["arch-delete-node-confirm"].onPress();
  a.deepEqual(deleted,["a"]);
  k=h.render();a.ok(!k["arch-delete-node-card"]);
  a.ok(k.__texts.includes("No se pudo eliminar el nodo."));
});

test("un clic en el tablero con la confirmación del nodo abierta no borra",()=>{
  const deleted=[];
  const h=host(TWO_NODES,{width:950,actions:{onDeleteNode:id=>{deleted.push(id);return true;}}});
  h.render()["arch-board"].onKeyDown({key:"ArrowRight"});
  let k=h.render();k["arch-delete-node"].onPress();k=h.render();
  const s=k["arch-board"];
  s.onPointerDown({x:10,y:10,button:"left"});s.onPointerUp({x:10,y:10,button:"left"});
  a.equal(deleted.length,0);
});

test("cambiar de nodo, documento, tablero o bloquear cierra la confirmación del nodo",()=>{
  const h=host(TWO_NODES,{width:950,actions:{onDeleteNode(){return true;}}});
  let k=h.render();k["arch-board"].onKeyDown({key:"ArrowRight"});k=h.render();
  k["arch-delete-node"].onPress();k=h.render();a.ok(k["arch-delete-node-card"]);
  k["arch-board"].onKeyDown({key:"ArrowRight"});k=h.render(); // another node
  a.ok(!k["arch-delete-node-card"]);
  k["arch-delete-node"].onPress();k=h.render();a.ok(k["arch-delete-node-card"]);
  h.model.doc=arch.create({nodes:[{id:"z",label:"Z"}]});k=h.render(); // another document
  a.ok(!k["arch-delete-node-card"]);
  k["arch-board"].onKeyDown({key:"ArrowRight"});k=h.render();
  k["arch-delete-node"].onPress();k=h.render();a.ok(k["arch-delete-node-card"]);
  h.model.locked=true;k=h.render();a.ok(!k["arch-delete-node-card"]); // lock lands
  h.model.locked=false;k=h.render();
  k["arch-delete-node"].onPress();k=h.render();a.ok(k["arch-delete-node-card"]);
  h.model.key="other";h.render();a.ok(!h.render()["arch-delete-node-card"]); // board switch
});

test("la confirmación del nodo mantiene 350/720, claro/oscuro y targets",()=>{
  for(const width of [350,720]){
    for(const dark of [true,false]){
      const h=host(null,{width,height:600,dark,actions:{onDeleteNode(){return false;}}});
      h.render()["arch-board"].onKeyDown({key:"ArrowRight"});
      let k=h.render();
      if(width===350){a.ok(k["arch-detail"]);k["arch-detail"].onPress();k=h.render();}
      a.ok(k["arch-delete-node"],width+" dark="+dark);
      a.ok(k["arch-delete-node"].w>=26&&k["arch-delete-node"].h>=26);
      k["arch-delete-node"].onPress();k=h.render();a.ok(k["arch-delete-node-card"]);
      a.ok(k["arch-delete-node-card"].w<=width-24);
      a.equal(k["arch-delete-node-card"].pin.right,12);
      a.ok(k["arch-delete-node-cancel"]&&k["arch-delete-node-confirm"]);
    }
  }
});

// ------------------------------------------------ gesture previews and fast frames --
const widthOf=s=>{const m=/<svg[^>]*width="(\d+)"/.exec(s);return m?Number(m[1]):null;};
// The camera the view fits on first render, for a board with no manual zoom.
function frameFor(doc,width,height){
  const g=arch.geometry(doc),top=width<640?83:50,bw=width,bh=height-top,b=g.bounds;
  const z=Math.max(.002,Math.min(Math.min((bw-32)/(b.w||1),(bh-76)/(b.h||1)),1.15));
  return {g,cam:{z,x:(bw-b.w*z)/2-b.x*z,y:(bh-38-b.h*z)/2-b.y*z}};
}
function fastTask(){
  const t={spawned:[],waits:[]};
  globalThis.task={spawn:f=>{t.spawned.push(f);},wait:async s=>{t.waits.push(s);}};
  t.off=()=>{delete globalThis.task;};
  return t;
}
const ONE=arch.create({nodes:[{id:"a",label:"A",description:"Detalle visible",tech:"Go"}]});
const FAST_AREA=90000,FAST_MIN=.25,FAST_MAX=.7;
const fastWidth=(bw,bh)=>Math.round(bw*Math.max(FAST_MIN,Math.min(FAST_MAX,Math.sqrt(FAST_AREA/Math.max(1,bw*bh)))));

test("wheel pan transforms the settled bitmap without rasterizing and arms one full restore",async()=>{
  const t=fastTask();
  try{
    const h=host(ONE,{width:950,height:600});
    const first=h.render(),firstImage=first["arch-board"].image,svgs=h.svgs.length;
    first["arch-board"].onScroll({precise:true,dx:0,dy:-2,x:100,y:100});
    const p=h.render();
    a.equal(h.svgs.length,svgs);                   // no SVG was built for the move
    a.equal(p["arch-board"].image,undefined);
    a.equal(p["arch-preview"].image,firstImage);
    a.equal(p["arch-preview"].w,950);a.equal(p["arch-preview"].h,550);
    a.equal(p["arch-preview"].pin.left,0);a.equal(p["arch-preview"].pin.top,2);
    a.equal(p["arch-board"].placeholder,"#00000000");
    a.equal(t.spawned.length,1);                   // one settle timer
    p["arch-board"].onScroll({precise:true,dx:-3,dy:0,x:100,y:100});
    const q=h.render();
    a.equal(t.spawned.length,1);                   // the same timer is extended
    a.equal(q["arch-preview"].pin.left,3);a.equal(q["arch-preview"].pin.top,2);
    a.equal(h.svgs.length,svgs);
    await t.spawned.shift()();                     // newer input: wait again
    a.equal(t.spawned.length,1);
    await t.spawned.shift()();                     // quiet: exactly one full frame
    const full=h.render();
    a.equal(h.svgs.length,svgs+1);
    a.equal(full["arch-board"].image,h.svgs[h.svgs.length-1]);
    a.equal(widthOf(full["arch-board"].image),950);
    a.equal(full["arch-preview"],undefined);
    full["arch-board"].onScroll({dx:5,dy:0,x:100,y:100});
    a.equal(h.render()["arch-preview"].pin.left,-5); // next pan starts from the baked camera
  }finally{t.off();}
});
test("a narrow panel still previews pans but only paints full frames",async()=>{
  const t=fastTask();
  try{
    const h=host(ONE,{width:350,height:600});
    const first=h.render(),svgs=h.svgs.length;
    first["arch-board"].onScroll({precise:true,dx:10,dy:0,x:100,y:100});
    const moved=h.render();
    a.equal(h.svgs.length,svgs);
    a.equal(moved["arch-preview"].w,350);a.equal(moved["arch-preview"].h,517);a.equal(moved["arch-preview"].pin.left,-10);
    a.equal(t.spawned.length,1);
    await t.spawned.shift()();
    const full=h.render();a.equal(h.svgs.length,svgs+1);a.equal(widthOf(full["arch-board"].image),350);
    full["arch-zoom-out"].onPress();
    const zoomed=h.render();
    a.equal(widthOf(zoomed["arch-board"].image),350); // never a reduced raster on a narrow panel
    a.equal(t.spawned.length,0);                    // zoom has no fast-arm timer on narrow
  }finally{t.off();}
});
test("an armed link pans through the cached full bitmap with its ports",async()=>{
  const t=fastTask();
  try{
    const doc=arch.create({nodes:[{id:"a",label:"A"},{id:"b",label:"B"},{id:"c",label:"C"}],edges:[{from:"a",to:"b"},{from:"b",to:"c"}]});
    const h=host(doc,{width:950,height:600,actions:{onConnect(){}}});
    h.render()["arch-board"].onKeyDown({key:"ArrowRight"});h.render();
    h.render()["arch-board"].onKeyDown({key:"c"});
    const before=h.render()["arch-board"].image,svgs=h.svgs.length;
    a.ok(before.includes('r="7.5"'));
    h.render()["arch-board"].onScroll({precise:true,dx:0,dy:-2,x:100,y:100});
    const moved=h.render();
    a.equal(h.svgs.length,svgs);
    a.equal(moved["arch-board"].image,undefined);
    a.equal(moved["arch-preview"].image,before);
    a.equal(moved["arch-preview"].w,950);a.ok(moved["arch-preview"].image.includes('r="7.5"'));
    a.equal(t.spawned.length,1);
    await t.spawned.shift()();
    const full=h.render();
    a.equal(widthOf(full["arch-board"].image),950);
    a.ok(full["arch-board"].image.includes('r="7.5"'));
  }finally{t.off();}
});
test("zoom buttons paint bounded fast frames without ports, then one full restore",async()=>{
  const t=fastTask();
  try{
    const h=host(ONE,{width:950,height:600,actions:{onConnect(){}}});
    h.render()["arch-zoom-out"].onPress();
    const fast=h.render(),raster=fast["arch-board"].image;
    a.equal(widthOf(raster),fastWidth(950,550));
    a.ok(widthOf(raster)<400);
    a.ok(!raster.includes('r="7.5"'));              // screen-space ports are not enlarged
    a.equal(fast["arch-board"].placeholder,"#00000000");
    a.equal(fast["arch-preview"],undefined);        // never a resized bitmap: no host crossfade
    a.equal(t.spawned.length,1);
    fast["arch-zoom-out"].onPress();
    a.equal(t.spawned.length,1);
    await t.spawned.shift()();                       // newer click: wait again
    a.equal(t.spawned.length,1);
    await t.spawned.shift()();                       // quiet: one full frame
    const full=h.render()["arch-board"].image;
    a.equal(widthOf(full),950);
    a.ok(full.includes('r="7.5"'));
  }finally{t.off();}
});
test("a node press paints full, the move paints a bounded fast frame without ports, the release restores full",()=>{
  const t=fastTask();
  try{
    const h=host(ONE,{width:950,height:600,actions:{onConnect(){}}});
    const {g,cam}=frameFor(ONE,950,600),n=g.nodes[0];
    const sx=cam.x+(n.x+n.w/2)*cam.z,sy=cam.y+(n.y+n.h/2)*cam.z;
    h.render()["arch-board"].onPointerDown({x:sx,y:sy,button:"left"});
    a.equal(widthOf(h.render()["arch-board"].image),950);
    h.render()["arch-board"].onPointerMove({x:sx+20,y:sy+15});
    const fast=h.render()["arch-board"].image;
    a.equal(widthOf(fast),fastWidth(950,550));
    a.ok(!fast.includes('r="7.5"'));
    h.render()["arch-board"].onPointerUp({x:sx+20,y:sy+15,button:"left"});
    a.equal(widthOf(h.render()["arch-board"].image),950);
  }finally{t.off();}
});
test("hit-testing uses the live camera while a pan preview is on screen",()=>{
  const t=fastTask();
  try{
    const h=host(ONE,{width:950,height:600,actions:{onConnect(){}}});
    const {g,cam}=frameFor(ONE,950,600),n=g.nodes[0];
    const sx=cam.x+(n.x+n.w/2)*cam.z,sy=cam.y+(n.y+n.h/2)*cam.z;
    h.render()["arch-board"].onScroll({precise:true,dx:-30,dy:-20,x:10,y:10}); // camera +30,+20
    const moved=h.render();
    a.equal(moved["arch-preview"].pin.left,30);a.equal(moved["arch-preview"].pin.top,20);
    moved["arch-board"].onPointerDown({x:sx+30,y:sy+20,button:"left"});
    a.ok(h.render()["arch-inspector"]);             // the tap lands through the shifted bitmap
  }finally{t.off();}
});
test("reset invalidates the pending camera restore",async()=>{
  const t=fastTask();
  try{
    const h=host(ONE,{width:950,height:600});
    h.render()["arch-board"].onScroll({precise:true,dx:-1,dy:0,x:10,y:10});
    a.equal(t.spawned.length,1);
    h.model.key="otro";h.render();
    const fires=h.fires.n;
    await t.spawned.shift()();
    a.equal(h.fires.n,fires);
    a.equal(t.spawned.length,0);
  }finally{t.off();}
});
test("pan keeps a visible backing picture without editing or crossing boards",()=>{
  const h=host(),first=h.render();
  a.equal(first["arch-frame"],undefined);
  first["arch-board"].onScroll({dx:13,dy:17});
  const moved=h.render();
  a.notEqual(moved["arch-board"].image,first["arch-board"].image);
  a.equal(moved["arch-frame"].image,first["arch-board"].image);
  a.equal(moved["arch-board"].placeholder,"#00000000");
  a.equal(h.edits.length,0);
  h.model.key="other";
  a.equal(h.render()["arch-frame"],undefined);
});
test("46% display zoom preserves readable detail while the fast raster is bounded",async()=>{
  const t=fastTask();
  try{
    const h=host(ONE,{width:950,height:600});
    h.render()["arch-zoom"].onPress();
    for(let i=0;i<3;i++)h.render()["arch-zoom-out"].onPress();
    const moving=h.render(),raster=moving["arch-board"].image;
    a.equal(moving["arch-zoom"].text,"46%");
    a.equal(widthOf(raster),fastWidth(950,550));
    await t.spawned.shift()();
    await t.spawned.shift()();
    const full=h.render()["arch-board"].image;
    a.equal(widthOf(full),950);
    const glyphs=s=>(s.match(/<use /g)||[]).length;
    a.ok(glyphs(full)>10);
    a.equal(glyphs(raster),glyphs(full));
  }finally{t.off();}
});

test("a promoted frame keeps its camera for the pan preview when the next one is queued in the same pick",async()=>{
  const t=fastTask();
  try{
    const h=host(ONE,{width:950,height:600,async:true});
    h.render();
    a.equal(h.pending.size,1);
    const id1=[...h.pending][0];h.complete(id1);
    let k=h.render();a.equal(k["arch-board"].image,id1);
    k["arch-board"].onScroll({precise:true,dx:0,dy:-2,x:10,y:10});
    k=h.render();a.equal(k["arch-preview"].pin.top,2);
    await t.spawned.pop()();                        // pause 1: bake a full frame at camera +2
    k=h.render();a.equal(k["arch-preview"].pin.top,2);
    a.equal(h.pending.size,1);
    const id2=[...h.pending][0];a.notEqual(id2,id1);
    k["arch-board"].onScroll({precise:true,dx:0,dy:-3,x:10,y:10}); // camera +5 while id2 decodes
    k=h.render();a.equal(k["arch-preview"].pin.top,5);
    await t.spawned.pop()();                        // pause 2: a newer frame V3 is queued
    k=h.render();a.equal(k["arch-preview"].pin.top,5);a.equal([...h.pending][0],id2);
    h.complete(id2);
    k=h.render();                                   // id2 promotes and V3 starts in the same pick()
    a.ok(k["arch-preview"],"the preview must continue while V3 decodes");
    a.equal(k["arch-preview"].image,id2);            // id2's own camera (+2), not id1's (0)
    a.equal(k["arch-preview"].pin.top,3);            // live +5 minus id2 +2
    a.equal(k["arch-board"].image,undefined);
    a.equal(h.pending.size,1);
    const id3=[...h.pending][0];a.notEqual(id3,id2);
    h.complete(id3);
    k=h.render();
    a.equal(k["arch-board"].image,id3);a.equal(k["arch-preview"],undefined);
  }finally{t.off();}
});
test("a release during a zoom burst restores the full frame even without a drag",()=>{
  const t=fastTask();
  try{
    const h=host(ONE,{width:950,height:600});
    h.render()["arch-zoom-out"].onPress();
    let k=h.render();
    a.equal(widthOf(k["arch-board"].image),fastWidth(950,550));
    k["arch-board"].onPointerUp({x:100,y:100,button:"right"});
    k=h.render();
    a.equal(widthOf(k["arch-board"].image),950);
    h.render()["arch-zoom-out"].onPress();
    a.equal(widthOf(h.render()["arch-board"].image),fastWidth(950,550));
    h.render()["arch-board"].onPointerUp({x:100,y:100,button:"left"}); // no drag was started
    a.equal(widthOf(h.render()["arch-board"].image),950);
  }finally{t.off();}
});
test("a locked board pans with the settled bitmap instead of a reduced fast frame",()=>{
  const h=host(ONE,{width:950,height:600,locked:true});
  const {g,cam}=frameFor(ONE,950,600),n=g.nodes[0];
  const sx=cam.x+(n.x+n.w/2)*cam.z,sy=cam.y+(n.y+n.h/2)*cam.z;
  let k=h.render();
  k["arch-board"].onPointerDown({x:sx,y:sy,button:"left"});
  h.render()["arch-board"].onPointerMove({x:sx+20,y:sy+15});
  k=h.render();
  a.equal(widthOf(k["arch-board"].image),950);
});
test("losing focus during a paused middle-button pan bakes the frame instead of leaving a shifted preview",()=>{
  const t=fastTask();
  try{
    const h=host(ONE,{width:950,height:600});
    let k=h.render();
    k["arch-board"].onPointerDown({x:300,y:300,button:"middle"});
    h.render()["arch-board"].onPointerMove({x:330,y:310});
    k=h.render();
    a.ok(k["arch-preview"]);a.equal(k["arch-preview"].pin.left,30);a.equal(k["arch-preview"].pin.top,10);
    h.blur();
    k=h.render();
    a.equal(k["arch-preview"],undefined);
    a.equal(widthOf(k["arch-board"].image),950);
  }finally{t.off();}
});
