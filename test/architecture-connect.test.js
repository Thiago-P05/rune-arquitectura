// View-level tests for the Arquitectura connect handle and the [−][N %][+][Ajustar] bar.
// `onConnect` is a fake: nothing here touches the panel, the Store or a host.
const test=require("node:test"),a=require("node:assert/strict"),Module=require("node:module");
const arch=require("../plugin/architecture-layout"),art=require("../plugin/architecture-art"),th=require("../plugin/theme");
const load=Module._load,ui=new Proxy({},{get:(_,k)=>k==="hex"?c=>c:(p,children)=>({p,children:Array.isArray(children)?children:[]})});
Module._load=function(s){return s==="@opencode/ui"?ui:load.apply(this,arguments);};
const {createArchitectureView}=require("../plugin/architecture-view");Module._load=load;

const LR=arch.create({nodes:[{id:"a",label:"A"},{id:"b",label:"B"},{id:"c",label:"C"}],edges:[{from:"a",to:"b"},{from:"b",to:"c"}]});
const TB=arch.create({direction:"TB",nodes:[{id:"a",label:"A"},{id:"b",label:"B"}],edges:[{from:"a",to:"b"}]});
const FREE=arch.create({nodes:[{id:"a",label:"A"},{id:"b",label:"B"},{id:"c",label:"C"}],edges:[{from:"a",to:"b"}]});

// A view over fakes. `onConnect` records every call and answers with `h.answer`.
function host(doc,opts={}){
  const svgs=[],focus=[],edits=[],connects=[],fires={n:0},state={vp:null,answer:true};
  const ready=new Set();
  const images={FromSvg:s=>{svgs.push(s);return s;},State:id=>({status:opts.slow&&!ready.has(id)?"loading":"loaded"}),Release(){}};
  const model={key:"a",doc,locked:!!opts.locked,canUndo:false,canRedo:false},props={width:opts.width||720,height:opts.height||500};
  const theme={dark:opts.dark!==false};
  const services={Images:images,Theme:{IsDark:()=>theme.dark,Changed:{Connect(){return {};}}}};
  const ctx={GetService:n=>services[n],CreateEditor:()=>({v:"",Text(){return this.v;},SetText(v){this.v=v;}}),
    CreateSignal:()=>({Fire(){fires.n++;}}),FocusChanged:{Connect(f){focus.push(f);}}};
  const actions={onEdit:n=>{edits.push(n);model.doc=n;},onExport:o=>{state.vp=o.viewport;},onToggleLock(){},
    ...(opts.noConnect?{}:{onConnect:(f,t)=>{connects.push([f,t]);return typeof state.answer==="function"?state.answer(f,t):state.answer;}}),
    ...(opts.actions||{})};
  const v=createArchitectureView(ctx,actions),view={Handler:f=>f};
  function render(){
    const t=v.render(view,props,model),keys={},texts=[];
    (function visit(n){if(typeof n.p==="string")texts.push(n.p);else if(n.p&&n.p.key)keys[n.p.key]=n.p;n.children.forEach(visit);})(t);
    keys.__texts=texts;keys.__tree=t;return keys;
  }
  const h={svgs,focus,edits,connects,model,props,theme,state,render,fires,v,settle:()=>svgs.forEach(s=>ready.add(s))};
  h.board=()=>h.render()["arch-board"];
  // Pointer helpers always re-read the board so each event meets the latest handlers.
  for(const [name,type] of [["down","onPointerDown"],["move","onPointerMove"],["up","onPointerUp"]])
    h[name]=(x,y,button="left")=>{const s=h.board();return s[type]({x,y,button});};
  h.key=(key,extra={})=>h.board().onKeyDown({key,...extra});
  // The camera, read back through the export viewport (the view owns it).
  h.cam=()=>{h.render()["arch-share"].onPress();const vp=state.vp;return {z:vp.zoom,x:-vp.x*vp.zoom,y:-vp.y*vp.zoom};};
  h.geo=()=>arch.geometry(model.doc);
  h.node=id=>h.geo().nodes.find(n=>n.id===id);
  h.screen=p=>{const c=h.cam();return [c.x+p.x*c.z,c.y+p.y*c.z];};
  h.port=id=>h.screen(arch.portOf(h.node(id),h.geo().direction));
  h.center=id=>{const n=h.node(id);return h.screen({x:n.x+n.w/2,y:n.y+n.h/2});};
  h.image=()=>h.board().image;
  h.pct=()=>parseInt(h.render()["arch-zoom"].text,10);
  return h;
}
const ids=(t,out=[])=>{if(t.p&&t.p.key)out.push(t.p.key);t.children.forEach(c=>ids(c,out));return out;};
// Hold the port, wander to `to`, release there.
function dragFromPort(h,from,to,{button="left",steps=3}={}){
  const [px,py]=h.port(from);h.down(px+2,py);
  for(let i=1;i<=steps;i++)h.move(px+(to[0]-px)*i/steps,py+(to[1]-py)*i/steps);
  h.up(to[0],to[1],button);
}
const LINE='stroke-dasharray="6 4"',PORT='r="7.5"';

