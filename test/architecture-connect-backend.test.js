// Backend tests for a manual directed connection in the Arquitectura panel:
// actions.onConnect / controller.connectNodes. The view is stubbed on purpose: this is the
// wrapper transaction (guards, one atomic undo step, Store bytes), not a visual test.
//
// Run: node --test test/architecture-connect-backend.test.js
"use strict";
const test=require("node:test"),a=require("node:assert/strict"),Module=require("node:module");

const fakeView={reset(){},render(){return {p:{key:"arch-board"}};}};
let viewActions=null;
const load=Module._load;
Module._load=function(request){
    if(request==="@opencode/ui")return {};
    if(request==="./architecture-view"){
        return {createArchitectureView:(ctx,actions)=>{viewActions=actions;return fakeView;}};
    }
    return load.apply(this,arguments);
};
const panelModule=require("../plugin/architecture-panel");
const nodeOps=require("../plugin/architecture-actions");
Module._load=load;

const KEY="project:/a";
const NODES=[{id:"a",label:"API",kind:"service"},{id:"b",label:"Base",kind:"database"},
    {id:"c",label:"Cola",kind:"queue"}];
const diagram=(spec={},title="Mapa")=>({kind:"diagram",title,spec:{groups:[],nodes:NODES,edges:[],...spec}});

function host(){
    const state={visible:"visible"},server={key:"local"},buckets=new Map(),signals=new Map();
    let version=0,panel=null;
    function bucket(key,name){
        if(!buckets.has(key))buckets.set(key,{architectures:new Map(),architectureLocks:new Map()});
        return buckets.get(key)[name];
    }
    function signalFor(key,name){
        const id=key+"/"+name;
        if(!signals.has(id))signals.set(id,{cbs:new Set(),
            Connect(fn){this.cbs.add(fn);return {Disconnect:()=>this.cbs.delete(fn)};},
            fire(...args){for(const fn of this.cbs)fn(...args);}});
        return signals.get(id);
    }
    const scoped=(name)=>({
        Get:(id)=>bucket(server.key,name).get(id),
        Set:(id,value)=>{bucket(server.key,name).set(id,value);version++;signalFor(server.key,name).fire(id,value);},
        Version:()=>version,Changed:signalFor(server.key,name),
    });
    const services={
        Layout:{OpenPanel(){},PanelState:()=>state.visible},
        Images:{FromSvg:s=>s,State:()=>({status:"loaded"}),Release(){}},
        Servers:{Current:()=>server.key},
        Store:{SessionValue:(name)=>scoped(name)},
        Toast:{Info(){},Success(){},Error(){}},
    };
    const ctx={
        GetService:(name)=>services[name],
        CreateSignal:()=>({Fire(){}}),
        CreateEditor:()=>({Text:()=>"",SetText(){}}),
        AddMcpTool:(spec)=>({key:"rune-arquitectura."+spec.name}),
        AddCommand(){},AddPanel:(value)=>{panel=value;},
        FocusChanged:{Connect(){return {Connected:true};}},
    };
    const api=panelModule(ctx);
    function render(){
        panel.render({Handler:(f)=>f},{width:900,height:699,sessionId:"ses_a",directory:"/a"});
        return api;
    }
    return {api,panel,render,state,server,
        seed(list){bucket(server.key,"architectures").set(KEY,list);version++;},
        setStore(list){bucket(server.key,"architectures").set(KEY,list);version++;},
        seedValue(value){bucket(server.key,"architectures").set(KEY,value);version++;},
        stored:()=>bucket(server.key,"architectures").get(KEY),
        bucket:(key)=>bucket(key,"architectures").get(KEY),
        locks:()=>bucket(server.key,"architectureLocks").get(KEY),
        setLock(value){bucket(server.key,"architectureLocks").set(KEY,value);version++;},
        version:()=>version};
}

