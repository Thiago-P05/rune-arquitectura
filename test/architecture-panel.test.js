const test=require("node:test"),a=require("node:assert/strict"),Module=require("node:module");
const fs=require("node:fs"),path=require("node:path");
// The Rune host modules are not installed here: stub only what the view reads at render.
const ui=new Proxy({},{get:(_,k)=>k==="hex"?c=>c:(p,children)=>({p,children:Array.isArray(children)?children:[]})});
const plugin={defineWindow:()=>({})};
const load=Module._load;
Module._load=function(request){return request==="@opencode/ui"?ui:load.apply(this,arguments);};
const create=require("../plugin/architecture-panel");
Module._load=load;
const SMALL=require("./architecture-small.json");
const TINY={kind:"diagram",title:"Uno",spec:{nodes:[{id:"n",label:"Checkout"}]}};
const CALL={sessionId:"ses_a",directory:"/a"};

function host(options={}){
    const state={visible:"visible"}, server={key:"local"};
    // Simulated per-server FS buckets: a server switch must not reach the other bucket.
    const buckets=new Map();
    function serverBucket(key,name){
        if(!buckets.has(key))buckets.set(key,{drawings:new Map(),architectures:new Map(),architectureLocks:new Map(),legacyImports:new Map()});
        const perServer=buckets.get(key);
        if(!perServer[name])perServer[name]=new Map();
        return perServer[name];
    }
    let version=0,fires=0,spec=null,panel=null;const writes={};
    const commands=[],panelStateCalls=[];
    // The view creates its three editors in order (name, tech, description); a shared object
    // would leak the description into the name field and hide size regressions.
    const editors=[];
    const calls={toasts:[],downloads:[],fileAs:[],quotes:[],inserts:[]};
    // Host-service knobs; tests flip them before pressing the matching button.
    const modes={workspace:options.workspace||"on",fileAs:options.fileAs||"absent",
        download:options.download||"ok",composer:options.composer||"attach",
        routed:options.routed===undefined?"ses_a":options.routed,inertLocks:!!options.inertLocks};
    // A live Store.Changed per store name: Connect registers, Set fires with (key, value).
    const signals=new Map();
    function signalFor(key,name){
        const id=key+"/"+name;
        if(!signals.has(id))signals.set(id,{cbs:new Set(),
            Connect(fn){this.cbs.add(fn);return {Disconnect:()=>this.cbs.delete(fn)};},
            fire(...args){for(const fn of this.cbs)fn(...args);}});
        return signals.get(id);
    }
    const scoped=(name)=>modes.inertLocks&&name==="architectureLocks"
        ? {Get:()=>undefined,Set(){return;},Version:()=>0}
        : {
            Get:(id)=>{
                if(name==="legacyImports"&&options.marksFailGet)throw new Error("marks get");
                return serverBucket(server.key,name).get(id);
            },
            Set:(id,value)=>{
                if(name==="legacyImports"&&options.marksFailSet)throw new Error("marks set");
                serverBucket(server.key,name).set(id,value);version++;writes[name]=(writes[name]||0)+1;signalFor(server.key,name).fire(id,value);
            },
            Version:()=>version,
            Changed:signalFor(server.key,name),
        };
    // The old Canvas plugin's diagrams and the "rune-canvas.legacyArchitectures"
    // contract it publishes: one live handle, a switchable state and its signal.
    // The old plugin's store is per server too: same board key, different buckets.
    const legacyStore=new Map();
    function legacyServer(name){if(!legacyStore.has(name))legacyStore.set(name,new Map());return legacyStore.get(name);}
    if(options.legacy!==undefined)legacyServer("local").set("project:/a",options.legacy);
    let contractState=options.contract||"active";
    let legacyReads=0;
    const legacyChanged={cbs:new Set(),connects:0,
        Connect(fn){this.connects++;this.cbs.add(fn);return{Disconnect:()=>this.cbs.delete(fn)};},
        fire(){for(const fn of this.cbs)fn(contractState);}};
    const contracts={
        Provide(){return{Withdraw(){}};},
        Use(id){
            if(options.noUse)throw new Error("no Use");
            if(id!=="rune-canvas.legacyArchitectures")return null;
            return {
                State:()=>contractState,
                Get:()=>contractState!=="active"?null:{
                    version:1,
                    get:(key)=>{
                        legacyReads++;
                        if(options.legacyGet)return options.legacyGet(key);
                        const perServer=legacyServer(server.key);
                        return perServer.has(key)?perServer.get(key):[];
                    },
                },
                Generation:()=>0,
                Changed:legacyChanged,
            };
        },
    };
    const services={
        Layout:{OpenPanel(id){panelStateCalls.push(["open",id]);},PanelState:(id,sid)=>{panelStateCalls.push([id,sid]);return state.visible;}},
        Images:{FromSvg:s=>s,State:()=>({status:"loaded"}),Release(){}},
        Servers:{Current:()=>server.key},
        Store:{SessionValue:(name)=>scoped(name)},
        Contracts:options.noContracts?undefined:contracts,
        Toast:{
            Info:(title,text)=>calls.toasts.push({kind:"Info",title,text}),
            Success:(title,text)=>calls.toasts.push({kind:"Success",title,text}),
            Error:(title,text)=>calls.toasts.push({kind:"Error",title,text}),
        },
        Sessions:{Routed:()=>modes.routed===null?null:{id:modes.routed}},
    };
    const workspace={
        SaveDownloadAsync:async(name,content)=>{
            calls.downloads.push({name,content});
            if(modes.download==="error")return {error:"sin espacio"};
            if(modes.download==="undefined")return undefined;
            return {path:"C:/cargas/"+name};
        },
    };
    if(modes.fileAs!=="absent"){
        workspace.SaveFileAsAsync=async(name,content)=>{
            calls.fileAs.push({name,content});
            if(modes.fileAs==="throw")throw new Error("this build has no SaveFileAsAsync");
            if(modes.fileAs==="true")return true;
            if(modes.fileAs==="false")return false;
            return undefined;
        };
    }
    if(modes.workspace!=="off")services.Workspace=workspace;
    if(modes.composer!=="none"){
        const composer={
            Active:()=>modes.composer!=="inactive",
            Directory:()=>modes.composer==="other-dir"?"/b":"/a",
            Quotable:()=>modes.composer!=="unquotable",
            AttachQuote:(spec)=>calls.quotes.push(spec),
            InsertText:(text)=>calls.inserts.push(text),
            SetText:(text)=>{calls.settext=(calls.settext||0)+1;calls.lastSetText=text;},
        };
        if(modes.composer==="insert")delete composer.AttachQuote;
        services.Composer=composer;
    }
    const makeEditor=()=>{const e={v:"",Text(){return this.v;},SetText(v){this.v=v;}};editors.push(e);return e;};
    const ctx={
        GetService:(name)=>services[name],
        CreateSignal:()=>({Fire:()=>{fires++;}}),
        CreateEditor:()=>makeEditor(),
        AddMcpTool:(value)=>{spec=value;return {key:"rune-canvas.architecture_diagram"};},
        AddCommand:(value)=>{commands.push(value);},
        AddPanel:(value)=>{panel=value;},
        FocusChanged:{Connect(){return {Connected:true};}},
    };
    const api=create(ctx);
    function render(props={width:900,height:699,sessionId:"ses_a",directory:"/a"}){
        const tree=panel.render({Handler:f=>f},props);
        const keys={};
        (function visit(t){
            if(t&&typeof t==="object"){
                if(t.p&&typeof t.p==="object"&&t.p.key)keys[t.p.key]=t.p;
                if(Array.isArray(t.children))t.children.forEach(visit);
            }
        })(tree);
        return {tree,keys,texts:collect(tree)};
    }
    function collect(t,out=[]){
        if(typeof t==="string")out.push(t);
        else if(t&&typeof t==="object"){
            if(typeof t.p==="string")out.push(t.p);
            if(Array.isArray(t.children))t.children.forEach(c=>collect(c,out));
        }
        return out;
    }
    return {api,spec,panel,commands,editor:editors[0],editorAt:(i)=>editors[i],key:"project:/a",
        legacyChanged,
        legacy:()=>legacyServer(server.key).get("project:/a"),
        setServer(name){server.key=name;},
        setLegacy(value,key="project:/a"){legacyServer(server.key).set(key,value);version++;},
        marks:(key="project:/a")=>serverBucket(server.key,"legacyImports").get(key),
        reads:()=>legacyReads,
        setContractState(value){contractState=value;},
        get contractState(){return contractState;},
        render,calls,modes,workspace,reopen:()=>create(ctx),
        bucket:(key,name="architectures")=>serverBucket(key,name).get("project:/a"),
        locks:()=>serverBucket(server.key,"architectureLocks").get("project:/a"),
        setLock(value){serverBucket(server.key,"architectureLocks").set("project:/a",value);version++;},
        writeLock(value,key="project:/a"){scoped("architectureLocks").Set(key,value);},
        seed(list){serverBucket(server.key,"architectures").set("project:/a",list);version++;},
        seedValue(value){serverBucket(server.key,"architectures").set("project:/a",value);version++;},
        setStore(list){serverBucket(server.key,"architectures").set("project:/a",list);version++;},
        stored:()=>serverBucket(server.key,"architectures").get("project:/a"),
        storedAt:(key,name="architectures")=>serverBucket(server.key,name).get(key),
        legacyAt:(key)=>legacyServer(server.key).get(key),
        drawings:()=>serverBucket(server.key,"drawings").get("project:/a"),
        version:()=>version,
        writes:name=>writes[name]||0,
        get fires(){return fires;},
        state,server,
    };
}
function sorted(value){
    if(Array.isArray(value))return value.map(sorted);
    if(value&&typeof value==="object")return Object.fromEntries(Object.keys(value).sort().map(k=>[k,sorted(value[k])]));
    return value;
}