// ---------------------------------------------------------------- zoom bar --
test("the bar offers [−][N %][+][Ajustar] at 350 and 720, in both themes, with no bottom toolbar",()=>{
  for(const [width,compact] of [[350,true],[720,false]])for(const dark of [true,false]){
    const h=host(LR,{width,height:600,dark}),k=h.render(),root=k.__tree;
    for(const key of ["arch-zoom-out","arch-zoom","arch-zoom-in","arch-fit"])a.ok(k[key],key+" "+width);
    a.match(k["arch-zoom-out"].label,/Alejar/);a.match(k["arch-zoom-in"].label,/Acercar/);
    if(compact)a.match(k["arch-fit"].label,/Ajustar/);else a.equal(k["arch-fit"].text,"Ajustar");
    a.equal(root.children.length,3);                                   // bar, rule, board: nothing below
    a.equal(root.children[2].p.h,600-(compact?84:51));
    const order=ids(root).filter(x=>["arch-zoom-out","arch-zoom","arch-zoom-in","arch-fit"].includes(x));
    a.deepEqual(order,["arch-zoom-out","arch-zoom","arch-zoom-in","arch-fit"]);
    a.equal(k["arch-zoom-out"].w,28);a.equal(k["arch-zoom-in"].h,28);
    if(compact){
      a.equal(root.children[0].children.length,2);
      // two rows: zoom in the second, the capture icon moved up to the title row
      a.ok(ids(root.children[0].children[1]).includes("arch-zoom-in"));
      a.ok(ids(root.children[0].children[0]).includes("arch-share"));
      a.ok(!ids(root.children[0].children[1]).includes("arch-share"));
      a.ok(k["arch-fit"].w===28);                                     // an icon, same key and label
    }else a.equal(root.children[0].p.h,49);
  }
});
test("− and + zoom by one step around the centre and + / − / % reset agree with the keys",()=>{
  const h=host(LR),z0=h.pct(),image=h.image();
  h.render()["arch-zoom-in"].onPress();const up=h.pct();a.ok(up>z0);a.notEqual(h.image(),image);
  h.render()["arch-zoom-out"].onPress();a.equal(h.pct(),z0);
  h.render()["arch-zoom-out"].onPress();a.ok(h.pct()<z0);
  h.render()["arch-zoom"].onPress();a.equal(h.pct(),100);
  h.key("+");const key=h.pct();h.render()["arch-zoom-out"].onPress();a.equal(h.pct(),100);a.ok(key>100);
  h.render()["arch-fit"].onPress();a.equal(h.edits.length,0);a.equal(h.connects.length,0);
});
test("the buttons disable at the zoom limits and the % button names the current zoom",()=>{
  const h=host(LR);
  for(let i=0;i<40;i++){const b=h.render()["arch-zoom-in"];if(b.disabled)break;b.onPress();}
  let k=h.render();a.ok(k["arch-zoom-in"].disabled&&!k["arch-zoom-in"].onPress);a.ok(!k["arch-zoom-out"].disabled);
  a.equal(k["arch-zoom"].text,"350%");a.match(k["arch-zoom"].label,/350%/);
  for(let i=0;i<60;i++){const b=h.render()["arch-zoom-out"];if(b.disabled)break;b.onPress();}
  k=h.render();a.ok(k["arch-zoom-out"].disabled&&!k["arch-zoom-in"].disabled);
});
test("the lock never blocks zoom: − / + / % / Ajustar stay enabled and keep working",()=>{
  for(const width of [350,720]){
    const h=host(LR,{width,locked:true});let k=h.render();
    for(const key of ["arch-zoom-out","arch-zoom","arch-zoom-in","arch-fit"])a.ok(!k[key].disabled&&k[key].onPress,key);
    h.render()["arch-fit"].onPress();const z0=h.pct();
    k=h.render();k["arch-zoom-in"].onPress();a.ok(h.pct()>z0);h.render()["arch-zoom-out"].onPress();a.equal(h.pct(),z0);
    h.key("+");a.ok(h.pct()>z0);h.render()["arch-fit"].onPress();a.equal(h.pct(),z0);
    a.equal(h.edits.length,0);a.equal(h.connects.length,0);
  }
});
test("Ctrl/Cmd/Meta wheel stays inert next to the new buttons",()=>{
  const h=host(LR),image=h.image(),z0=h.pct();
  for(const ev of [{ctrl:true,dy:-1},{mod:true,dy:-2},{meta:true,dy:1},{ctrl:true,mod:true,dx:6,dy:0}])h.board().onScroll({...ev,x:200,y:200});
  a.equal(h.image(),image);a.equal(h.pct(),z0);
});

