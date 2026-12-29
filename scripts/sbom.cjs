// Audit runtime dependencies against the shipped notices without network access.
"use strict";
const fs=require("node:fs"),path=require("node:path"),crypto=require("node:crypto");
const root=path.resolve(__dirname,"..");
const read=name=>fs.readFileSync(path.join(root,name),"utf8");
const lock=JSON.parse(read("package-lock.json"));
const notices=read("notices/THIRD-PARTY.txt").split(/\r?\n/);
const components=[];
for(const [key,item] of Object.entries(lock.packages)){
  if(!key)continue;
  const name=key.split("node_modules/").at(-1);
  const build=name==="esbuild"||name.startsWith("@esbuild/");
  if(!item.license||!item.version)throw Error("Missing dependency metadata: "+key);
  if(!build&&!notices.includes(name+" "+item.version+" · "+item.license))
    throw Error("Missing or mismatched notice: "+name+" "+item.version);
  components.push({type:"library",name,version:item.version,scope:build?"excluded":"required",
    licenses:[{license:{name:item.license}}],properties:[{name:"npm:lockPath",value:key}]});
}
const script=read("build.ps1");
const webview=script.match(/microsoft[.]web[.]webview2[.]([0-9.]+)[.]nupkg/i);
const license=read("notices/WebView2-LICENSE.txt");
if(!webview||!license.includes("Microsoft")||!license.trim())throw Error("Missing WebView2 metadata");
components.push({type:"library",name:"Microsoft.Web.WebView2",version:webview[1],
  licenses:[{license:{name:"Microsoft WebView2 SDK licence"}}],
  properties:[{name:"license:sha256",value:crypto.createHash("sha256").update(license).digest("hex")}]});
if(/--extern\b/.test(script)||fs.existsSync(path.join(root,"Cargo.toml")))
  throw Error("Rust dependency inventory needs review");
if(/\.(woff2?|ttf|otf|gmpz|gmproj|sgy|segy|dat)['"]+/i.test(read("scripts/package.ps1")))
  throw Error("Review bundled fonts or survey data before packaging");
const bom={bomFormat:"CycloneDX",specVersion:"1.5",version:1,metadata:{
  component:{type:"application",name:"GravWeave",version:lock.version},
  properties:[{name:"scope",value:"npm lock inventory and WebView2 SDK. Excludes build-only esbuild binaries, OS fonts, Rust standard library and optional user Python packages."}]},components};
const output=JSON.stringify(bom,null,2)+"\n";
if(process.argv.includes("--write"))fs.writeFileSync(path.join(root,"notices/SBOM.json"),output);
else if(read("notices/SBOM.json").replace(/\r\n/g,"\n")!==output)throw Error("Stale SBOM. Run node scripts/sbom.cjs --write");
console.log("Verified inventory:",components.length,"components including build-only entries");