test("registers architecture_diagram, its own panel and command, and the separate store",()=>{
    const h=host();
    a.equal(h.spec.name,"architecture_diagram");
    a.equal(typeof h.spec.call,"function");
    a.equal(h.spec.inputSchema.additionalProperties,false);
    a.deepEqual(h.spec.inputSchema.required,["spec"]);
    a.equal(h.spec.inputSchema.properties.kind.const,"diagram");
    a.equal(h.spec.inputSchema.properties.spec.additionalProperties,false);
    a.deepEqual(h.spec.inputSchema.properties.spec.properties.nodes.items.properties.kind.enum,
        ["service","database","queue","cache","client","external","storage","function","note"]);
    a.deepEqual(h.spec.inputSchema.properties.spec.properties.edges.items.properties.style.enum,
        ["sync","async","data","dependency"]);
    a.equal(h.panel.id,"architecture");
    a.equal(h.panel.title,"Arquitectura");
    a.equal(h.panel.launcher,true);
    a.ok(h.panel.width>=700);
    a.equal(h.commands[0].slash.name,"arquitectura");
    a.equal(h.commands[0].id,"architecture");
    const toml=fs.readFileSync(path.join(__dirname,"../plugin/plugin.toml"),"utf8");
    a.match(toml,/id = "rune-arquitectura"/);
    a.match(toml,/name = "Arquitectura"/);
    a.match(toml,/version = "0\.8\.1"/);
    a.match(toml,/contract = "1\.14"/);
    a.match(toml,/entry = "init\.js"/);
    a.match(toml,/name = "architectures"/);
    a.match(toml,/name = "architectureLocks"\nscope = "session"/);
    a.match(toml,/name = "legacyImports"\nscope = "session"/);
    a.doesNotMatch(toml,/name = "drawings"/);
    a.doesNotMatch(toml,/canvasLocks/);
});

test("an empty board renders no diagram; the first call appends and selects it",()=>{
    const h=host();
    const empty=h.render();
    a.ok(!empty.keys["arch-board"]);
    a.deepEqual(h.api.state().docs,[]);
    h.render();
    const r=h.api.call(SMALL,CALL);
    a.equal(r.ok,true);
    a.equal(r.id,"local/project:/a#0");
    a.equal(r.index,0);a.equal(r.count,1);
    a.equal(r.title,"Procesamiento de pedidos");
    a.equal(r.direction,"TB");
    a.equal(r.nodes,6);a.equal(r.edges,5);a.equal(r.groups,2);
    a.equal(r.undo,0);a.equal(r.redo,0);a.equal(r.stored,1);
    const stored=h.stored();
    a.equal(stored.length,1);
    a.equal(stored[0].kind,"diagram");
    a.deepEqual(Object.keys(stored[0]).sort(),["kind","spec","title"]);
    a.equal(stored[0].title,"Procesamiento de pedidos");
    a.equal(stored[0].spec.direction,"TB");
    a.equal(stored[0].spec.nodes.length,6);
    a.equal(h.drawings(),undefined); // never writes the free-canvas Store
    const shown=h.render();
    a.ok(shown.keys["arch-board"]);
    a.ok(shown.texts.includes("Procesamiento de pedidos"));
});

test("a second call appends a new diagram instead of replacing the first",()=>{
    const h=host();h.render();
    h.api.call(SMALL,CALL);
    const first=h.api.state().docs[0];
    const version=h.version();
    const r=h.api.call(TINY,CALL);
    a.equal(r.ok,true);
    a.equal(r.index,1);a.equal(r.count,2);a.equal(r.id,"local/project:/a#1");
    a.equal(h.version(),version+1); // exactly one Store write
    a.equal(h.stored().length,2);
    a.equal(h.stored()[0].title,"Procesamiento de pedidos");
    a.equal(h.stored()[1].title,"Uno");
    a.equal(h.api.state().docs[0],first); // identity of the old diagram is intact
    a.equal(h.api.state().history[0].past.length,0);
    a.equal(h.api.state().history[1].past.length,0);
});

test("prev/next keeps both diagrams, adds no undo, and survives a close/reopen",()=>{
    const h=host();h.render();
    h.api.call(SMALL,CALL);h.api.call(TINY,CALL);
    let shown=h.render();
    a.ok(shown.texts.includes("2/2"));
    shown.keys["arch-prev"].onPress();
    a.equal(h.api.state().index,0);
    a.equal(h.api.state().docs.length,2);
    a.equal(h.api.state().history[0].past.length,0);
    a.equal(h.api.state().history[1].past.length,0);
    shown=h.render();
    a.ok(shown.texts.includes("1/2"));
    a.ok(shown.keys["arch-board"]);
    shown.keys["arch-next"].onPress();
    a.equal(h.api.state().index,1);
    h.panel.onClose();
    a.equal(h.api.panel().open,false);
    const reopened=h.render();
    a.ok(reopened.keys["arch-board"]);
    a.equal(h.api.state().docs.length,2);
    a.equal(h.api.state().index,1);
    a.equal(h.api.state().history[0].past.length,0);
    a.equal(h.stored().length,2);
});

test("a drag edit is one undo/redo step for that document, and persists once",()=>{
    const h=host();h.render();h.api.call(TINY,CALL);
    let shown=h.render({width:500,height:699,sessionId:"ses_a",directory:"/a"});
    const surface=shown.keys["arch-board"], e=(x,y)=>({x,y,button:"left"});
    const version=h.version();
    surface.onPointerDown(e(250,275));
    surface.onPointerMove(e(265,290));
    a.equal(h.api.state().history[0].past.length,0); // nothing committed during the drag
    a.equal(h.version(),version);
    surface.onPointerUp(e(280,305));
    a.equal(h.api.state().history[0].past.length,1);
    a.equal(h.version(),version+1);
    const moved=h.api.state().docs[0].nodes[0];
    a.equal(typeof moved.x,"number");
    a.ok(moved.x>0);
    shown=h.render({width:500,height:699,sessionId:"ses_a",directory:"/a"});
    shown.keys["arch-undo"].onPress();
    a.equal(h.api.state().history[0].past.length,0);
    a.equal(h.api.state().docs[0].nodes[0].x,undefined);
    a.equal(h.stored()[0].spec.nodes[0].x,undefined);
    shown=h.render({width:500,height:699,sessionId:"ses_a",directory:"/a"});
    shown.keys["arch-redo"].onPress();
    a.equal(h.api.state().docs[0].nodes[0].x,moved.x);
    a.equal(h.stored()[0].spec.nodes[0].x,moved.x);
});

test("an external write during a drag wins and the local edit is never persisted",()=>{
    const h=host();h.render();h.api.call(TINY,CALL);
    let shown=h.render({width:500,height:699,sessionId:"ses_a",directory:"/a"});
    const surface=shown.keys["arch-board"],e=(x,y)=>({x,y,button:"left"});
    surface.onPointerDown(e(250,275));
    surface.onPointerMove(e(265,290));
    const external={kind:"diagram",title:"Externo",spec:{nodes:[{id:"e"}]}};
    h.setStore([external]);
    const version=h.version();
    surface.onPointerUp(e(280,305));
    a.equal(h.version(),version); // no write over the external diagram
    a.equal(h.stored().length,1);
    a.equal(h.stored()[0].title,"Externo");
    a.equal(h.api.state().docs[0].title,"Externo");
    a.equal(h.api.state().history[0].past.length,0);
});

test("manual edit and undo/redo refuse a server switch before a render",()=>{
    const h=host();h.render();h.api.call(TINY,CALL);
    let shown=h.render({width:500,height:699,sessionId:"ses_a",directory:"/a"});
    let surface=shown.keys["arch-board"];
    const e=(x,y)=>({x,y,button:"left"});
    surface.onPointerDown(e(250,275));surface.onPointerMove(e(265,290));surface.onPointerUp(e(280,305));
    a.equal(h.api.state().history[0].past.length,1);
    shown=h.render({width:500,height:699,sessionId:"ses_a",directory:"/a"});
    surface=shown.keys["arch-board"];
    const raw=JSON.stringify(h.bucket("local")), version=h.version();
    a.equal(h.bucket("remote"),undefined);
    h.server.key="remote"; // same Store version, different server bucket
    a.equal(h.api.undo(),false);
    a.equal(h.api.redo(),false);
    a.equal(h.version(),version);
    a.equal(JSON.stringify(h.bucket("local")),raw);
    a.equal(h.bucket("remote"),undefined);
    a.equal(h.api.state().history[0].past.length,1);
    a.match(h.api.notice(),/server changed/);
    // The still-rendered local surface must not write either bucket.
    surface.onPointerDown(e(250,275));surface.onPointerMove(e(265,290));surface.onPointerUp(e(280,305));
    a.equal(h.version(),version);
    a.equal(JSON.stringify(h.bucket("local")),raw);
    a.equal(h.bucket("remote"),undefined);
    a.equal(h.api.state().history[0].past.length,1);
    a.match(h.api.notice(),/server changed/);
});