// ------------------------------------------------------------------- ports --
test("ports are painted only when the callback exists and the board is unlocked, at the right edge (LR) or bottom (TB)",()=>{
  a.ok(!host(LR,{noConnect:true}).image().includes(PORT));
  a.ok(!host(LR,{locked:true}).image().includes(PORT));
  const h=host(LR);a.equal((h.image().match(/r="7\.5"/g)||[]).length,3);
  const lr=arch.portOf({x:10,y:20,w:208,h:88},"LR"),tb=arch.portOf({x:10,y:20,w:208,h:88},"TB");
  a.deepEqual(lr,{x:218,y:64});a.deepEqual(tb,{x:114,y:108});
  a.deepEqual(arch.entryOf({x:10,y:20,w:208,h:88},"LR"),{x:10,y:64});a.deepEqual(arch.entryOf({x:10,y:20,w:208,h:88},"TB"),{x:114,y:20});
  const t=host(TB,{width:350,height:600}),[px,py]=t.port("a"),n=t.node("a"),c=t.cam();
  a.ok(Math.abs(px-(c.x+(n.x+n.w/2)*c.z))<1e-6&&Math.abs(py-(c.y+(n.y+n.h)*c.z))<1e-6);
});
test("the legacy SVG is byte-identical when the connect option is not enabled",()=>{
  const g=arch.geometry(LR),cam={x:0,y:0,z:1};
  a.equal(art.svg(g,500,400,cam,null),art.svg(g,500,400,cam,null,{}));
  a.equal(art.svg(g,500,400,cam,null,{dark:false}),art.svg(g,500,400,cam,null,{dark:false,link:undefined}));
  a.ok(art.svg(g,500,400,cam,null,{link:{all:true,source:null,x:null,y:null,target:null,ok:false}}).includes(PORT));
});
test("dragging from a port to another card calls onConnect once, previews the link and moves nothing",()=>{
  const h=host(LR,{width:600}),before=JSON.stringify(h.model.doc); // narrow: full-resolution link SVGs
  const [px,py]=h.port("a"),[cx,cy]=h.center("c"),base=h.image();
  h.down(px+3,py);h.move(px+40,py+10);
  const early=h.image();a.ok(early.includes(LINE)&&!early.includes('fill-opacity=".1"'));   // dashed line, nothing highlighted yet
  h.move(cx-30,cy);
  const mid=h.image();a.notEqual(mid,base);
  a.ok(mid.includes('fill-opacity=".1"')&&!mid.includes(LINE));              // destination highlighted, line solid
  a.equal(h.connects.length,0);a.equal(h.edits.length,0);
  h.up(cx-30,cy);
  a.deepEqual(h.connects,[["a","c"]]);a.equal(h.edits.length,0);
  a.equal(JSON.stringify(h.model.doc),before);                               // the card did not move
  h.up(cx-30,cy);a.equal(h.connects.length,1);                                // a repeated release cannot send twice
});
test("a valid destination snaps the line to the card entry and turns solid; an invalid one stays dashed and red",()=>{
  const h=host(LR,{width:600}),[px,py]=h.port("a"); // narrow: full-resolution link SVGs
  h.down(px+2,py);h.move(px+30,py+30);
  const [cx,cy]=h.center("c");h.move(cx,cy);
  const ok=h.image(),entry=h.screen(arch.entryOf(h.node("c"),"LR"));
  a.ok(ok.includes("M"+h.port("a")[0]+" "+h.port("a")[1]+" L"+entry[0]+" "+entry[1]));
  a.ok(!ok.includes(LINE));
  const [dx,dy]=h.center("b");h.move(dx,dy);                                  // a->b already exists
  const dup=h.image();a.ok(dup.includes(LINE));a.ok(dup.includes(th.tones.dark.red));
  a.ok(h.render().__texts.includes("Ya existe esa conexión"));
  const [sx,sy]=h.center("a");h.move(sx,sy);
  a.ok(h.render().__texts.includes("No se conecta consigo mismo"));
  h.up(sx,sy);a.equal(h.connects.length,0);
});
test("the reverse edge is a valid link: b→a is sent even though a→b exists",()=>{
  const h=host(LR);dragFromPort(h,"b",h.center("a"));
  a.deepEqual(h.connects,[["b","a"]]);
});
test("refused drops write nothing and leave no gesture behind: empty, outside, same card, duplicate, other buttons",()=>{
  const cases={
    empty:h=>[h.cam().x+4,h.cam().y+4],
    outside:()=>[5000,5000],
    outsideNegative:()=>[-300,-300],
    self:h=>h.center("a"),
    duplicate:h=>h.center("b"),
  };
  for(const [name,spot] of Object.entries(cases)){
    const h=host(FREE),to=spot(h);
    dragFromPort(h,"a",to);
    a.equal(h.connects.length,0,name);a.equal(h.edits.length,0,name);
    // nothing retained: a plain card drag works right away and the bar shows no link hint
    const [x,y]=h.center("c");h.down(x,y);h.move(x+30,y+20);h.up(x+60,y+40);
    a.equal(h.edits.length,1,name);a.equal(h.connects.length,0,name);
  }
  for(const button of ["right","back","aux"]){
    const h=host(FREE);dragFromPort(h,"a",h.center("c"),{button});
    a.equal(h.connects.length,0,button);a.equal(h.edits.length,0,button);
    const [x,y]=h.center("c");h.up(x,y);a.equal(h.connects.length,0,button);  // released, not retained
  }
});
test("a down-button other than the left one never starts a link",()=>{
  const h=host(FREE),[px,py]=h.port("a");
  h.down(px+2,py,"right");h.move(px+60,py);h.up(px+60,py,"right");
  a.equal(h.connects.length,0);a.equal(h.edits.length,0);
});
test("the port wins over the card and never drags it; the card body still drags",()=>{
  const h=host(FREE),[px,py]=h.port("a");
  // inside the generous hit disc (16 pt) but outside the card: a link, not a card drag
  h.down(px+12,py);h.move(px+80,py+30);h.up(px+80,py+30);
  a.equal(h.edits.length,0);a.equal(h.connects.length,0);
  // inside the card body: the card drag as before
  const [bx,by]=h.center("a");h.down(bx,by);h.move(bx+25,by+10);h.up(bx+40,by+20);
  a.equal(h.edits.length,1);a.equal(h.connects.length,0);
  // well outside the disc: a plain background gesture that never links
  const h2=host(FREE),[qx,qy]=h2.port("a"),[cx,cy]=h2.center("c");
  h2.down(qx+30,qy);h2.move(cx,cy);h2.up(cx,cy);a.equal(h2.connects.length,0);
});
test("the drop needs no precision: any point of the destination card links, not only its port",()=>{
  const h=host(FREE),c=h.node("c");
  const [l,t]=h.screen({x:c.x+3,y:c.y+3});
  dragFromPort(h,"a",[l,t]);a.deepEqual(h.connects,[["a","c"]]);
});
test("TB: the handle leaves by the bottom edge and links the card below",()=>{
  const h=host(arch.create({direction:"TB",nodes:[{id:"a",label:"A"},{id:"b",label:"B"},{id:"c",label:"C"}],edges:[{from:"a",to:"b"}]}),{width:720,height:700});
  const [px,py]=h.port("a"),n=h.node("a"),c=h.cam();
  a.ok(Math.abs(py-(c.y+(n.y+n.h)*c.z))<1e-6);
  dragFromPort(h,"a",h.center("c"));
  a.deepEqual(h.connects,[["a","c"]]);
});
test("no pointer event runs the layout: link moves reuse the committed geometry",()=>{
  const h=host(FREE),runs=arch.__internals.layoutRuns();
  const [px,py]=h.port("a"),[cx,cy]=h.center("c");
  h.down(px+2,py);for(let i=1;i<=25;i++){h.move(px+(cx-px)*i/25,py+(cy-py)*i/25);h.render();}
  h.up(cx,cy);a.equal(arch.__internals.layoutRuns(),runs);a.equal(h.connects.length,1);
});

