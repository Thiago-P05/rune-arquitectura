const test=require("node:test"),a=require("node:assert/strict"),crypto=require("node:crypto"),fs=require("node:fs"),path=require("node:path");
const layout=require("../plugin/architecture-layout.js");
const {svg,fullSvg,iconSvg}=require("../plugin/architecture-art.js");
const doc=layout.create(JSON.parse(fs.readFileSync(path.join(__dirname,"architecture-example.json"),"utf8")));
const g=layout.geometry(doc);
const fit=(w,h)=>{const b=g.bounds,z=Math.min((w-32)/(b.w||1),(h-76)/(b.h||1));return {z,x:(w-b.w*z)/2-b.x*z,y:(h-38-b.h*z)/2-b.y*z};};
const hash=s=>crypto.createHash("sha256").update(s).digest("hex").slice(0,16);
const box=e=>{let l=Infinity,t=Infinity,r=-Infinity,b=-Infinity;for(const [x,y] of e.points){l=Math.min(l,x);r=Math.max(r,x);t=Math.min(t,y);b=Math.max(b,y);}return [l,t,r,b];};
const hits=(e,cam,w,h)=>{const [l,t,r,b]=box(e);const vl=-cam.x/cam.z,vr=(w-cam.x)/cam.z,vt=-cam.y/cam.z,vb=(h-cam.y)/cam.z;return r>=vl-4&&l<=vr+4&&b>=vt-4&&t<=vb+4;};

// 0.4.0 painted the diagram on a blue-black paper (hashes a750053067d76fe1 / 3f1f2d2554205090).
// Dark shares the Canvas paper (#000000, neutral cards) and light is a real white, so those
// goldens moved on purpose; these pin the new rest state of each scheme and the default (dark).
test("the painted diagram at rest is pinned per scheme (golden hashes)",()=>{
  a.equal(hash(svg(g,744,661,fit(744,661),null)),"0d4502f6d58b7d68");
  a.equal(hash(svg(g,744,661,fit(744,661),null,{dark:true})),"0d4502f6d58b7d68");
  a.equal(hash(svg(g,350,661,fit(350,661),null)),"b45aa2a185fd5848");
  a.equal(hash(svg(g,744,661,fit(744,661),null,{dark:false})),"86dd16f6905292c1");
  a.equal(hash(svg(g,350,661,fit(350,661),null,{dark:false})),"be51a4198836b00a");
});
test("dark paints the Canvas paper and light paints white; neither leaks into the other",()=>{
  const dark=svg(g,744,661,fit(744,661),null),light=svg(g,744,661,fit(744,661),null,{dark:false});
  a.ok(dark.includes('fill="#000000"')&&dark.includes('fill="#303030"'));
  a.ok(!dark.includes('rx="0" fill="#ffffff"'));
  a.ok(light.includes('rx="0" fill="#ffffff"')&&light.includes('fill="#dddddd"'));
  for(const dim of ["#000000","#1a1a1a","#fafafa","#161616"])a.ok(!light.includes(dim),dim);
  for(const bright of ["#72d7c4","#93baff","#baa7fc","#dedede"])a.ok(!light.includes(bright),bright);
});
test("the diagram colors have the contrast they need on each paper",()=>{
  const th=require("../plugin/theme");
  for(const dark of [true,false]){
    const P=th.pick(th.diagram,dark),tones=th.pick(th.tones,dark);
    for(const [name,c] of Object.entries(tones)){
      const onCard=th.mix(c,P.card,+P.tint),onTag=th.mix(c,P.paper,+P.tagFill);
      a.ok(th.contrast(c,P.paper)>=3,name+" graphic on paper "+dark);
      a.ok(th.contrast(c,onCard)>=4.5,name+" kind label on its tinted card "+dark+" "+th.contrast(c,onCard).toFixed(2));
      a.ok(th.contrast(c,onTag)>=4.5,name+" group label on its tag "+dark+" "+th.contrast(c,onTag).toFixed(2));
      a.ok(th.contrast(P.glyph,c)>=3,name+" icon glyph on its tile "+dark);
    }
    a.ok(th.contrast(P.title,P.card)>=7&&th.contrast(P.desc,P.card)>=7&&th.contrast(P.pillText,P.pill)>=7,"text "+dark);
    a.ok(th.contrast(P.select,P.card)>=7,"selection ring "+dark);
    a.ok(th.contrast(P.miniView,P.miniFill)>=3&&th.contrast(P.miniSelect,P.miniFill)>=7,"minimap "+dark);
  }
});
test("fullSvg draws the whole diagram at 100% for a scheme, with no minimap",()=>{
  const dark=fullSvg(g),light=fullSvg(g,{dark:false});
  a.equal(dark.width,light.width);a.equal(dark.height,light.height);
  a.equal(dark.width,Math.ceil(g.bounds.w+64));a.equal(dark.height,Math.ceil(g.bounds.h+64));
  a.ok(dark.svg.startsWith("<svg ")&&dark.svg.includes('fill="#000000"')&&light.svg.includes('rx="0" fill="#ffffff"'));
  a.ok(!dark.svg.includes(" stroke-width=\"1\"/><rect x=\""+(dark.width-136)));      // no minimap frame
  for(const n of g.nodes)a.ok(dark.svg.includes('<rect x="'+n.x+'" y="'+n.y+'"'),n.id); // every card, even off-screen
  a.ok(fullSvg(g,{pad:8}).width<dark.width);
});
test("iconSvg takes only a kind and a scheme: unknown kinds fall back to the service glyph",()=>{
  const k=iconSvg("database",true),l=iconSvg("database",false);
  a.ok(k.startsWith("<svg ")&&k.includes('width="28"')&&k!==l);
  a.equal(iconSvg("</svg><image/>",true),iconSvg("service",true));
  a.ok(!iconSvg('"><script>',false).includes("script"));
});