test("manual edit and undo refuse a hidden or closed panel",()=>{
    const h=host();h.render();h.api.call(TINY,CALL);
    let shown=h.render({width:500,height:699,sessionId:"ses_a",directory:"/a"});
    const e=(x,y)=>({x,y,button:"left"});
    shown.keys["arch-board"].onPointerDown(e(250,275));
    shown.keys["arch-board"].onPointerMove(e(265,290));
    shown.keys["arch-board"].onPointerUp(e(280,305));
    a.equal(h.api.state().history[0].past.length,1);
    shown=h.render({width:500,height:699,sessionId:"ses_a",directory:"/a"});
    const version=h.version(),raw=JSON.stringify(h.stored());
    h.state.visible="selected";
    a.equal(h.api.undo(),false);
    a.equal(h.version(),version);
    a.equal(JSON.stringify(h.stored()),raw);
    a.match(h.api.notice(),/not on screen/);
    shown=h.render({width:500,height:699,sessionId:"ses_a",directory:"/a"});
    shown.keys["arch-board"].onPointerDown(e(250,275));
    shown.keys["arch-board"].onPointerMove(e(265,290));
    shown.keys["arch-board"].onPointerUp(e(280,305));
    a.equal(h.version(),version);
    a.equal(JSON.stringify(h.stored()),raw);
    a.equal(h.api.state().history[0].past.length,1);
    a.match(h.api.notice(),/not on screen/);
    h.panel.onClose();
    a.equal(h.api.undo(),false);
    a.equal(h.version(),version);
    a.equal(JSON.stringify(h.stored()),raw);
    a.match(h.api.notice(),/not open/);
});

test("manual edits validate the candidate and never persist a doc loadList would drop",()=>{
    // A pin outside the supported magnitude range.
    let h=host();h.render();h.api.call(TINY,CALL);
    let shown=h.render({width:500,height:699,sessionId:"ses_a",directory:"/a"});
    let surface=shown.keys["arch-board"],e=(x,y)=>({x,y,button:"left"});
    const version=h.version(),raw=JSON.stringify(h.stored());
    surface.onPointerDown(e(250,275));surface.onPointerMove(e(2000000,275));surface.onPointerUp(e(2000000,275));
    a.equal(h.version(),version);
    a.equal(JSON.stringify(h.stored()),raw);
    a.equal(h.api.state().docs[0].nodes[0].x,undefined);
    a.equal(h.api.state().history[0].past.length,0);
    a.match(h.api.notice(),/pinned position|outside|rejected/);

    // A rename that pushes a document just under 128 KiB over the per-document cap.
    h=host();h.render();
    const nodes=Array.from({length:122},(_,i)=>({id:"n"+i,label:"Nodo "+i,description:"x".repeat(1000)}));
    const near={kind:"diagram",spec:{groups:[{id:"g",description:"g".repeat(980)}],nodes}};
    a.equal(h.api.call(near,CALL).ok,true);
    shown=h.render({width:500,height:699,sessionId:"ses_a",directory:"/a"});
    shown.keys["arch-board"].onKeyDown({key:"ArrowRight"});
    shown=h.render({width:500,height:699,sessionId:"ses_a",directory:"/a"});
    shown.keys["arch-detail"].onPress();
    shown=h.render({width:500,height:699,sessionId:"ses_a",directory:"/a"});
    shown.keys["arch-rename"].onPress();
    h.editor.SetText("Z".repeat(80));
    shown=h.render({width:500,height:699,sessionId:"ses_a",directory:"/a"});
    const version2=h.version(),raw2=JSON.stringify(h.stored());
    shown.keys["arch-save"].onPress();
    a.equal(h.version(),version2);
    a.equal(JSON.stringify(h.stored()),raw2);
    a.equal(h.api.state().docs[0].nodes[0].label,"Nodo 0");
    a.equal(h.api.state().history[0].past.length,0);
    a.match(h.api.notice(),/too large|rejected/);
});

test("unknown and corrupt Store entries are preserved by append and edit",()=>{
    const corrupt={kind:"other",payload:"x"};
    let h=host();h.seed([corrupt,TINY]);h.render();
    a.equal(h.api.state().docs.length,1);
    const r=h.api.call(TINY,CALL);
    a.equal(r.ok,true);a.equal(r.count,2);
    a.equal(h.stored().length,3);
    a.deepEqual(h.stored()[0],corrupt);
    a.equal(h.stored()[1].title,"Uno");
    a.equal(h.stored()[2].title,"Uno");

    h=host();h.seed([TINY,{kind:"other"}]);h.render();
    let shown=h.render({width:500,height:699,sessionId:"ses_a",directory:"/a"});
    const e=(x,y)=>({x,y,button:"left"});
    shown.keys["arch-board"].onPointerDown(e(250,275));
    shown.keys["arch-board"].onPointerMove(e(265,290));
    shown.keys["arch-board"].onPointerUp(e(280,305));
    a.equal(h.stored().length,2);
    a.deepEqual(h.stored()[1],{kind:"other"});
    a.equal(h.api.state().history[0].past.length,1);
    a.equal(h.api.state().docs[0].nodes[0].x === undefined,false);
    // Undo restores the document through the same raw entry, still keeping the corrupt one.
    shown=h.render({width:500,height:699,sessionId:"ses_a",directory:"/a"});
    shown.keys["arch-undo"].onPress();
    a.equal(h.api.state().docs[0].nodes[0].x,undefined);
    a.equal(h.stored().length,2);
    a.deepEqual(h.stored()[1],{kind:"other"});
});

test("a non-list Store value or an already oversized raw list is rejected without overwrite",()=>{
    let h=host();h.seedValue({broken:true});h.render();
    a.equal(h.api.state().blocked,true);
    a.equal(h.api.state().docs.length,0);
    const version=h.version(),value=h.stored();
    a.throws(()=>h.api.call(TINY,CALL),/not a list/);
    a.equal(h.version(),version);
    a.equal(h.stored(),value);
    a.equal(h.api.undo(),false);
    a.equal(h.api.redo(),false);
    a.equal(h.version(),version);

    const huge={kind:"other",blob:"z".repeat(600000)};
    h=host();h.seed([TINY,huge]);h.render();
    a.equal(h.api.state().docs.length,1);
    const v2=h.version(),raw2=h.stored();
    a.throws(()=>h.api.call(TINY,CALL),/list would exceed/);
    a.equal(h.version(),v2);
    a.equal(h.stored(),raw2);
    a.equal(h.stored().length,2);
    // Manual edits must also reject instead of dropping the corrupt raw entry.
    let shown=h.render({width:500,height:699,sessionId:"ses_a",directory:"/a"});
    const e=(x,y)=>({x,y,button:"left"});
    shown.keys["arch-board"].onPointerDown(e(250,275));
    shown.keys["arch-board"].onPointerMove(e(265,290));
    shown.keys["arch-board"].onPointerUp(e(280,305));
    a.equal(h.version(),v2);
    a.equal(h.stored(),raw2);
    a.equal(h.api.state().history[0].past.length,0);
    a.match(h.api.notice(),/list would exceed|rejected/);
});

test("an explicit rename is one undo step, not one per keystroke",()=>{
    const h=host();h.render();h.api.call(TINY,CALL);
    let shown=h.render({width:500,height:699,sessionId:"ses_a",directory:"/a"});
    shown.keys["arch-board"].onKeyDown({key:"ArrowRight"});
    shown=h.render({width:500,height:699,sessionId:"ses_a",directory:"/a"});
    shown.keys["arch-detail"].onPress();
    shown=h.render({width:500,height:699,sessionId:"ses_a",directory:"/a"});
    shown.keys["arch-rename"].onPress();
    h.editor.SetText("Entrada");
    shown=h.render({width:500,height:699,sessionId:"ses_a",directory:"/a"});
    shown.keys["arch-save"].onPress();
    a.equal(h.api.state().docs[0].nodes[0].label,"Entrada");
    a.equal(h.api.state().history[0].past.length,1);
    a.equal(h.stored()[0].spec.nodes[0].label,"Entrada");
    shown=h.render({width:500,height:699,sessionId:"ses_a",directory:"/a"});
    shown.keys["arch-undo"].onPress();
    a.equal(h.api.state().docs[0].nodes[0].label,"Checkout");
    a.equal(h.stored()[0].spec.nodes[0].label,"Checkout");
});