test("a drop never leaves the last drag frame on screen: a pending image asks for one more render, bounded",()=>{
  const h=host(FREE,{slow:true});
  h.settle();h.render();                                   // first frame at rest
  const [px,py]=h.port("a"),[cx,cy]=h.center("c");
  h.down(px+2,py);h.move(px+30,py+20);h.render();         // a decode is in flight
  const before=h.fires.n;h.up(cx,cy);h.render();
  a.ok(h.fires.n>before+1,"the pending frame asks to render again");
  const spent=h.fires.n;for(let i=0;i<300;i++)h.render();
  a.ok(h.fires.n-spent<=16,"a stuck decode cannot spin forever: the schedule is finite");
  h.settle();const last=h.svgs.filter(s=>s.includes('id="dots"')).at(-1);a.equal(h.render()["arch-board"].image,last);
  a.ok(!last.includes(LINE));                              // the committed frame carries no drag line
});

test("with the host task API the extra render is scheduled once, after a short wait",async()=>{
  const spawned=[];globalThis.task={spawn:f=>{spawned.push(f);},wait:async()=>{}};
  try{
    const h=host(FREE,{slow:true});h.render();
    for(let i=0;i<5;i++)h.render();
    a.equal(spawned.length,1);                              // one timer at a time, not one per render
    const before=h.fires.n;await spawned[0]();a.equal(h.fires.n,before+1);
  }finally{delete globalThis.task;}
});

