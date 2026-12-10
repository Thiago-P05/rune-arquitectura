const test=require("node:test"),a=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path");
const layout=require("../plugin/architecture-layout.js");
const FIXTURE=JSON.parse(fs.readFileSync(path.join(__dirname,"architecture-example.json"),"utf8"));
const doc=layout.create(FIXTURE);
const g=layout.geometry(doc);
const target=g.nodes[10];
const runs=()=>layout.__internals.layoutRuns();

test("a preview moves only its card, adds no document edit and runs no layout",()=>{
  const before=JSON.stringify(doc),count=runs(),other=g.nodes[0],pretty=target.id+"-group-boxes";
  const p=layout.preview(doc,g,target.id,target.x+40,target.y+30);
  a.equal(JSON.stringify(doc),before);
  a.equal(runs(),count);
  a.equal(p.nodes[10].x,target.x+40);
  a.equal(p.nodes[10].y,target.y+30);
  a.equal(p.nodes[0].x,other.x);
  a.equal(p.nodes[0].y,other.y);
  a.equal(p.bounds,g.bounds);
  a.equal(p.direction,doc.direction);
  // Re-asking the untouched document is free: no second layout pass.
  a.equal(layout.geometry(doc),g);
  a.equal(runs(),count);
});

test("edges that do not touch the dragged node keep their exact objects and routes",()=>{
  const p=layout.preview(doc,g,target.id,target.x+40,target.y+30);
  let reused=0,changed=0;
  g.edges.forEach((edge,i)=>{
    const incident=edge.from===target.id||edge.to===target.id;
    if(incident){changed++;a.notEqual(p.edges[i],edge);}
    else{reused++;a.equal(p.edges[i],edge);a.equal(p.edges[i].path,edge.path);a.deepEqual(p.edges[i].points,edge.points);}
  });
  a.ok(reused>0&&changed>0,{reused,changed});
});

test("the group holding the card follows it; other groups stay identical",()=>{
  const p=layout.preview(doc,g,target.id,target.x+5000,target.y+5000);
  const holder=doc.nodes.find(n=>n.id===target.id).group;
  for(let i=0;i<g.groups.length;i++){
    const belongs=doc.nodes.some(n=>n.id===target.id&&n.group===g.groups[i].id);
    if(belongs){
      const before=g.groups[i],after=p.groups[i];
      a.equal(after.id,holder);
      a.ok(after.x!==before.x||after.y!==before.y||after.w!==before.w||after.h!==before.h);
    }else a.equal(p.groups[i],g.groups[i]);
  }
});

test("confirming the gesture is one exact layout and matches the preview for cards, groups and incident edges",()=>{
  const x=target.x+64,y=target.y+48;
  const p=layout.preview(doc,g,target.id,x,y);
  const before=runs();
  const next=layout.move(doc,target.id,x,y);
  const exact=layout.geometry(next);
  a.equal(runs(),before+1);           // the only full pass of the gesture
  a.equal(layout.geometry(next),exact);
  a.equal(runs(),before+1);           // the view's second ask is cached
  exact.nodes.forEach((n,i)=>{
    a.equal(n.x,p.nodes[i].x);a.equal(n.y,p.nodes[i].y);
    a.equal(n.w,p.nodes[i].w);a.equal(n.h,p.nodes[i].h);
  });
  exact.groups.forEach((gr,i)=>{
    a.equal(gr.x,p.groups[i].x);a.equal(gr.y,p.groups[i].y);
    a.equal(gr.w,p.groups[i].w);a.equal(gr.h,p.groups[i].h);
  });
  exact.edges.forEach((edge,i)=>{
    if(edge.from!==target.id&&edge.to!==target.id)return;
    a.deepEqual(edge.points,p.edges[i].points);
    a.equal(edge.path,p.edges[i].path);
  });
  // Confirm is a new document, and the base document is still untouched.
  a.notEqual(next,doc);
  a.equal(g.nodes[10].x,target.x);
});

test("preview rejects an unknown node or a non-finite position",()=>{
  a.throws(()=>layout.preview(doc,g,"missing",0,0),/no node/);
  a.throws(()=>layout.preview(doc,g,target.id,NaN,0),/finite/);
  a.throws(()=>layout.preview(doc,null,target.id,0,0),/document and its geometry/);
});