test("invalid input writes nothing: unknown keys, enums, duplicates and limits",()=>{
    const cases=[
        [{kind:"diagram"},/expected a "spec"/],
        [{...SMALL,items:[]},/payload\.items: unsupported key/],
        [{kind:"diagram",spec:{nodes:[{id:"a",url:"file:///x"}]}},/spec\.nodes\[0\]\.url: unsupported key/],
        [{kind:"diagram",spec:{nodes:[{id:"a",kind:"quantum"}]}},/spec\.nodes\[0\]\.kind: expected one of/],
        [{kind:"diagram",spec:{nodes:[{id:"a",status:"maybe"}]}},/spec\.nodes\[0\]\.status: expected one of/],
        [{kind:"diagram",spec:{direction:"UP",nodes:[{id:"a"}]}},/spec\.direction: expected one of/],
        [{kind:"diagram",spec:{nodes:[{id:"a"},{id:"a"}]}},/duplicate node id "a"/],
        [{kind:"diagram",spec:{nodes:[{id:"a",x:"1",y:"2"}]}},/spec\.nodes\[0\]\.x: expected a finite number/],
        [{kind:"diagram",spec:{nodes:[{id:"a",x:1e308,y:0}]}},/spec\.nodes\[0\]\.x: must be within/],
        [{kind:"other",spec:{nodes:[]}},/payload\.kind: only the "diagram" kind/],
        [undefined,/expected a JSON object/],
    ];
    for(const [payload,pattern] of cases){
        const h=host();h.render();
        const version=h.version();
        a.throws(()=>h.api.call(payload,CALL),pattern,String(JSON.stringify(payload)).slice(0,80));
        a.equal(h.version(),version);
        a.deepEqual(h.api.state().docs,[]);
        a.equal(h.stored(),undefined);
    }
});

test("a partial invalid document is not added (all-or-nothing)",()=>{
    const h=host();h.render();
    const payload={kind:"diagram",spec:{nodes:[{id:"a"},{id:"b",label:"Ok"}],edges:[{from:"a",to:"missing"}]}};
    const version=h.version();
    a.throws(()=>h.api.call(payload,CALL),/does not exist/);
    a.equal(h.version(),version);
    a.deepEqual(h.api.state().docs,[]);
});

test("an external write to the same board is preserved, then absorbed on refresh",()=>{
    const h=host();h.render();h.api.call(SMALL,CALL);
    const external={kind:"diagram",title:"Externo",spec:{nodes:[{id:"x",label:"Otro"}]}};
    h.setStore([external]);
    a.throws(()=>h.api.call(TINY,CALL),/changed in another window/);
    a.equal(h.stored().length,1);
    a.equal(h.stored()[0].title,"Externo"); // the external diagram is still there
    a.equal(h.api.state().docs[0].title,"Procesamiento de pedidos"); // local was not mutated
    h.render(); // the refresh the error asks for
    a.equal(h.api.state().docs.length,1);
    a.equal(h.api.state().docs[0].title,"Externo");
    a.equal(h.api.state().history[0].past.length,0);
    const r=h.api.call(TINY,CALL);
    a.equal(r.ok,true);a.equal(r.count,2);
    a.deepEqual(h.stored().map(d=>d.title),["Externo","Uno"]);
});

test("init.js registers only the Arquitectura contribution",()=>{
    let setup=null;
    const pluginHost={defineWindow:(cb)=>{setup=cb;return {};}};
    const cache={};
    for(const id of ["../plugin/init","../plugin/architecture-panel"]){
        cache[id]=require.resolve(id);delete require.cache[cache[id]];
    }
    const saved=Module._load;
    Module._load=function(request){return request==="@opencode/plugin"?pluginHost:request==="@opencode/ui"?ui:saved.apply(this,arguments);};
    try{
        require("../plugin/init");
        a.equal(typeof setup,"function");
        const tools=[],panels=[],commands=[],stores=[];
        const maps={};
        const ctx={
            GetService:(name)=>name==="Store"?{SessionValue:(n)=>{stores.push(n);maps[n]=new Map();return {Get:id=>maps[n].get(id),Set:(id,v)=>maps[n].set(id,v),Version:()=>0};}}:{
                Layout:{OpenPanel(){},PanelState:()=>"visible"},
                Images:{FromSvg:s=>s,State:()=>({status:"loaded"}),Release(){}},
                Servers:{Current:()=>"local"},
            }[name],
            CreateSignal:()=>({Fire(){}}),CreateEditor:()=>({Text:()=>"",SetText(){}}),
            AddMcpTool:(value)=>{tools.push(value);return {key:"rune-canvas."+value.name};},
            AddCommand:(value)=>commands.push(value),
            AddPanel:(value)=>panels.push(value),
            FocusChanged:{Connect(){return {Connected:true};}},
        };
        setup(ctx);
        a.deepEqual(tools.map(t=>t.name),["architecture_diagram"]);
        a.deepEqual(panels.map(p=>p.id),["architecture"]);
        a.deepEqual(commands.map(c=>c.slash.name),["arquitectura"]);
        // architectures + legacyImports are opened at setup; the lock store is
        // acquired on the first render, and Canvas stores never here.
        a.deepEqual(stores.sort(),["architectures","legacyImports"]);
    }finally{
        Module._load=saved;
        for(const id of Object.keys(cache))delete require.cache[cache[id]];
    }
});

// ------------------------------------------- importación heredada de Canvas --
const LEGACY_A={kind:"diagram",title:"Legado A",spec:{nodes:[{id:"a",label:"A"}]}};
const LEGACY_B={kind:"diagram",title:"Legado B",spec:{nodes:[{id:"b",label:"B"}]}};

test("legacy import copies the old Canvas diagrams once, then never writes again",()=>{
    const h=host({legacy:[LEGACY_A]});
    h.render();
    a.deepEqual(h.stored(),[LEGACY_A]);
    a.equal(h.marks(),true);
    a.equal(h.api.state().docs.length,1);
    a.equal(h.api.state().docs[0].title,"Legado A");
    a.deepEqual(h.legacy(),[LEGACY_A]);      // the Canvas data is only read
    const writes=h.version();
    h.render();
    a.equal(h.version(),writes);             // no second write: local is no longer empty
    a.equal(h.api.state().docs.length,1);
    a.equal(h.stored().length,1);
});

test("legacy import never overwrites a non-empty local board",()=>{
    const h=host({legacy:[LEGACY_A]});
    h.seed([LEGACY_B]);
    h.render();
    a.deepEqual(h.stored(),[LEGACY_B]);
    a.equal(h.marks(),undefined);
    a.deepEqual(h.legacy(),[LEGACY_A]);
});

test("an inactive contract is not marked and imports when it becomes active",()=>{
    const h=host({legacy:[LEGACY_A],contract:"inactive"});
    h.render();
    a.equal(h.stored(),undefined);
    a.equal(h.marks(),undefined);
    a.equal(h.legacyChanged.connects,1);     // the panel follows the contract while it waits
    const fires=h.fires;
    h.legacyChanged.fire();                  // the provider appears: it wakes the open panel
    a.equal(h.fires,fires+1);
    h.setContractState("active");
    a.equal(h.stored(),undefined);           // the signal alone writes nothing
    h.render();
    a.deepEqual(h.stored(),[LEGACY_A]);
    a.equal(h.marks(),true);
});

test("an empty legacy list is marked without writing anything",()=>{
    const h=host({legacy:[]});
    h.render();
    a.equal(h.stored(),undefined);
    a.equal(h.marks(),true);
    a.deepEqual(h.api.state().docs,[]);
});

test("a corrupt local value is never overwritten, and a bad provider never writes",()=>{
    const corrupt={not:"a list"};
    const h=host({legacy:[LEGACY_A]});
    h.seedValue(corrupt);
    h.render();
    a.deepEqual(h.stored(),corrupt);
    a.equal(h.marks(),undefined);
    a.deepEqual(h.legacy(),[LEGACY_A]);

    for(const legacyGet of [()=>({nope:true}),()=>undefined,()=>{throw new Error("get failed");}]){
        const bad=host({legacy:[LEGACY_A],legacyGet});
        bad.render();
        a.equal(bad.stored(),undefined);
        a.equal(bad.marks(),undefined);
    }
});

test("a provider that fails once is unknown, unmarked, and imports on the next render",()=>{
    let calls=0;
    const h=host({legacy:[LEGACY_A],legacyGet:()=>{
        if(calls++===0)throw new Error("store read failed");
        return [LEGACY_A];
    }});
    h.render();
    a.equal(h.stored(),undefined);
    a.equal(h.marks(),undefined);           // unknown is not a confirmed empty board
    a.equal(h.reads(),1);
    a.deepEqual(h.api.state().docs,[]);
    h.render();                             // the retry the contract asks for
    a.deepEqual(h.stored(),[LEGACY_A]);
    a.equal(h.marks(),true);
    a.equal(h.reads(),2);
});

test("a failing mark store still respects window memory for a confirmed empty legacy list",()=>{
    const h=host({legacy:[],marksFailSet:true});
    h.render();
    a.equal(h.stored(),undefined);
    a.equal(h.marks(),undefined);           // Set failed: no durable mark is promised
    a.equal(h.reads(),1);
    h.render();h.render();
    a.equal(h.reads(),1);                   // window memory: the bridge is not queried again
    a.equal(h.marks(),undefined);
});

test("a failing mark store imports once per window and clearing the local board does not reimport",()=>{
    const h=host({legacy:[LEGACY_A],marksFailSet:true});
    h.render();
    a.deepEqual(h.stored(),[LEGACY_A]);
    a.equal(h.marks(),undefined);
    const reads=h.reads();
    h.seed([]);                             // the person empties the local board
    h.render();
    a.deepEqual(h.stored(),[]);             // memory mark: the old list is not resurrected
    a.equal(h.reads(),reads);
    a.deepEqual(h.api.state().docs,[]);
});