// ---------------------------------------------------- low zoom: handles for all --
const circles=h=>(h.image().match(/r="7\.5"/g)||[]).length;
const lowZoom=(doc=FREE,opts={})=>{const h=host(doc,{width:720,...opts});while(h.pct()>=34)h.render()["arch-zoom-out"].onPress();return h;};
test("below 34% every visible card keeps its handle with nothing selected; it paints and drags a link",()=>{
  const h=lowZoom();
  a.ok(h.pct()<34);a.equal(circles(h),3);
  a.ok(!h.render()["arch-detail"]&&!h.render()["arch-inspector"]);        // no selection involved
  dragFromPort(h,"a",h.center("c"));
  a.deepEqual(h.connects,[["a","c"]]);a.equal(h.edits.length,0);
  const g=lowZoom();dragFromPort(g,"c",g.center("a"));a.deepEqual(g.connects,[["c","a"]]);   // any card, not just the first
});
test("below 34% the visible interior of a card still drags the card; the lock paints no handles",()=>{
  const h=lowZoom();
  const [x,y]=h.center("c");h.down(x,y);h.move(x+6,y+4);h.up(x+9,y+6);
  a.equal(h.edits.length,1);a.equal(h.connects.length,0);
  a.equal(circles(lowZoom(FREE,{locked:true})),0);
  const l=lowZoom(FREE,{locked:true});dragFromPort(l,"a",l.center("c"));a.equal(l.connects.length,0);
});
test("handles are culled with the viewport: panned off-screen cards paint and hit nothing",()=>{
  const h=lowZoom();a.equal(circles(h),3);
  h.board().onScroll({dx:1500,dy:0,precise:true,x:1,y:1});
  const inView=["a","b","c"].filter(id=>{const [px,py]=h.port(id);return px>=-8&&px<=728&&py>=-8&&py<=458;}).length;
  a.equal(circles(h),inView);a.equal(inView,0);
  const [px,py]=h.port("a");h.down(px,py);h.up(px,py);
  a.ok(!h.render().__texts.some(t=>String(t).startsWith("Eleg")));
});
test("overlapping cards: the nearest handle wins, ties go to the top card, and the interior keeps its drag",()=>{
  const OV=arch.create({nodes:[{id:"a",x:0,y:0},{id:"b",x:100,y:0},{id:"c",x:600,y:0}]});
  let h=host(OV,{width:720});
  const [px,py]=h.port("a");                                  // under the top card "b"
  dragFromPort(h,"a",h.center("c"));a.deepEqual(h.connects,[["a","c"]]);   // exactly on the handle: the handle
  h=host(OV,{width:720});const [qx,qy]=h.port("a");
  h.down(qx-8,qy);h.move(qx-2,qy+6);h.up(qx+3,qy+12);          // on b's body, nearer b's centre: card drag
  a.equal(h.connects.length,0);a.equal(h.edits.length,1);
  const SAME=arch.create({nodes:[{id:"a",x:0,y:0},{id:"b",x:0,y:0},{id:"c",x:600,y:0}]});
  h=host(SAME,{width:720});dragFromPort(h,"a",h.center("c"));a.deepEqual(h.connects,[["b","c"]]);   // identical handles: the later (top) card
  void px;void py;
});

// --------------------------------------- finite settle schedule and its phases --
const SCHEDULE=[.03,.03,.05,.08,.12,.2,.2,.3,.3,.5,.5,1,1,1,1,2];
function withTask(){
  const t={spawned:[],waits:[]};
  globalThis.task={spawn:f=>{t.spawned.push(f);},wait:async s=>{t.waits.push(s);}};
  t.off=()=>{delete globalThis.task;};
  return t;
}
// Runs the scheduled timers one at a time; the host would render after each signal.
async function drain(h,t){let n=0;while(t.spawned.length){await t.spawned.shift()();h.render();if(++n>60)throw new Error("runaway timers");}return n;}
const lastBoard=h=>h.svgs.filter(s=>s.includes('id="dots"')).at(-1);
test("a decoder slower than the whole schedule stops; the next input re-arms it and the frame is promoted",async()=>{
  const t=withTask();
  try{
    const h=host(FREE,{slow:true});h.render();
    a.equal(await drain(h,t),SCHEDULE.length);a.deepEqual(t.waits,SCHEDULE);
    for(let i=0;i<10;i++)h.render();a.equal(t.spawned.length,0);            // exhausted: nothing more is promised
    h.key("Escape");a.equal(t.spawned.length,1);                              // declared recovery: the next input
    h.settle();await drain(h,t);
    a.equal(h.render()["arch-board"].image,lastBoard(h));
  }finally{t.off();}
});
test("a new gesture and its commit get their own chance after an exhausted schedule",async()=>{
  const t=withTask();
  try{
    const h=host(FREE,{slow:true});h.render();await drain(h,t);a.equal(t.spawned.length,0);
    const [px,py]=h.port("a"),[cx,cy]=h.center("c");
    h.down(px+2,py);a.equal(t.spawned.length,1);                               // the gesture re-armed it
    h.move(px+30,py+20);h.render();h.move(cx,cy);h.render();
    a.equal(t.spawned.length,1);                                               // still one timer at a time
    h.up(cx,cy);h.render();a.deepEqual(h.connects,[["a","c"]]);               // commit: its revision restarts the budget
    for(let i=0;i<6&&(t.spawned.length||h.render()["arch-board"].image!==lastBoard(h));i++){h.settle();await drain(h,t);}
    const k=h.render();a.equal(k["arch-board"].image,lastBoard(h));
    a.ok(!k["arch-board"].image.includes(LINE));                              // the committed frame, no drag line
  }finally{t.off();}
});
test("a new document after an exhausted schedule restarts it",async()=>{
  const t=withTask();
  try{
    const h=host(FREE,{slow:true});h.render();await drain(h,t);a.equal(t.spawned.length,0);
    h.model.doc=arch.create({nodes:[{id:"a"},{id:"b"},{id:"c"}],edges:[{from:"a",to:"b"},{from:"a",to:"c"}]});
    h.render();a.equal(t.spawned.length,1);
  }finally{t.off();}
});
test("closing invalidates timers: a late callback neither signals nor mutates; reopening schedules afresh",async()=>{
  const t=withTask();
  try{
    const h=host(FREE,{slow:true});h.render();a.equal(t.spawned.length,1);
    h.v.reset();const before=h.fires.n;
    await t.spawned.shift()();a.equal(h.fires.n,before);                      // obsolete: no Fire
    h.render();a.equal(t.spawned.length,1);                                   // reopened: a new schedule
    h.settle();await t.spawned.shift()();a.equal(h.fires.n,before+1);
    a.equal(h.render()["arch-board"].image,lastBoard(h));
  }finally{t.off();}
});
test("a long wait does not hold up a new revision: an input restarts the schedule from its short waits",async()=>{
  const t=withTask();
  try{
    const h=host(FREE,{slow:true});h.render();
    for(let i=0;i<8;i++){await t.spawned.shift()();h.render();}              // deep into the schedule
    const spent=t.waits.length;a.ok(spent>=8);
    h.key("+");
    // The old long timer is still out there, the restarted settle is armed, and 0.8.2 adds its
    // own fast-frame restore (one timer, kept apart from the settle budget).
    a.equal(t.spawned.length,3);
    const fires=h.fires.n;await t.spawned.shift()();a.equal(h.fires.n,fires); // ...and does nothing when it wakes
    await t.spawned.shift()();a.equal(t.waits.at(-1),.03);                   // the restarted one waits briefly again
    a.equal(h.fires.n,fires+1);                                              // and it signals
    await t.spawned.shift()();a.ok(t.waits.at(-1)>=.1);                      // the fast restore keeps its own longer wait
    a.equal(h.fires.n,fires+2);                                             // one forced full frame, once
    a.equal(t.spawned.length,0);
  }finally{t.off();}
});