test("edges outside the viewport are culled; visible ones keep their exact path",()=>{
  const target=g.nodes[10];
  const cam={z:1.5,x:372-(target.x+target.w/2)*1.5,y:330-(target.y+target.h/2)*1.5};
  const out=svg(g,744,661,cam,null);
  const outEdge=g.edges.find(e=>{const [l,t,r,b]=box(e);const vl=-cam.x/cam.z,vr=(744-cam.x)/cam.z,vt=-cam.y/cam.z,vb=(661-cam.y)/cam.z;return !(r>=vl-4&&l<=vr+4&&b>=vt-4&&t<=vb+4);});
  const inEdge=g.edges.find(e=>hits(e,cam,744,661));
  a.ok(outEdge&&inEdge);
  a.ok(out.includes(inEdge.path));
  const full=svg(g,744,661,fit(744,661),null);
  // The edge path survives only once, in the minimap: the main board culled it.
  const count=(s,p)=>s.split(p).length-1;
  a.equal(count(full,outEdge.path),2);
  a.equal(count(out,outEdge.path),1);
  a.ok(out.length<full.length,{zoom:out.length,fit:full.length});
});

test("during interaction the minimap is a smaller coarse overview, the board stays intact",()=>{
  const cam=fit(744,661);
  const full=svg(g,744,661,cam,null);
  const moving=svg(g,744,661,cam,null,{interact:true});
  a.ok(moving.length<full.length,{full:full.length,moving:moving.length});
  a.ok(moving.includes('<rect x="'+g.nodes[10].x+'"')); // main card still there
});

test("the minimap's static layer is reused across pan and zoom, only its viewport rect moves",()=>{
  const a1=svg(g,744,661,{x:0,y:0,z:1},null),a2=svg(g,744,661,{x:-210,y:-90,z:.8},null);
  const from=s=>s.indexOf('<rect x="608" y="580"');
  const cut=s=>s.slice(from(s),s.lastIndexOf("<rect"));
  a.ok(from(a1)>0&&from(a2)>0);
  a.equal(cut(a1),cut(a2));
  a.notEqual(a1.slice(a1.lastIndexOf("<rect")),a2.slice(a2.lastIndexOf("<rect")));
});
// -------------------------------------------------- fast gesture frame (0.8.2) --
test("fast is opt-in: the default frame is unchanged and decorations are dropped",()=>{
  const cam=fit(744,661),count=(s,re)=>(s.match(re)||[]).length;
  const base=svg(g,744,661,cam,null);
  a.equal(svg(g,744,661,cam,null,{}),base);
  a.equal(svg(g,744,661,cam,null,{fast:false}),base);
  const fast=svg(g,744,661,cam,null,{fast:true});
  a.ok(fast.length<base.length,{fast:fast.length,base:base.length});
  a.ok(count(fast,/<rect /g)<count(base,/<rect /g));       // no shadows or minimap
  a.ok(base.includes('width="124" height="69"')&&!fast.includes('width="124" height="69"'),"the minimap is not painted");
  a.ok(fast.includes('fill="#000000"')&&fast.includes('id="dots"'));     // paper and dots stay
});
test("the fast frame keeps cards, titles, the selection ring and edges+arrowheads",()=>{
  const cam=fit(744,661),base=svg(g,744,661,cam,null);
  const picked=svg(g,744,661,cam,g.nodes[0].id,{fast:true});
  a.equal((picked.match(/stroke-width="3"/g)||[]).length,1);
  a.ok(picked.includes("<use "));
  const edge=g.edges.find(e=>base.includes(e.path));
  a.ok(edge);a.ok(picked.includes(edge.path));
});
test("the fast frame retains descriptions, kind and tech at the visible zoom",()=>{
  const doc=layout.create({nodes:[{id:"a",label:"Nodo",kind:"service",tech:"Go",description:"Una descripción bastante larga"}],edges:[]});
  const g2=layout.geometry(doc),cam={z:1,x:20,y:20},count=(s,re)=>(s.match(re)||[]).length;
  const full=svg(g2,744,661,cam,null),fast=svg(g2,744,661,cam,null,{fast:true});
  a.equal(count(full,/<use /g),count(fast,/<use /g));
  const reduced=svg(g2,520,463,{...cam,z:.315},null,{fast:true,displayZoom:.45});
  a.equal(count(full,/<use /g),count(reduced,/<use /g));
  a.ok(count(fast,/<use /g)>0);
});