test("an unreadable mark store does not block a real import",()=>{
    const h=host({legacy:[LEGACY_A],marksFailGet:true});
    h.render();
    a.deepEqual(h.stored(),[LEGACY_A]);
    a.equal(h.marks(),true);                // Set still works, so the mark is durable
});

test("a missing contract, or one without Use, leaves the board untouched and retries",()=>{
    for(const options of [{noContracts:true},{noUse:true}]){
        const h=host({legacy:[LEGACY_A],...options});
        h.render();
        a.equal(h.stored(),undefined);
        a.equal(h.marks(),undefined);
        h.render();
        a.equal(h.stored(),undefined);
        a.equal(h.marks(),undefined);
    }
});

test("switching boards imports each board's own legacy list without mixing them",()=>{
    const h=host({legacy:[LEGACY_A]});
    h.setLegacy([LEGACY_B],"project:/b");
    h.render();
    a.deepEqual(h.stored(),[LEGACY_A]);
    const other={width:900,height:699,sessionId:"ses_a",directory:"/b"};
    h.render(other);
    a.deepEqual(h.storedAt("project:/b"),[LEGACY_B]);
    a.deepEqual(h.storedAt("project:/a"),[LEGACY_A]);
    a.deepEqual(h.api.state().docs.map(d=>d.title),["Legado B"]);
    h.render();
    a.deepEqual(h.api.state().docs.map(d=>d.title),["Legado A"]);
    a.equal(h.marks("project:/b"),true);
    a.equal(h.marks("project:/a"),true);
});

test("the same board key on another server is another board: window memory does not block its import",()=>{
    const h=host({legacy:[]});               // local, board /a, confirmed empty
    h.render();
    a.equal(h.marks("project:/a"),true);     // local's own durable mark
    a.equal(h.reads(),1);
    h.setServer("remote");                   // same board key, another server bucket
    h.setLegacy([LEGACY_A]);                 // and the old diagrams live there
    h.render();
    a.deepEqual(h.storedAt("project:/a"),[LEGACY_A]); // local memory must not block remote
    a.equal(h.marks("project:/a"),true);              // remote keeps its own mark
    const reads=h.reads();
    h.render();
    a.equal(h.reads(),reads);                // no duplicate import on the same server
    a.deepEqual(h.storedAt("project:/a"),[LEGACY_A]);
});

test("the import write is this render's stamp and never looks like an external change",()=>{
    const h=host({legacy:[LEGACY_A]});
    h.render();
    const doc=h.api.state().docs[0];
    h.render();
    a.equal(h.api.notice(),"");
    a.equal(h.api.state().docs[0],doc);      // same object: no reload, no history reset
    const r=h.api.call(TINY,CALL);
    a.equal(r.ok,true);
    a.equal(r.count,2);
    a.deepEqual(h.stored().map(d=>d.title),["Legado A","Uno"]);
    a.deepEqual(h.legacy(),[LEGACY_A]);
});

test("a Store key reorder is not a content change and keeps history",()=>{
    const h=host();h.render();h.api.call(TINY,CALL);
    h.api.state().docs; // warm
    const copy=sorted(h.stored());
    h.setStore(copy);
    const r=h.api.call(SMALL,CALL);
    a.equal(r.ok,true);a.equal(r.count,2);
    a.equal(h.api.state().history[0].past.length,0);
    a.equal(h.stored().length,2);
});

test("server, session, directory, visibility, open state and freshness guard every call",()=>{
    const h=host();
    a.throws(()=>h.api.call(TINY,CALL),/has not rendered yet/);
    h.render();
    h.state.visible="selected";
    a.throws(()=>h.api.call(TINY,CALL),/not on screen/);
    h.state.visible="visible";
    a.throws(()=>h.api.call(TINY,{sessionId:"ses_b",directory:"/a"}),/shows ses_a/);
    a.throws(()=>h.api.call(TINY,{sessionId:"ses_a",directory:"/b"}),/workspace/);
    h.panel.onClose();
    a.throws(()=>h.api.call(TINY,CALL),/is not open/);
    h.render();
    h.server.key="remote";
    const before=h.version();
    a.throws(()=>h.api.call(TINY,CALL),/server changed/);
    a.equal(h.version(),before);
    a.deepEqual(h.api.state().docs,[]);
});

test("the board and document size limits reject without writing",()=>{
    // 24 diagrams already stored.
    const seed=Array.from({length:24},(_,i)=>({kind:"diagram",title:"D"+i,spec:{nodes:[{id:"n"+i}]}}));
    let h=host();h.seed(seed);h.render();
    a.equal(h.api.state().docs.length,24);
    let version=h.version();
    a.throws(()=>h.api.call(TINY,CALL),/already has 24 diagrams/);
    a.equal(h.version(),version);

    // One document over the per-document byte cap (200 nodes x 1000-char descriptions).
    h=host();h.render();
    const big={kind:"diagram",spec:{nodes:Array.from({length:200},(_,i)=>({id:"n"+i,description:"x".repeat(1000)}))}};
    version=h.version();
    a.throws(()=>h.api.call(big,CALL),/document: too large/);
    a.equal(h.version(),version);
    a.deepEqual(h.api.state().docs,[]);

    // A stored list already near the list cap plus one more document.
    const heavy=Array.from({length:5},(_,d)=>({kind:"diagram",title:"H"+d,
        spec:{nodes:Array.from({length:110},(_,i)=>({id:"n"+i,label:"Nodo "+i,description:"y".repeat(1000)}))}}));
    h=host();h.seed(heavy);h.render();
    a.equal(h.api.state().docs.length,5);
    version=h.version();
    a.throws(()=>h.api.call(TINY,CALL),/list would exceed/);
    a.equal(h.version(),version);
    a.equal(h.api.state().docs.length,5);
});

test("creating the first node makes a validated Diagrama nuevo, selects it and is one undo step",()=>{
    const h=host();
    let shown=h.render();
    a.ok(!shown.keys["arch-board"]);
    shown.keys["arch-add-empty"].onPress();
    h.editor.SetText("API publica");
    shown=h.render();
    a.ok(shown.keys["arch-create"]);
    shown.keys["arch-new-save"].onPress();
    const s=h.api.state();
    a.equal(s.docs.length,1);
    a.equal(s.docs[0].title,"Diagrama nuevo");
    a.equal(s.docs[0].nodes.length,1);
    a.equal(s.docs[0].nodes[0].id,"api-publica");
    a.equal(s.docs[0].nodes[0].label,"API publica");
    a.equal(s.docs[0].nodes[0].kind,"service");
    a.equal(h.stored().length,1);
    a.equal(h.stored()[0].title,"Diagrama nuevo");
    a.equal(h.stored()[0].spec.nodes[0].id,"api-publica");
    a.equal(s.history[0].past.length,1); // the empty diagram is the undo step
    const made=h.render();
    a.ok(made.keys["arch-board"]);
    a.ok(made.keys["arch-inspector"]); // selected through the id the callback returned
    a.ok(made.texts.some(t=>String(t).startsWith("1 nodos")));
    let u=h.render();u.keys["arch-undo"].onPress();
    a.equal(h.api.state().docs.length,1);
    a.equal(h.api.state().docs[0].nodes.length,0);
    a.equal(h.stored()[0].spec.nodes.length,0);
    let r=h.render();r.keys["arch-redo"].onPress();
    a.equal(h.api.state().docs[0].nodes.length,1);
    a.equal(h.stored()[0].spec.nodes[0].label,"API publica");
});

test("creating on an existing diagram appends with a stable unique id, validates geometry and keeps one undo step",()=>{
    const h=host();
    h.seed([{kind:"diagram",title:"Mapa",spec:{groups:[{id:"g",label:"Núcleo"}],nodes:[{id:"api",label:"API",kind:"service"}]}}]);
    h.render();
    let shown=h.render();
    shown.keys["arch-add"].onPress();
    h.editor.SetText("API");
    shown=h.render();
    shown.keys["arch-new-kind-client"].onPress();
    shown=h.render();
    shown.keys["arch-new-save"].onPress();
    const doc=h.api.state().docs[0];
    a.equal(doc.nodes.length,2);
    a.equal(doc.nodes[1].id,"api-2");
    a.equal(doc.nodes[1].kind,"client");
    a.equal(typeof doc.nodes[1].x,"number");
    a.equal(typeof doc.nodes[1].y,"number");
    a.equal(h.stored()[0].spec.nodes[1].id,"api-2");
    a.equal(h.stored()[0].spec.nodes[1].x,doc.nodes[1].x);
    a.equal(h.api.state().history[0].past.length,1);
    const made=h.render();
    a.ok(made.keys["arch-inspector"]);
    let u=h.render();u.keys["arch-undo"].onPress();
    a.equal(h.api.state().docs[0].nodes.length,1);
    a.equal(h.stored()[0].spec.nodes.length,1);
    let r=h.render();r.keys["arch-redo"].onPress();
    a.equal(h.api.state().docs[0].nodes.length,2);
});

test("create refuses an external write instead of overwriting it",()=>{
    const h=host();
    h.seed([{kind:"diagram",title:"Uno",spec:{nodes:[{id:"n",label:"Uno"}]}}]);
    h.render();
    h.setStore([{kind:"diagram",title:"Externo",spec:{nodes:[{id:"x",label:"Otro"}]}}]);
    const version=h.version();
    const made=h.api.createNode({label:"Nuevo",kind:"service"});
    a.equal(made,false);
    a.equal(h.version(),version);
    a.equal(h.stored().length,1);
    a.equal(h.stored()[0].title,"Externo");
    a.match(h.api.notice(),/another window/);
});