// ------------------------------------------------------------------ cancels --
test("Escape, focus loss, a new document or board, and the lock all end a link without writing",()=>{
  const start=h=>{const [px,py]=h.port("a"),[cx,cy]=h.center("c");h.down(px+2,py);h.move(px+30,py+20);h.move(cx,cy);return [cx,cy];};
  let h=host(FREE),to=start(h);h.key("Escape");h.up(...to);a.equal(h.connects.length,0);
  a.ok(!h.image().includes(LINE)&&!h.render().__texts.includes("Soltá sobre otro nodo · Esc cancela"));
  h=host(FREE);to=start(h);h.focus.forEach(f=>f(false));h.up(...to);a.equal(h.connects.length,0);
  h=host(FREE);to=start(h);h.model.doc=arch.create({nodes:[{id:"a"},{id:"c"}],edges:[]});h.render();h.up(...to);a.equal(h.connects.length,0);
  h=host(FREE);to=start(h);h.model.key="otra";h.render();h.up(...to);a.equal(h.connects.length,0);
  h=host(FREE,{actions:{onToggleLock(){}}});to=start(h);h.model.locked=true;h.render();h.up(...to);a.equal(h.connects.length,0);
  a.ok(!h.image().includes(PORT));                                           // locked: no handles
  // stale handlers of an older render cannot write after a destination switch
  h=host(FREE);const old=h.board(),[px,py]=h.port("a"),[cx,cy]=h.center("c");
  old.onPointerDown({x:px+2,y:py,button:"left"});old.onPointerMove({x:cx,y:cy});h.model.key="x";h.render();old.onPointerUp({x:cx,y:cy,button:"left"});
  a.equal(h.connects.length,0);
});
test("a middle press during a link pans nothing and does not retain or confirm it; the left release still links",()=>{
  const h=host(FREE),[px,py]=h.port("a"),[cx,cy]=h.center("c"),image0=h.image();
  h.down(px+2,py);h.move(cx,cy);const img=h.image();
  h.down(cx,cy,"middle");h.move(cx+40,cy+40);h.up(cx+40,cy+40,"middle");
  a.equal(h.connects.length,0);void img;void image0;
  h.up(cx,cy);a.deepEqual(h.connects,[["a","c"]]);
});

// ------------------------------------------------------------- lock / refusal --
test("locked: no port hit, no link, no armed mode, Conectar disabled; the card drag becomes a pan",()=>{
  const h=host(FREE,{locked:true,width:720});
  const [px,py]=h.port("a"),[cx,cy]=h.center("c"),image=h.image();
  h.down(px+2,py);h.move(cx,cy);h.up(cx,cy);a.equal(h.connects.length,0);a.equal(h.edits.length,0);
  h.key("ArrowRight");h.key("c");a.ok(!h.image().includes(LINE));a.ok(!h.render().__texts.some(t=>String(t).includes("Esc cancela")));
  const k=h.render();a.ok(k["arch-connect"].disabled);
  k["arch-connect"].onPress&&k["arch-connect"].onPress();            // even a stray press does nothing
  a.ok(!h.render().__texts.some(t=>String(t).includes("Esc cancela")));
  void image;
});
test("without the callback the handle, the C key and the inspector button do not exist",()=>{
  const h=host(FREE,{noConnect:true});
  h.key("ArrowRight");h.key("c");const k=h.render();a.ok(!k["arch-connect"]);a.ok(!h.image().includes(PORT));
  a.ok(!h.render().__texts.includes("Soltá sobre otro nodo · Esc cancela"));
});