test("connectNodes adds one visible directed edge without touching existing metadata or edges",()=>{
    const h=host();
    const original={id:"b->c",from:"b",to:"c",label:"escribe",style:"async",color:"red"};
    h.seed([diagram({direction:"TB",groups:[{id:"g",label:"Núcleo",color:"#abc"}],
        nodes:[{id:"a",label:"API",kind:"service",status:"existing",group:"g",tech:"Go",icon:"database",color:"teal"},
            {id:"b",label:"Base",kind:"database"},{id:"c",label:"Cola",kind:"queue"}],
        edges:[original]})]);
    h.render();
    const version=h.version();
    a.equal(h.api.connectNodes("a","b"),true);
    const doc=h.api.state().docs[0];
    a.equal(doc.direction,"TB");
    a.equal(doc.title,"Mapa");
    a.deepEqual(doc.groups,[{id:"g",label:"Núcleo",color:"#abc"}]);
    a.deepEqual(doc.nodes.find((n)=>n.id==="a"),
        {id:"a",label:"API",kind:"service",status:"existing",group:"g",tech:"Go",icon:"database",color:"teal"});
    a.deepEqual(doc.edges[0],original);
    a.deepEqual(doc.edges[1],{id:"a->b",from:"a",to:"b",style:"sync"});
    a.equal(doc.edges.length,2);
    a.equal(h.version(),version+1); // one Store write
    a.equal(h.api.state().history[0].past.length,1); // one undo step
    a.deepEqual(h.stored()[0].spec.edges[1],{id:"a->b",from:"a",to:"b",style:"sync"});
    a.equal(h.stored()[0].spec.edges[0].label,"escribe");
    // The opposite direction is a different, legitimate connection.
    h.render();
    a.equal(viewActions.onConnect("b","a"),true);
    a.deepEqual(h.api.state().docs[0].edges.map((e)=>[e.from,e.to]),[["b","c"],["a","b"],["b","a"]]);
    a.equal(h.api.state().history[0].past.length,2);
});

test("a repeated direction, a self edge and missing endpoints are rejected without writes",()=>{
    const h=host();
    h.seed([diagram({edges:[{from:"a",to:"b"}]})]);
    h.render();
    let version=h.version(),raw=JSON.stringify(h.stored()),past=h.api.state().history[0].past.length;
    a.equal(h.api.connectNodes("a","b"),false);
    a.match(h.api.notice(),/already a connection/);
    for(const [from,to,pattern] of [["a","a",/cannot connect to itself/],
        ["a","missing",/is not in this diagram/],["missing","b",/is not in this diagram/],
        [null,"b",/needs both/],["a",undefined,/needs both/]]){
        h.render();
        a.equal(h.api.connectNodes(from,to),false,String(from)+"->"+String(to));
        a.match(h.api.notice(),pattern);
    }
    a.equal(h.version(),version);
    a.equal(JSON.stringify(h.stored()),raw);
    a.equal(h.api.state().docs[0].edges.length,1);
    a.equal(h.api.state().history[0].past.length,past);
});

test("the MAX_EDGES limit rejects the gesture before any write or history entry",()=>{
    const h=host();
    const edges=Array.from({length:400},()=>({from:"a",to:"b"}));
    h.seed([diagram({edges})]);
    h.render();
    a.equal(h.api.state().docs[0].edges.length,400);
    const version=h.version(),raw=JSON.stringify(h.stored()),past=h.api.state().history[0].past.length;
    a.equal(h.api.connectNodes("a","c"),false);
    a.match(h.api.notice(),/already has 400 connections/);
    a.equal(h.version(),version);
    a.equal(JSON.stringify(h.stored()),raw);
    a.equal(h.api.state().docs[0].edges.length,400);
    a.equal(h.api.state().history[0].past.length,past);
});

test("the list byte cap rejects the gesture and keeps the board and its filler intact",()=>{
    const h=host();
    const doc=diagram();
    const filler={kind:"other",blob:""};
    const base=[doc,filler];
    // Leave less room than the edge needs, without exceeding the cap before the gesture.
    const room=panelModule.limits.listBytes-panelModule.bytesOf(base)-40;
    a.ok(room>0);
    filler.blob="z".repeat(room);
    a.ok(panelModule.bytesOf([doc,filler])<=panelModule.limits.listBytes);
    h.seed([doc,filler]);
    h.render();
    a.equal(h.api.state().docs.length,1); // the unknown entry is ignored but preserved
    const version=h.version(),raw=JSON.stringify(h.stored()),past=h.api.state().history[0].past.length;
    a.equal(h.api.connectNodes("a","b"),false);
    a.match(h.api.notice(),/list would exceed/);
    a.equal(h.version(),version);
    a.equal(JSON.stringify(h.stored()),raw);
    a.equal(h.api.state().docs[0].edges.length,0);
    a.equal(h.api.state().history[0].past.length,past);
});

test("a locked board refuses the connection even if the lock lands after the render",()=>{
    const h=host();
    h.seed([diagram()]);
    h.render();
    h.setLock(true);
    const version=h.version(),raw=JSON.stringify(h.stored());
    a.equal(h.api.connectNodes("a","b"),false);
    a.match(h.api.notice(),/locked/);
    a.equal(h.locks(),true); // the guard never unlocks the board
    a.equal(h.version(),version);
    a.equal(JSON.stringify(h.stored()),raw);
    a.equal(h.api.state().docs[0].edges.length,0);
    a.equal(h.api.state().history[0].past.length,0);
});