test("patch applies only the sent fields, null deletes metadata and invalid patches never mutate",()=>{
    const h=host();
    h.seed([{kind:"diagram",title:"Patch",spec:{groups:[{id:"g",label:"Grupo"}],
        nodes:[{id:"n",label:"Nodo",kind:"service",status:"planned",group:"g",tech:"Go",description:"Viejo"}]}}]);
    h.render();
    let version=h.version();
    a.equal(h.api.patchNode("n",{label:"Nuevo",kind:"queue",status:null,group:null,tech:null,description:"Otro"}),true);
    let n=h.api.state().docs[0].nodes[0];
    a.equal(n.label,"Nuevo");
    a.equal(n.kind,"queue");
    a.equal(n.status,undefined);
    a.equal(n.group,undefined);
    a.equal(n.tech,undefined);
    a.equal(n.description,"Otro");
    a.equal(h.stored()[0].spec.nodes[0].label,"Nuevo");
    a.equal(h.api.state().history[0].past.length,1);
    a.equal(h.version(),version+1);
    // Sending the same value is a no-op, not a history entry or a write.
    h.render();version=h.version();
    a.equal(h.api.patchNode("n",{label:"Nuevo"}),true);
    a.equal(h.version(),version);
    // Enums, groups, labels, sizes and unsupported keys are rejected before the Store.
    h.render();
    const raw=JSON.stringify(h.stored());
    for(const fields of [{kind:"quantum"},{status:"maybe"},{group:"nope"},{label:""},{label:"x".repeat(81)},
        {description:1},{tech:"x".repeat(81)},{url:"file:///x"},{ref:{path:"a"}},{x:1,y:2},{color:"red"}]){
        version=h.version();
        a.equal(h.api.patchNode("n",fields),false,String(JSON.stringify(fields)));
        a.equal(h.version(),version,String(JSON.stringify(fields)));
        a.equal(JSON.stringify(h.stored()),raw,String(JSON.stringify(fields)));
        a.match(h.api.notice(),/rejected/);
        h.render();
    }
    a.equal(h.api.patchNode("missing",{label:"X"}),false);
    // An optional metadata field can be added and deleted again with null.
    h.render();
    a.equal(h.api.patchNode("n",{status:"risk",tech:"Rust"}),true);
    h.render();
    a.equal(h.api.state().docs[0].nodes[0].status,"risk");
    a.equal(h.api.state().docs[0].nodes[0].tech,"Rust");
    a.equal(h.api.patchNode("n",{status:null,tech:null}),true);
    a.equal(h.api.state().docs[0].nodes[0].status,undefined);
    a.equal(h.api.state().docs[0].nodes[0].tech,undefined);
    a.equal(h.stored()[0].spec.nodes[0].status,undefined);
    a.equal(h.stored()[0].spec.nodes[0].tech,undefined);
});

test("the board lock refuses the tool and every write, survives a reload and unlocks in place",async()=>{
    const h=host();
    h.render();
    h.api.call(TINY,CALL);
    let shown=h.render();
    shown.keys["arch-lock"].onPress();
    a.equal(h.locks(),true);
    shown=h.render();
    a.ok(shown.keys["arch-add"].disabled);
    a.ok(!shown.keys["arch-rename"]);
    a.ok(shown.texts.some(t=>String(t).startsWith("Solo lectura")));
    const raw=JSON.stringify(h.stored()),version=h.version(),past=h.api.state().history[0].past.length;
    a.throws(()=>h.api.call(SMALL,CALL),/architecture_diagram: locked/);
    a.equal(h.version(),version);
    a.equal(h.api.undo(),false);
    a.equal(h.api.redo(),false);
    a.equal(h.api.patchNode("n",{label:"X"}),false);
    a.equal(h.api.createNode({label:"Otro",kind:"service"}),false);
    a.equal(h.api.state().history[0].past.length,past);
    a.equal(JSON.stringify(h.stored()),raw);
    a.match(h.api.notice(),/locked/);
    // Capture stays available while locked: it reads the diagram and writes no board data.
    const downloads=h.calls.downloads.length;
    a.equal(h.api.share({theme:"dark"}),undefined);
    a.equal(await h.api.pendingExport(),true);
    a.equal(h.calls.downloads.length,downloads+1);
    a.equal(JSON.stringify(h.stored()),raw);
    // A fresh wrapper over the same Store (as after a reload) reads the same lock.
    const reloaded=h.reopen();
    h.render();
    a.equal(reloaded.locked(),true);
    a.equal(h.locks(),true);
    // The unlock is validated against this session/server and edits work again.
    let k=h.render();k.keys["arch-lock"].onPress();
    a.equal(h.locks(),false);
    const after=h.render();
    a.ok(!after.keys["arch-add"].disabled);
    a.equal(reloaded.patchNode("n",{label:"X"}),true);
    a.equal(reloaded.state().docs[0].nodes[0].label,"X");
    // A lock claimed by another window while a drag is in progress discards the local edit.
    const race=host();
    race.render();
    race.api.call(TINY,CALL);
    let live=race.render({width:500,height:699,sessionId:"ses_a",directory:"/a"});
    const surface=live.keys["arch-board"],e=(x,y)=>({x,y,button:"left"});
    surface.onPointerDown(e(250,275));
    surface.onPointerMove(e(265,290));
    race.setLock(true);
    const before=JSON.stringify(race.stored());
    surface.onPointerUp(e(280,305));
    a.equal(JSON.stringify(race.stored()),before);
    a.equal(race.api.state().docs[0].nodes[0].x,undefined);
    a.match(race.api.notice(),/locked/);
});

test("a lock written by another window refreshes this panel without a reload",()=>{
    const h=host();
    h.render();
    h.api.call(TINY,CALL);
    let shown=h.render();
    a.equal(h.api.locked(),false);
    const before=h.fires;
    h.writeLock(true,"project:/b");
    a.equal(h.fires,before); // a lock for another board is ignored
    h.writeLock(true);
    a.ok(h.fires>before); // the Changed subscription refreshed this panel
    a.equal(h.api.locked(),true);
    shown=h.render();
    a.ok(shown.texts.some(t=>String(t).startsWith("Solo lectura")));
    a.throws(()=>h.api.call(SMALL,CALL),/architecture_diagram: locked/);
    h.writeLock(false);
    a.equal(h.api.locked(),false);
});

test("an undeclared lock store still locks in memory until the manifest lands",()=>{
    const h=host({inertLocks:true});
    h.render();
    h.api.call(TINY,CALL);
    let shown=h.render();
    shown.keys["arch-lock"].onPress();
    a.equal(h.api.locked(),true);
    shown=h.render();
    a.ok(shown.texts.some(t=>String(t).startsWith("Solo lectura")));
    a.throws(()=>h.api.call(SMALL,CALL),/architecture_diagram: locked/);
    a.equal(h.api.patchNode("n",{label:"X"}),false);
    shown=h.render();
    shown.keys["arch-lock"].onPress();
    a.equal(h.api.locked(),false);
    a.equal(h.api.patchNode("n",{label:"X"}),true);
});