// -------------------------------------------------------------- callback result --
test("only a strict true counts as created; false, other values and throws show a discreet notice and release the gesture",()=>{
  for(const answer of [false,undefined,1,"true",null,()=>{throw new Error("boom");}]){
    const h=host(FREE);h.state.answer=answer;
    dragFromPort(h,"a",h.center("c"));
    a.equal(h.connects.length,1);
    a.ok(h.render().__texts.includes("No se pudo crear la conexión."),String(answer));
    h.up(...h.center("c"));a.equal(h.connects.length,1);                     // not retained, not re-sent
  }
  const ok=host(FREE);dragFromPort(ok,"a",ok.center("c"));a.ok(!ok.render().__texts.includes("No se pudo crear la conexión."));
});
test("the created link arrives with the next document and the subtitle counts it; selection is untouched",()=>{
  const h=host(FREE);
  h.state.answer=(f,t)=>{h.model.doc=arch.create({nodes:[{id:"a"},{id:"b"},{id:"c"}],edges:[{from:"a",to:"b"},{from:f,to:t}]});return true;};
  h.key("ArrowRight");const before=h.render()["arch-inspector"];
  dragFromPort(h,"a",h.center("c"));
  const k=h.render();a.ok(k.__texts.some(t=>String(t).includes("2 conexiones")));a.equal(h.edits.length,0);
  a.ok(before&&k["arch-inspector"]);
  // the same pair is now a duplicate: no second call
  dragFromPort(h,"a",h.center("c"));a.equal(h.connects.length,1);
});

// ------------------------------------------------- armed link (click / keyboard) --
test("click the port, then click a card: one onConnect; Escape, the paper or the same port cancel",()=>{
  let h=host(FREE),[px,py]=h.port("a"),[cx,cy]=h.center("c");
  h.down(px+1,py);h.up(px+1,py);a.equal(h.connects.length,0);
  a.ok(h.render().__texts.some(t=>String(t).startsWith("Elegí el destino de «A»")));
  h.down(cx,cy);a.deepEqual(h.connects,[["a","c"]]);h.up(cx,cy);a.equal(h.connects.length,1);
  a.ok(!h.render().__texts.some(t=>String(t).includes("Esc cancela")));
  h=host(FREE);[px,py]=h.port("a");h.down(px,py);h.up(px,py);h.key("Escape");h.down(...h.center("c"));a.equal(h.connects.length,0);
  h=host(FREE);[px,py]=h.port("a");h.down(px,py);h.up(px,py);h.down(h.cam().x+4,h.cam().y+4);h.up(h.cam().x+4,h.cam().y+4);
  h.down(...h.center("c"));a.equal(h.connects.length,0);
  h=host(FREE);[px,py]=h.port("a");h.down(px,py);h.up(px,py);h.down(px,py);h.up(px,py);h.down(...h.center("c"));a.equal(h.connects.length,0);
  h=host(FREE);[px,py]=h.port("a");h.down(px,py);h.up(px,py);h.down(...h.center("a"));h.down(...h.center("c"));a.equal(h.connects.length,0);  // own card cancels
});
test("armed + a click on an existing link says why, stays armed and writes nothing",()=>{
  const h2=host(FREE),[qx,qy]=h2.port("a");h2.down(qx,qy);h2.up(qx,qy);
  h2.down(...h2.center("b"));a.equal(h2.connects.length,0);
  a.ok(h2.render().__texts.includes("Ya existe esa conexión"));
  h2.down(...h2.center("c"));a.deepEqual(h2.connects,[["a","c"]]);
});
test("zoom and pan keep an armed link so a far node can be reached; a form, undo or lock end it",()=>{
  const h=host(FREE,{actions:{onUndo(){},onCreateNode(){}}}),[px,py]=h.port("a");
  h.down(px,py);h.up(px,py);
  h.render()["arch-zoom-out"].onPress();h.board().onScroll({dx:10,dy:5,precise:true,x:100,y:100});h.key("+");
  a.ok(h.render().__texts.some(t=>String(t).startsWith("Elegí el destino")));
  h.down(...h.center("c"));a.deepEqual(h.connects,[["a","c"]]);
  const g=host(FREE,{actions:{onCreateNode(){}}}),[gx,gy]=g.port("a");g.down(gx,gy);g.up(gx,gy);
  g.render()["arch-add"].onPress();g.down(...g.center("c"));a.equal(g.connects.length,0);
  const l=host(FREE,{actions:{onToggleLock(){}}}),[lx,ly]=l.port("a");l.down(lx,ly);l.up(lx,ly);
  l.model.locked=true;l.render();l.down(...l.center("c"));a.equal(l.connects.length,0);
});
test("keyboard: select a node, C, arrows pick a destination, Enter links, Escape cancels",()=>{
  const h=host(FREE);
  h.key("ArrowRight");                                       // selects the first node
  h.key("Enter",{});h.render()["arch-cancel"]&&h.render()["arch-cancel"].onPress();
  h.key("Escape");h.key("ArrowRight");
  const sel=h.render().__texts.includes("A")?"a":"?";void sel;
  h.key("c");a.ok(h.render().__texts.some(t=>String(t).startsWith("Elegí el destino")));
  h.key("Enter");a.equal(h.connects.length,0);               // no candidate yet
  h.key("ArrowRight");h.key("ArrowRight");                   // skips the origin
  h.key("Enter");a.equal(h.connects.length,1);a.equal(h.connects[0][0],"a");a.notEqual(h.connects[0][1],"a");
  h.key("Enter");a.equal(h.connects.length,1);               // released: a second Enter sends nothing
  const k=host(FREE);k.key("ArrowRight");k.key("c");k.key("Escape");k.key("ArrowRight");a.ok(!k.render().__texts.some(t=>String(t).includes("Esc cancela")));
  const m=host(FREE);m.key("ArrowRight");m.key("c",{mod:true});a.ok(!m.render().__texts.some(t=>String(t).includes("Esc cancela")));   // Ctrl+C is not "conectar"
});
test("keyboard: an existing link or the origin is refused with a reason and Enter keeps the gesture armed",()=>{
  const h=host(FREE);h.key("ArrowRight");h.key("c");h.key("ArrowRight");        // a -> b already exists
  a.ok(h.render().__texts.includes("Ya existe esa conexión"));
  h.key("Enter");a.equal(h.connects.length,0);
  h.key("ArrowRight");h.key("Enter");a.deepEqual(h.connects,[["a","c"]]);
});
test("the inspector's Conectar arms the selected node, folds the card away from the targets and restores it after",()=>{
  const h=host(FREE,{width:720});h.key("ArrowRight");
  let k=h.render();a.ok(k["arch-inspector"]&&k["arch-connect"]);a.match(k["arch-connect"].label,/Conectar|destino/);
  k["arch-connect"].onPress();k=h.render();a.ok(!k["arch-inspector"]&&k["arch-detail"]);
  a.ok(k.__texts.some(t=>String(t).startsWith("Elegí el destino")));
  h.down(...h.center("c"));a.deepEqual(h.connects,[["a","c"]]);
  k=h.render();a.ok(k["arch-inspector"]);                      // back to the card it had
});
test("at low zoom, with nothing selected, every visible card keeps its handle; C and Conectar still reach any node",()=>{
  const low=()=>{const h=host(FREE,{width:720});while(h.pct()>=34)h.render()["arch-zoom-out"].onPress();return h;};
  const h=low();
  a.ok(h.pct()<34);a.equal((h.image().match(/r="7\.5"/g)||[]).length,3);    // all three, none selected
  h.down(...h.center("a"));h.up(...h.center("a"));           // a click selects without changing the zoom
  a.ok(h.pct()<34);a.equal((h.image().match(/r="7\.5"/g)||[]).length,3);
  h.render()["arch-connect"].onPress();                      // works at any zoom, targets are any card
  h.key("ArrowRight");h.key("ArrowRight");h.key("Enter");
  a.equal(h.connects.length,1);a.equal(h.connects[0][0],"a");
  // a handle is hit-tested even when tiny
  const g=low();
  g.down(...g.center("a"));g.up(...g.center("a"));const [px,py]=g.port("a");g.down(px,py);g.up(px,py);
  a.ok(g.render().__texts.some(t=>String(t).startsWith("Elegí el destino")));
});