test("server, visibility, open state and blocked Store reject before writing",()=>{
    let h=host();
    h.seed([diagram()]);h.render();
    h.server.key="remote";
    a.equal(h.api.connectNodes("a","b"),false);
    a.match(h.api.notice(),/server changed/);
    a.equal(h.stored(),undefined);
    a.equal(h.bucket("remote"),undefined);

    h=host();h.seed([diagram()]);h.render();
    h.state.visible="selected";
    a.equal(h.api.connectNodes("a","b"),false);
    a.match(h.api.notice(),/not on screen/);
    a.equal(h.api.state().docs[0].edges.length,0);

    h=host();h.seed([diagram()]);h.render();
    h.panel.onClose();
    a.equal(h.api.connectNodes("a","b"),false);
    a.match(h.api.notice(),/not open/);

    h=host();h.seedValue({broken:true});h.render();
    a.equal(h.api.state().blocked,true);
    a.equal(h.api.connectNodes("a","b"),false);
    a.match(h.api.notice(),/not a list/);
    a.deepEqual(h.stored(),{broken:true});
});

test("an external write or a diagram switch during the gesture wins, and the wrapper writes nowhere",()=>{
    let h=host();
    h.seed([diagram()]);h.render();
    const external=diagram({}, "Externo");
    h.setStore([external]);
    const version=h.version();
    a.equal(h.api.connectNodes("a","b"),false);
    a.match(h.api.notice(),/another window/);
    a.equal(h.version(),version);
    a.equal(h.stored()[0].title,"Externo");
    a.equal(h.stored()[0].spec.edges.length,0);
    a.equal(h.api.state().history[0].past.length,0);

    // Two diagrams: moving from the rendered one to the other without a render fails safely.
    h=host();
    h.seed([diagram({}, "Uno"),diagram({}, "Dos")]);
    h.render();
    a.equal(h.api.state().index,1);
    viewActions.onPrev();
    const v2=h.version(),raw=JSON.stringify(h.stored());
    a.equal(h.api.connectNodes("a","b"),false);
    a.match(h.api.notice(),/visible diagram changed/);
    a.equal(h.version(),v2);
    a.equal(JSON.stringify(h.stored()),raw);
    a.equal(h.api.state().docs[1].edges.length,0);
    // Once the panel shows the other diagram, the same gesture applies to that one only.
    h.render();
    a.equal(h.api.connectNodes("a","b"),true);
    a.equal(h.api.state().docs[0].edges.length,1);
    a.equal(h.api.state().docs[1].edges.length,0);
    a.equal(h.stored()[0].spec.edges.length,1);
    a.equal(h.stored()[1].spec.edges.length,0);
});

test("one undo removes the connection and one redo restores it, as a single atomic step",()=>{
    const h=host();
    h.seed([diagram()]);h.render();
    a.equal(h.api.connectNodes("a","b"),true);
    a.equal(h.api.state().docs[0].edges.length,1);
    a.equal(h.api.state().history[0].past.length,1);
    a.equal(h.api.state().history[0].future.length,0);
    h.render();
    a.equal(h.api.undo(),true);
    a.equal(h.api.state().docs[0].edges.length,0);
    a.equal(h.stored()[0].spec.edges.length,0);
    a.equal(h.api.state().history[0].past.length,0);
    a.equal(h.api.state().history[0].future.length,1);
    h.render();
    a.equal(h.api.redo(),true);
    a.deepEqual(h.api.state().docs[0].edges[0],{id:"a->b",from:"a",to:"b",style:"sync"});
    a.equal(h.stored()[0].spec.edges.length,1);
    a.equal(h.api.state().history[0].future.length,0);
    // Undo/redo still refuse after the board is locked.
    h.render();h.setLock(true);
    const version=h.version();
    a.equal(h.api.undo(),false);
    a.equal(h.version(),version);
});

test("imported duplicate edges survive and the generated id stays unique",()=>{
    const h=host();
    const legacy=[{id:"x",from:"a",to:"b"},{id:"y",from:"a",to:"b"}];
    h.seed([diagram({edges:legacy})]);
    h.render();
    a.equal(h.api.state().docs[0].edges.length,2);
    a.equal(h.api.connectNodes("a","b"),false); // a simple gesture never duplicates the direction
    h.render();
    a.equal(h.api.connectNodes("b","a"),true);
    a.deepEqual(h.api.state().docs[0].edges.map((e)=>e.id),["x","y","b->a"]);
    // Both imported duplicates are still there (no dedupe, no migration); only the
    // document-wide wire normalization that every edit already applies touches their shape.
    a.deepEqual(h.stored()[0].spec.edges.slice(0,2).map((e)=>[e.id,e.from,e.to]),[["x","a","b"],["y","a","b"]]);

    // A generated id only adds the #n suffix when "from->to" is already taken.
    const k=host();
    k.seed([diagram({edges:[{id:"a->b",from:"b",to:"c"}]})]);
    k.render();
    a.equal(k.api.connectNodes("a","b"),true);
    a.equal(k.api.state().docs[0].edges[1].id,"a->b#2");
    a.equal(k.api.state().docs[0].edges[1].from,"a");
    a.equal(k.api.state().docs[0].edges[1].to,"b");
});

