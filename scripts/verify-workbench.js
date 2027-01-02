"use strict";
// Static coverage of the scripts actually loaded by the desktop documents.
const assert=require("node:assert/strict"),fs=require("node:fs"),vm=require("node:vm"),path=require("node:path");
const root=path.join(__dirname,"..");
const read=name=>fs.readFileSync(path.join(root,name),"utf8");
const registry=require("../src/commands");
const scripts=read("build.ps1"),desktop=read("src/Desktop.cs"),ui=read("src/command-ui.js");
for(const page of ["index","dl","settings","dl-panel","section"]){
  const html=read("src/"+page+".html");
  const sources=Array.from(html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g),m=>m[1]);
  assert(page==="dl-panel"||sources.includes("i18n.js"),page+" missing shared preferences");
  assert.equal(new Set(sources).size,sources.length,page+" has duplicate scripts");
  for(const file of sources)assert(scripts.includes("'"+file+"'"),file+" not in build");
  new vm.Script(sources.map(s=>read("src/"+s)).join("\n;\n"),{filename:page+".html"});
}
for(const file of ["commands.js","command-ui.js","command-ui.css","ui-theme.css","section.css","section.html","section.js","fft.bundle.js","seismic-core.js","segy-export.js","joint-core.js","joint.js","joint-solver.js","reference.js","cube.js","cube-view.js","inversion-dat.js","delivery.js"])assert(desktop.includes('"'+file+'"'));
assert.equal(registry.entries.length,166);
assert.deepEqual(registry.tree.map(t=>t.id),["file","edit","view","data","processing","model","inversion","layout","tools","help"]);
for(const cmd of registry.entries){
  for(const old of cmd.oldPaths)assert(registry.matches(cmd,old.replaceAll(" / "," → "))>0,old);
}
const paths=new Set(),shortcuts=new Set();
for (const tab of registry.tree){
  assert(tab.groups.length<=6);
  for(const group of tab.groups){
    assert(group.items.length>0&&group.items.length<=8);
    for(const cmd of group.items){
      assert.equal(registry.find(cmd.id),cmd);
      assert.equal(registry.find(cmd.legacy||cmd.zh),cmd);
      for(const en of [false,true]){
        const label=registry.path(cmd,en);
        assert(!paths.has(label),label);paths.add(label);
        if(en)assert(!/[\u3400-\u9fff]/u.test(label),cmd.id);
      }
      assert.equal(ui.includes('"'+cmd.id+'": '),!cmd.planned,cmd.id);
      if(cmd.key){assert(!shortcuts.has(cmd.key),cmd.key);shortcuts.add(cmd.key)}
    }
  }
}
assert.equal(paths.size,332);
assert.ok(!registry.find("processing.profile.continuation"));
console.log("PASS: 5 document script scopes, 166 unique bilingual command paths and handlers");