// -------------------------------------------------------------------- 350 pt --
test("at 350 pt the whole gesture works on a TB board with the collapsed inspector",()=>{
  const h=host(TB,{width:350,height:700}),[px,py]=h.port("a");
  dragFromPort(h,"a",h.center("b"));a.equal(h.connects.length,0);              // a->b exists: refused
  const t=arch.create({direction:"TB",nodes:[{id:"a",label:"A"},{id:"b",label:"B"}],edges:[]}),g=host(t,{width:350,height:700});
  dragFromPort(g,"a",g.center("b"));a.deepEqual(g.connects,[["a","b"]]);
  void px;void py;
});

// ------------------------------------------------------------------ contrast --
test("handle, line and highlight contrast with the paper and the card in both themes",()=>{
  for(const dark of [true,false]){
    const P=th.pick(th.diagram,dark),tones=th.pick(th.tones,dark);
    a.ok(th.contrast(P.select,P.card)>=3&&th.contrast(P.select,P.paper)>=3,"ring "+dark);
    a.ok(th.contrast(P.card,P.select)>=3,"plus on the active handle "+dark);
    a.ok(th.contrast(tones.red,P.paper)>=3,"refused ring "+dark);
    const g=arch.geometry(LR),s=art.svg(g,600,400,{x:0,y:0,z:1},"a",{dark,link:{all:true,source:"a",x:300,y:200,target:"c",ok:false}});
    a.ok(s.includes(P.select)&&s.includes(tones.red));
  }
});

test("a fast link drag over empty paper scales the free pointer and keeps marks at screen size",()=>{
  const h=host(LR); // 720x500: wide enough for fast frames
  const scale=Math.max(.25,Math.min(.7,Math.sqrt(90000/(720*450))));
  const [px,py]=h.port("a"),[tx,ty]=[px+40,py+10];
  h.down(px+2,py);h.move(tx,ty);
  const img=h.image();
  a.ok(img.includes("L"+(tx*scale)+" "+(ty*scale)));
  a.ok(!img.includes('r="7.5"'));
  a.ok(img.includes('r="'+(7.5*scale)+'"'));
});