test("the pure helper and the empty board follow the same reject/allow rules",()=>{
    const doc={direction:"LR",title:"",groups:[],nodes:[{id:"a",label:"A",kind:"service"},{id:"b",label:"B",kind:"service"}],edges:[]};
    const made=nodeOps.connectEdge(doc,"a","b");
    a.equal(made.ok,true);
    a.equal(doc.edges.length,0); // immutable input
    a.equal(made.doc.edges.length,1);
    for(const [from,to,pattern] of [["a","a",/itself/],["a","b",/already/],["a","x",/not in this diagram/]]){
        a.equal(nodeOps.connectEdge(made.doc,from,to).ok,false,String(from)+"->"+String(to));
        a.match(nodeOps.connectEdge(made.doc,from,to).error,pattern);
    }
    a.equal(nodeOps.connectEdge(made.doc,"b","a").ok,true);
    a.equal(nodeOps.connectEdge(null,"a","b").ok,false);

    const h=host();h.render();
    a.equal(h.api.connectNodes("a","b"),false);
    a.match(h.api.notice(),/no diagram/);
    a.equal(h.stored(),undefined);
});

// --------------------------------------------------------------- delete node --
test("deleteNode quita el nodo y todas sus aristas, sin mutar el original",()=>{
    const doc={direction:"TB",title:"Mapa",
        groups:[{id:"g",label:"Núcleo",description:"Core",color:"teal"}],
        nodes:[{id:"a",label:"A",kind:"service",group:"g",tech:"Go",status:"risk",description:"x"},
               {id:"b",label:"B",kind:"database"},
               {id:"c",label:"C",kind:"queue",x:10,y:20}],
        edges:[{id:"e1",from:"a",to:"b",label:"lee",style:"async"},
               {id:"e2",from:"b",to:"c"},
               {id:"e3",from:"c",to:"a",label:"vuelve"},
               {id:"e4",from:"b",to:"b"}]};
    const out=nodeOps.deleteNode(doc,"a");
    a.equal(out.ok,true);a.equal(out.changed,true);
    a.deepEqual(out.doc.nodes.map(n=>n.id),["b","c"]);
    a.deepEqual(out.doc.edges.map(e=>e.id),["e2","e4"]); // incident edges gone, others intact
    a.deepEqual(out.doc.groups,doc.groups);
    a.equal(out.doc.direction,"TB");a.equal(out.doc.title,"Mapa");
    a.equal(out.doc.nodes[0].label,"B");
    a.equal(out.doc.nodes[1].label,"C");
    a.equal(out.doc.nodes[1].x,10);a.equal(out.doc.nodes[1].y,20);
    // The input document and every object in it are untouched; the output is cloned.
    a.equal(doc.nodes.length,3);a.equal(doc.edges.length,4);
    a.notEqual(out.doc,doc);a.notEqual(out.doc.groups,doc.groups);a.notEqual(out.doc.groups[0],doc.groups[0]);
    a.notEqual(out.doc.nodes,doc.nodes);a.notEqual(out.doc.nodes[0],doc.nodes[1]);
    a.notEqual(out.doc.edges,doc.edges);a.notEqual(out.doc.edges[0],doc.edges[0]);
    // Removing the middle node keeps the non-incident pair and clones them.
    const iso=nodeOps.deleteNode(doc,"b");
    a.deepEqual(iso.doc.nodes.map(n=>n.id),["a","c"]);
    a.deepEqual(iso.doc.edges.map(e=>e.id),["e3"]);
    a.deepEqual(iso.doc.groups,[{id:"g",label:"Núcleo",description:"Core",color:"teal"}]);
});

test("deleteNode con id inexistente o inválido es un no-op explícito",()=>{
    const doc={direction:"LR",title:"",groups:[],nodes:[{id:"a",label:"A",kind:"service"}],edges:[]};
    for(const id of ["z",null,undefined,"",{}]){
        const miss=nodeOps.deleteNode(doc,id);
        a.equal(miss.ok,true,String(id));
        a.equal(miss.changed,false,String(id));
        a.equal(miss.doc,doc,String(id));
    }
    a.equal(nodeOps.deleteNode(null,"a").ok,false);
});