test("Compartir saves the whole diagram as a themed SVG with a sanitized name and truthful toasts",async()=>{
    const h=host();
    h.render();
    h.api.call({kind:"diagram",title:"Mapa /<secreto>",spec:{nodes:[{id:"n",label:"Nodo"}]}},CALL);
    const shown=h.render();
    shown.keys["arch-share"].onPress();
    const pending=h.api.pendingExport();
    a.ok(pending);
    a.equal(await pending,true);
    a.equal(h.calls.downloads.length,1);
    const saved=h.calls.downloads[0];
    a.match(saved.name,/-oscuro\.svg$/);
    a.ok(!/[/\\<>:"|?*]/.test(saved.name),saved.name);
    a.ok(saved.content.startsWith("<svg"));
    const geo=require("../plugin/architecture-layout").geometry(h.api.state().docs[0]);
    a.ok(saved.content.includes('width="'+Math.ceil(geo.bounds.w+64)+'"'));
    a.equal(h.calls.toasts.filter(t=>t.kind==="Success").length,1);
    a.equal(h.calls.toasts.filter(t=>t.kind==="Error").length,0);
    a.ok(h.calls.toasts.every(t=>!/png|adjunt/i.test(String(t.text))));
    a.equal(h.calls.quotes.length,0); // a capture never writes the chat draft
    a.equal(h.calls.inserts.length,0);
    // The light scheme is a different, real capture.
    a.equal(h.api.share({theme:"light"}),undefined);
    a.equal(await h.api.pendingExport(),true);
    a.match(h.calls.downloads[1].name,/-claro\.svg$/);
    a.ok(h.calls.downloads[1].content.startsWith("<svg"));
    // A save error is reported as an error, never as a success.
    const bad=host({download:"error"});
    bad.render();
    bad.api.call(TINY,CALL);
    bad.render().keys["arch-share"].onPress();
    a.equal(await bad.api.pendingExport(),false);
    a.equal(bad.calls.toasts.filter(t=>t.kind==="Error").length,1);
    a.equal(bad.calls.toasts.filter(t=>t.kind==="Success").length,0);
    // SaveFileAsAsync (1.15) is preferred when the build has it.
    const pref=host({fileAs:"true"});
    pref.render();
    pref.api.call(TINY,CALL);
    pref.render().keys["arch-share"].onPress();
    a.equal(await pref.api.pendingExport(),true);
    a.equal(pref.calls.fileAs.length,1);
    a.equal(pref.calls.downloads.length,0);
    // A cancelled dialog is not a success; a refusal falls back to the download saver.
    const cancel=host({fileAs:"false"});
    cancel.render();
    cancel.api.call(TINY,CALL);
    cancel.render().keys["arch-share"].onPress();
    a.equal(await cancel.api.pendingExport(),false);
    a.equal(cancel.calls.downloads.length,0);
    a.equal(cancel.calls.toasts.filter(t=>t.kind==="Success").length,0);
    a.equal(cancel.calls.toasts.filter(t=>t.kind==="Info").length,1);
    const fallback=host({fileAs:"throw"});
    fallback.render();
    fallback.api.call(TINY,CALL);
    fallback.render().keys["arch-share"].onPress();
    a.equal(await fallback.api.pendingExport(),true);
    a.equal(fallback.calls.fileAs.length,1);
    a.equal(fallback.calls.downloads.length,1);
    // No Workspace at all is an error, not a claim.
    const none=host({workspace:"off"});
    none.render();
    none.api.call(TINY,CALL);
    none.render().keys["arch-share"].onPress();
    a.equal(await none.api.pendingExport(),false);
    a.equal(none.calls.toasts.filter(t=>t.kind==="Error").length,1);
    a.equal(none.calls.downloads.length,0);
});

test("Preguntar writes a bounded node quote to this chat's draft and never sends or replaces text",()=>{
    const h=host();
    h.render();
    h.api.call({kind:"diagram",title:"Mapa",spec:{groups:[{id:"g",label:"Núcleo"}],
        nodes:[{id:"api",label:"API",kind:"service",group:"g",tech:"Go",description:"Entrada"},
               {id:"db",label:"Base",kind:"database"}],
        edges:[{from:"api",to:"db",label:"lee"}]}},CALL);
    let shown=h.render();
    shown.keys["arch-board"].onKeyDown({key:"ArrowRight"});
    shown=h.render();
    a.ok(shown.keys["arch-ask"]);
    shown.keys["arch-ask"].onPress();
    a.equal(h.calls.quotes.length,1);
    const quote=h.calls.quotes[0];
    a.equal(quote.focus,false);
    a.match(quote.text,/API/);
    a.match(quote.text,/id: api/);
    a.match(quote.text,/tipo: service/);
    a.match(quote.text,/Grupo: Núcleo/);
    a.match(quote.text,/Relaciones:[^\n]*API[^\n]*Base[^\n]*lee/);
    a.ok(!/https?:|file:|\.\.\//.test(quote.text));
    a.ok(quote.text.length<=600);
    a.equal(h.calls.inserts.length,0);
    a.equal(h.calls.settext,undefined);
    a.equal(h.calls.downloads.length,0); // Preguntar is not a file attachment
    a.equal(h.calls.fileAs.length,0);
    // The 1.14 fallback writes a quoted block into the same draft.
    const ins=host({composer:"insert"});
    ins.render();
    ins.api.call(TINY,CALL);
    let shown2=ins.render();
    shown2.keys["arch-board"].onKeyDown({key:"ArrowRight"});
    shown2=ins.render();
    shown2.keys["arch-ask"].onPress();
    a.equal(ins.calls.quotes.length,0);
    a.equal(ins.calls.inserts.length,1);
    a.ok(ins.calls.inserts[0].startsWith("> Nodo"));
    a.equal(ins.calls.settext,undefined);
    // Another folder's chat is refused before writing.
    const other=host({composer:"other-dir"});
    other.render();
    other.api.call(TINY,CALL);
    let shown3=other.render();
    shown3.keys["arch-board"].onKeyDown({key:"ArrowRight"});
    shown3=other.render();
    shown3.keys["arch-ask"].onPress();
    a.equal(other.calls.quotes.length,0);
    a.equal(other.calls.inserts.length,0);
    a.equal(other.calls.toasts.filter(t=>t.kind==="Error").length,1);
    // Consulting stays available while the board is locked.
    const locked=host();
    locked.render();
    locked.api.call(TINY,CALL);
    let shown4=locked.render();
    shown4.keys["arch-lock"].onPress();
    shown4=locked.render();
    shown4.keys["arch-board"].onKeyDown({key:"ArrowRight"});
    shown4=locked.render();
    shown4.keys["arch-ask"].onPress();
    a.equal(locked.calls.quotes.length,1);
});

// ------------------------------------------------------------- eliminar --
test("eliminar uno quita sólo la entrada raw visible, en una escritura, y conserva el resto",()=>{
    const corrupt={kind:"other",payload:"x"};
    const h=host();
    a.equal(typeof h.api.deleteDiagram,"function");
    h.seed([corrupt,SMALL,TINY]);
    h.render();
    let shown=h.render();
    a.equal(h.api.state().index,1);              // the last valid diagram is selected
    const writes=h.writes("architectures");
    a.equal(h.api.deleteDiagram("one"),true);
    a.equal(h.writes("architectures"),writes+1); // exactly one diagram write
    a.deepEqual(h.stored(),[corrupt,SMALL]);     // the unknown entry is untouched
    a.deepEqual(h.api.state().rawIndex,[1]);
    a.equal(h.api.state().docs.length,1);
    a.equal(h.api.state().docs[0].title,"Procesamiento de pedidos");
    a.equal(h.api.state().index,0);
    a.equal(h.api.state().history.length,1);
    a.equal(h.locks(),undefined);                // never writes the board lock
    a.equal(h.marks(),true);                     // marked so it cannot reimport the old list
    a.equal(h.legacy(),undefined);               // never writes the Canvas copy
    shown=h.render();
    a.ok(shown.keys["arch-board"]);
    a.ok(shown.texts.includes("Procesamiento de pedidos"));
});

test("eliminar uno mantiene los historiales alineados y el undo del diagrama restante sigue funcionando",()=>{
    const h=host();h.render();
    h.api.call(SMALL,CALL);h.api.call(TINY,CALL);
    let shown=h.render();
    shown.keys["arch-prev"].onPress();
    shown=h.render();
    a.equal(h.api.state().index,0);
    a.equal(h.api.patchNode("checkout",{label:"Caja"}),true);
    const kept=h.api.state().docs[0],hist=h.api.state().history[0];
    a.equal(hist.past.length,1);
    shown=h.render();
    shown.keys["arch-next"].onPress();
    shown=h.render();
    a.equal(h.api.deleteDiagram("one"),true);
    const st=h.api.state();
    a.equal(st.docs.length,1);
    a.equal(st.docs[0],kept);                    // same object, same history slot
    a.equal(st.history[0],hist);
    a.equal(st.history[0].past.length,1);
    a.deepEqual(st.rawIndex,[0]);
    a.deepEqual(h.stored().map(d=>d.title),["Procesamiento de pedidos"]);
    shown=h.render();
    shown.keys["arch-undo"].onPress();
    a.equal(h.api.state().docs[0].nodes[0].label,"Checkout");
    a.equal(h.stored()[0].spec.nodes[0].label,"Checkout");
});

test("eliminar todos vacía sólo este tablero y el estado vacío existente aparece",()=>{
    const h=host();h.render();
    h.api.call(TINY,CALL);h.api.call(SMALL,CALL);
    h.render();
    const writes=h.writes("architectures");
    a.equal(h.api.deleteDiagram("all"),true);
    a.equal(h.writes("architectures"),writes+1); // exactly one diagram write
    a.equal(h.marks(),true);
    a.deepEqual(h.stored(),[]);
    const st=h.api.state();
    a.deepEqual(st.docs,[]);a.deepEqual(st.stored,[]);a.deepEqual(st.rawIndex,[]);a.deepEqual(st.history,[]);
    a.equal(st.index,0);
    const shown=h.render();
    a.ok(!shown.keys["arch-board"]);
    a.ok(shown.texts.includes("Todavía no hay diagramas"));
});

test("el candado rechaza el borrado sin escribir ni marcar",()=>{
    const h=host();h.seed([TINY]);h.render();
    a.equal(h.marks(),undefined);                // populated before any legacy mark
    h.setLock(true);
    const version=h.version(),raw=JSON.stringify(h.stored());
    a.equal(h.api.deleteDiagram("one"),false);
    a.equal(h.api.deleteDiagram("all"),false);
    a.equal(h.version(),version);
    a.equal(JSON.stringify(h.stored()),raw);
    a.equal(h.marks(),undefined);                // a refused delete writes no mark
    a.match(h.api.notice(),/locked/);
});

test("sin diagramas el borrado devuelve false sin escribir",()=>{
    const h=host();h.render();
    const version=h.version();
    a.equal(h.api.deleteDiagram("one"),false);
    a.equal(h.api.deleteDiagram("all"),false);
    a.equal(h.api.deleteDiagram("nope"),false);
    a.equal(h.version(),version);
    a.equal(h.stored(),undefined);
    a.match(h.api.notice(),/no diagram|not supported/);
});

test("un cambio externo gana y el borrado no pisa el Store",()=>{
    const h=host();h.seed([TINY]);h.render();
    const external={kind:"diagram",title:"Externo",spec:{nodes:[{id:"x"}]}};
    h.setStore([external]);
    const version=h.version();
    a.equal(h.api.deleteDiagram("one"),false);
    a.equal(h.version(),version);
    a.deepEqual(h.stored(),[external]);
    a.match(h.api.notice(),/another window/);
    a.equal(h.api.state().docs[0].title,"Externo");
    h.render();                                  // the refresh the notice asks for
    a.equal(h.api.deleteDiagram("one"),true);
    a.deepEqual(h.stored(),[]);
});

test("un índice raw inválido rechaza el borrado sin escribir",()=>{
    const h=host();h.seed([TINY]);h.render();
    h.api.state().rawIndex=[9];
    const version=h.version(),raw=JSON.stringify(h.stored());
    a.equal(h.api.deleteDiagram("one"),false);
    a.equal(h.version(),version);
    a.equal(JSON.stringify(h.stored()),raw);
    a.equal(h.marks(),undefined);                // a rejected delete writes no mark
    a.match(h.api.notice(),/no Store entry/);
});

test("borrar todos tras la importación heredada no reimporta la copia de Canvas",()=>{
    const h=host({legacy:[LEGACY_A,LEGACY_B]});
    h.render();                              // the old Canvas list is copied and marked
    a.equal(h.stored().length,2);
    h.render();
    a.equal(h.api.deleteDiagram("all"),true);
    a.deepEqual(h.stored(),[]);
    h.render();                              // the mark prevents resurrecting it
    a.deepEqual(h.stored(),[]);
    a.deepEqual(h.api.state().docs,[]);
    a.deepEqual(h.legacy(),[LEGACY_A,LEGACY_B]); // the Canvas copy itself is untouched
});

test("borrar todos con el contrato inactivo y local poblado no reimporta al activarse",()=>{
    const h=host({legacy:[LEGACY_A],contract:"inactive"});
    h.seed([TINY,SMALL]);
    h.render();                              // local non-empty: no read, no mark
    a.equal(h.marks(),undefined);
    a.equal(h.api.deleteDiagram("all"),true);
    a.equal(h.marks(),true);                 // skip marked, durable and in window memory
    a.deepEqual(h.stored(),[]);
    h.setContractState("active");
    h.render();                              // would import if the mark were missing
    a.deepEqual(h.stored(),[]);
    a.deepEqual(h.api.state().docs,[]);
    a.deepEqual(h.legacy(),[LEGACY_A]);      // the Canvas list itself is untouched
});

test("borrar uno de varios ya marca el tablero: si luego queda vacío no reimporta",()=>{
    const h=host({legacy:[LEGACY_A],contract:"inactive"});
    h.seed([TINY,SMALL]);
    h.render();
    a.equal(h.marks(),undefined);
    a.equal(h.api.deleteDiagram("one"),true);
    a.equal(h.marks(),true);                 // one successful delete marks this board too
    a.equal(h.stored().length,1);
    h.setStore([]);                          // the board ends up empty later
    h.setContractState("active");
    h.render();                              // the mark from delete-one prevents the import
    a.deepEqual(h.stored(),[]);
    a.deepEqual(h.api.state().docs,[]);
});

test("si el Store de marcas falla, el skip igual protege esta ventana en memoria",()=>{
    const h=host({legacy:[LEGACY_A],contract:"inactive",marksFailSet:true});
    h.seed([TINY,SMALL]);
    h.render();
    a.equal(h.api.deleteDiagram("all"),true);
    a.equal(h.marks(),undefined);            // Set failed: no durable mark is promised
    h.setContractState("active");
    h.render();                              // window memory still blocks the reimport
    a.deepEqual(h.stored(),[]);
    a.deepEqual(h.api.state().docs,[]);
    a.deepEqual(h.legacy(),[LEGACY_A]);
});

// ---------------------------------------------------------- eliminar nodo --
const NODE_DOC={kind:"diagram",title:"Mapa",spec:{
    groups:[{id:"g",label:"Núcleo",description:"Core"}],
    nodes:[{id:"a",label:"A",kind:"service",group:"g",tech:"Go",status:"risk",description:"x"},
           {id:"b",label:"B",kind:"database"},
           {id:"c",label:"C",kind:"queue"}],
    edges:[{id:"e1",from:"a",to:"b",label:"lee"},
           {id:"e2",from:"b",to:"c"},
           {id:"e3",from:"c",to:"a"}]}};

test("eliminar un nodo quita sus aristas en una escritura y el undo restaura todo",()=>{
    const h=host();h.seed([NODE_DOC]);h.render();
    const writes=h.writes("architectures");
    a.equal(typeof h.api.deleteNode,"function");
    a.equal(h.api.deleteNode("a"),true);
    a.equal(h.writes("architectures"),writes+1); // exactly one diagram write
    let st=h.api.state();
    a.deepEqual(st.docs[0].nodes.map(n=>n.id),["b","c"]);
    a.deepEqual(st.docs[0].edges.map(e=>e.id),["e2"]); // e1 and e3 touched a
    a.deepEqual(st.docs[0].groups,[{id:"g",label:"Núcleo",description:"Core"}]);
    a.equal(st.history[0].past.length,1);
    a.deepEqual(h.stored()[0].spec.nodes.map(n=>n.id),["b","c"]);
    a.deepEqual(h.stored()[0].spec.edges.map(e=>e.id),["e2"]);
    // One undo step restores the node and both incident edges.
    let shown=h.render();
    shown.keys["arch-undo"].onPress();
    st=h.api.state();
    a.deepEqual(st.docs[0].nodes.map(n=>n.id),["a","b","c"]);
    a.deepEqual(st.docs[0].edges.map(e=>e.id),["e1","e2","e3"]);
    a.deepEqual(h.stored()[0].spec.nodes.map(n=>n.id),["a","b","c"]);
    a.deepEqual(h.stored()[0].spec.edges.map(e=>e.id),["e1","e2","e3"]);
    // Redo removes it again through the same single history step.
    shown=h.render();shown.keys["arch-redo"].onPress();
    a.deepEqual(h.api.state().docs[0].nodes.map(n=>n.id),["b","c"]);
    a.deepEqual(h.stored()[0].spec.edges.map(e=>e.id),["e2"]);
});

test("eliminar un nodo inexistente o inválido devuelve true sin escribir",()=>{
    const h=host();h.seed([NODE_DOC]);h.render();
    const writes=h.writes("architectures"),raw=JSON.stringify(h.stored());
    for(const id of ["nope",null,"",{}]){
        a.equal(h.api.deleteNode(id),true,String(id));
        a.equal(h.writes("architectures"),writes,String(id));
        a.equal(JSON.stringify(h.stored()),raw,String(id));
        a.equal(h.api.state().history[0].past.length,0,String(id));
    }
});

test("eliminar el único nodo deja el diagrama vacío y se puede deshacer",()=>{
    const single={kind:"diagram",title:"Solo",spec:{nodes:[{id:"n",label:"N",kind:"service"}],edges:[]}};
    const h=host();h.seed([single]);h.render();
    a.equal(h.api.deleteNode("n"),true);
    const st=h.api.state();
    a.equal(st.docs.length,1);           // the diagram stays, now empty
    a.deepEqual(st.docs[0].nodes,[]);
    a.deepEqual(st.docs[0].edges,[]);
    a.deepEqual(h.stored()[0].spec.nodes,[]);
    a.equal(st.history[0].past.length,1);
    const shown=h.render();
    a.ok(shown.keys["arch-board"]);
    shown.keys["arch-undo"].onPress();
    a.deepEqual(h.api.state().docs[0].nodes.map(n=>n.id),["n"]);
});

test("el candado y un tablero sin diagramas rechazan eliminar un nodo sin escribir",()=>{
    const h=host();h.seed([NODE_DOC]);h.render();
    h.setLock(true);
    const version=h.version(),writes=h.writes("architectures"),raw=JSON.stringify(h.stored());
    a.equal(h.api.deleteNode("a"),false);
    a.equal(h.version(),version);
    a.equal(h.writes("architectures"),writes);
    a.equal(JSON.stringify(h.stored()),raw);
    a.match(h.api.notice(),/locked/);

    const empty=host();empty.render();
    const before=empty.version();
    a.equal(empty.api.deleteNode("a"),false);
    a.equal(empty.version(),before);
    a.equal(empty.stored(),undefined);
    a.match(empty.api.notice(),/no diagram/);
});

test("eliminar un nodo con un cambio externo no pisa el Store",()=>{
    const h=host();h.seed([NODE_DOC]);h.render();
    const external={kind:"diagram",title:"Externo",spec:{nodes:[{id:"x",label:"Otro"}]}};
    h.setStore([external]);
    const version=h.version(),writes=h.writes("architectures");
    a.equal(h.api.deleteNode("a"),false);
    a.equal(h.version(),version);
    a.equal(h.writes("architectures"),writes);
    a.deepEqual(h.stored(),[external]);
    a.match(h.api.notice(),/another window/);
    a.equal(h.api.state().docs[0].title,"Externo");
});

