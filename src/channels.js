"use strict";
// 通道表达式只支持数值、已定义的列、四则运算、幂和白名单函数。
function parseFormula(source,columns){
  if(!source.trim()||source.length>200)throw Error("请输入 1–200 字符的表达式");
  const functions={abs:Math.abs,sqrt:Math.sqrt,log:Math.log,log10:Math.log10,exp:Math.exp,
    sin:Math.sin,cos:Math.cos,atan2:Math.atan2,gt:(a,b)=>Number(a>b),min:Math.min,max:Math.max};
  const tokens=source.match(/(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?|[a-z_]\w*|\S/gi)||[];
  let pos=0;
  const take=s=>tokens[pos]===s?(pos++,true):false;
  const expect=s=>{if(!take(s))throw Error("缺少 "+s);};
  function primary(){
    if(take("(")){const f=sum();expect(")");return f;}
    const token=tokens[pos++];
    if(!token)throw Error("表达式不完整");
    if(/^[\d.]/.test(token)&&Number.isFinite(Number(token))){
      const v=Number(token);return ()=>v;
    }
    if(Object.hasOwn(columns,token))return columns[token];
    if(token==="diff"||token==="movavg"){
      expect("(");
      const key=tokens[pos++];
      if(!Object.hasOwn(columns,key))throw Error("跨行算子需要列名");
      const col=columns[key];
      if(token==="diff"){expect(")");return i=>i?col(i)-col(i-1):0;}
      expect(",");
      const width=Number(tokens[pos++]);expect(")");
      if(!Number.isInteger(width)||width<1||width>1000)throw Error("窗口须为 1–1000 的整数");
      let previous=-1,total=0;
      return i=>{
        if(i===previous+1){total+=col(i);if(i>=width)total-=col(i-width);}
        else{total=0;for(let j=Math.max(0,i-width+1);j<=i;j++)total+=col(j);}
        previous=i;return total/Math.min(width,i+1);
      };
    }
    if(token==="if"){
      expect("(");const cond=sum();expect(",");const yes=sum();expect(",");const no=sum();expect(")");
      return i=>cond(i)?yes(i):no(i);
    }
    if(!Object.hasOwn(functions,token))throw Error("无法识别 "+token);
    const fn=functions[token];expect("(");
    const first=sum();
    if(["min","max","atan2","gt"].includes(token)){
      expect(",");const second=sum();expect(")");
      return i=>fn(first(i),second(i));
    }
    expect(")");return i=>fn(first(i));
  }
  function unary(){
    if(take("-")){const a=unary();return i=>-a(i);}
    if(take("+"))return unary();
    const a=primary();
    if(take("^")){const b=unary();return i=>a(i)**b(i);}
    return a;
  }
  function product(){
    let f=unary();
    while(tokens[pos]==="*"||tokens[pos]==="/"){
      const op=tokens[pos++],a=f,b=unary();
      f=op==="*"?i=>a(i)*b(i):i=>{
        const v=b(i);if(v===0)throw Error("除数为零");return a(i)/v;
      };
    }
    return f;
  }
  function sum(){
    let f=product();
    while(tokens[pos]==="+"||tokens[pos]==="-"){
      const op=tokens[pos++],a=f,b=product();
      f=op==="+"?i=>a(i)+b(i):i=>a(i)-b(i);
    }
    return f;
  }
  const compute=sum();
  if(pos!==tokens.length)throw Error("多余的符号 "+tokens[pos]);
  return i=>{
    try{
      const v=compute(i);
      if(!Number.isFinite(v)||Math.abs(v)>=1e12)throw Error("结果无效或绝对值超出范围");
      return v;
    }catch(e){throw Error("第 "+(i+1)+" 行　"+e.message);}
  };
}
function channelInputs(line){
  const map=line.mapData;
  if(!map||map.features)throw Error("请先导入平面测网或平面重磁测点");
  const data={E:i=>map.rows[i][0],N:i=>map.rows[i][1],V:i=>map.rows[i][2]};
  if(map.survey){
    data.H=i=>line.survey3d[i].z;
    if(Number.isFinite(line.survey3d?.[0]?.grav)){
      data.G=i=>line.survey3d[i].grav;
      data.T=i=>line.survey3d[i].mag;
    }
  }
  for(const [k,c] of (map.channels||[]).entries())data["C"+(k+1)]=i=>c.values[i];
  return data;
}
function checkChannels(map){
  if(!map?.channels)return;
  if(!Array.isArray(map.channels)||map.channels.length>64||!map.channels.every(c=>
    typeof c.name==="string"&&c.name.length<=32&&typeof c.formula==="string"&&c.formula.length<=200&&
    ["grav","mag","other"].includes(c.key)&&Array.isArray(c.values)&&c.values.length===map.rows.length&&
    c.values.every(Number.isFinite)))throw Error("计算通道的列数、名称或数值无效");
}
function reviseChannels(line,index,replacement){
  const map=line.mapData,original=map.channels||[],next=original.slice(0,index);
  if(replacement)next.push(replacement);
  for(const c of original.slice(index+1)){
    if(replacement){next.push(c);continue;}
    const formula=c.formula.replace(/\bC(\d+)\b/g,(token,num)=>{
      if(+num===index+1)throw Error(c.name+" 仍引用 "+token+"，请先修改引用");
      return +num>index+1?"C"+(+num-1):token;
    });
    next.push({...c,formula});
  }
  const inputs=channelInputs({...line,mapData:{...map,channels:next.slice(0,index)}});
  for(let i=index;i<next.length;i++){
    const calculate=parseFormula(next[i].formula,inputs);
    const values=map.rows.map((_,j)=>calculate(j));
    next[i]={...next[i],values};
    inputs["C"+(i+1)]=j=>values[j];
  }
  return next;
}
function removeChannel(){
  const source=p,map=p.mapData,c=currentChannel();
  check(c,"请先在平面测网中选择计算通道");
  dialog("删除计算通道","删除 "+textEscape(c.name)+" 并更新后续编号？已有网格保留为快照。","删除",()=>{
    check(source===p,"工区已变化");
    const channels=reviseChannels(p,map.channels.indexOf(c),null);
    change(q=>{q.mapData={...map,channels};},"删除计算通道");
    planeDisplay="raw";switchView("map");syncChannels();$("surveyLayer").value=map.survey?"obs-grav":"raw";redrawAux();
  });
}
function channelDialog(edit=false){
  const source=p,map=p.mapData;
  check(map&&!map.features,"请先导入平面测网或平面重磁测点");
  const channels=map.channels||[],old=edit?currentChannel():null;
  check(!edit||old,"请先在平面测网中选择计算通道");
  const index=edit?channels.indexOf(old):channels.length,id="C"+(index+1);
  const inputs=channelInputs({...p,mapData:{...map,channels:channels.slice(0,index)}});
  check(index<64,"每个平面测网最多 64 条计算通道");
  const hints={E:"东坐标",N:"北坐标",V:map.survey?(inputs.G?"原始重力":"高程"):"第三列",H:"高程 m",G:"重力 mGal",T:"磁异常 nT"};
  const fields=Object.keys(inputs).map(key=>'<button data-var="'+key+'" title="'+textEscape(hints[key]||channels[+key.slice(1)-1]?.formula||"")+'">'+key+"　"+textEscape(hints[key]||channels[+key.slice(1)-1].name)+'</button>').join("");
  const sample=inputs.G?"G + 0.3086 * H":"V";
  const html='<div class="formgrid"><label>通道名称<input id="channelTitle" maxlength="32" value="'+id+'"></label>'+
    '<label>结果类型<select id="channelKey"><option value="other">其他标量</option><option value="grav">重力 / mGal</option><option value="mag">磁异常 / nT</option></select></label></div>'+
    '<p>点击列名插入变量。三角函数使用弧度。</p><label><input type="checkbox" id="unitOverride">公式含带单位换算系数，已人工复核</label><div class="channelVars">'+fields+'</div>'+
    '<label>表达式<input id="channelExpr" maxlength="200" spellcheck="false" value="'+sample+'"></label>'+
    '<p>+　−　*　/　^　( )　abs　sqrt　log　log10　exp　sin　cos　min　max　atan2　diff(V)　movavg(V,5)　if(gt(V,0),V,0)　按原始行序</p>'+
    '<div id="channelPreview"></div>';
  dialog("通道公式　"+id+"　"+map.rows.length+" 点",html,edit?"保存并重算":"创建通道",()=>{
    check(p===source,"工区已变化，请重新选择数据");
    const name=$("channelTitle").value.trim(),key=$("channelKey").value,formula=$("channelExpr").value.trim();
    check(name&&!channels.some(c=>c!==old&&c.name===name),"请输入未使用的通道名称");
    parseFormula(formula,inputs);
    const dimensions={E:"m",N:"m",H:"m",G:"mGal",T:"nT",V:map.survey?(inputs.G?"mGal":"m"):""};
    channels.slice(0,index).forEach((c,i)=>dimensions["C"+(i+1)]=units[c.key]||c.dimension||"");
    const override=$("unitOverride").checked;
    const dimension=override?units[key]||"":formulaUnit(formula,dimensions,units[key]);
    const updated=reviseChannels(p,index,{name,key,formula,dimension,override});
    change(q=>{q.mapData={...map,channels:updated};},(edit?"更新":"新增")+"计算通道 "+id);
    if(mappedResult?.source===source)mappedResult.source=p;
    planeDisplay="raw";switchView("map");syncChannels();$("surveyLayer").value=id;redrawAux();
  },true);
  const expr=$("channelExpr"),preview=$("channelPreview");
  if(old){$("unitOverride").checked=!!old.override;$("channelTitle").value=old.name;$("channelKey").value=old.key;expr.value=old.formula;}
  function refreshPreview(){
    try{
      const calc=parseFormula(expr.value,inputs);
      preview.innerHTML="<table><tr><th>行</th><th>E / m</th><th>N / m</th><th>"+id+"　预览</th></tr>"+
        map.rows.slice(0,6).map(([e,n],i)=>"<tr><td>"+(i+1)+"</td><td>"+fmt(e)+"</td><td>"+fmt(n)+"</td><td>"+Number(calc(i).toPrecision(9))+"</td></tr>").join("")+"</table>";
    }catch(e){preview.textContent=e.message;}
  }
  for(const b of document.querySelectorAll("[data-var]"))b.onclick=()=>{
    expr.setRangeText(b.dataset.var,expr.selectionStart,expr.selectionEnd,"end");expr.focus();refreshPreview();
  };
  expr.oninput=refreshPreview;expr.select();refreshPreview();
}
let channelMap=null;
function syncChannels(){
  const pick=$("surveyLayer"),map=p.mapData;
  if(!pick)return;
  if(channelMap!==map){
    channelMap=map;
    const last=pick.value;
    while(pick.options.length>6)pick.remove(6);
    for(const option of pick.options)option.hidden=!map?.survey;
    if(!map?.survey)pick.add(new Option("原始值 V","raw"));
    for(const [i,c] of (map?.channels||[]).entries())pick.add(new Option("C"+(i+1)+"　"+c.name,"C"+(i+1)));
    pick.value=map?.survey?(last==="raw"?"obs-grav":last):"raw";
    if(pick.selectedIndex<0)pick.value=map?.survey?"obs-grav":"raw";
  }
  pick.hidden=!(map?.survey||map?.channels?.length);
}
function currentChannel(){
  const id=$("surveyLayer")?.value;
  return /^C\d+$/.test(id)?p.mapData?.channels?.[+id.slice(1)-1]:null;
}
function exportChannels(){
  const inputs=channelInputs(p),names=Object.keys(inputs);
  const rows=p.mapData.rows;
  const header=names.map(k=>/^C\d+$/.test(k)?'"'+k+" "+p.mapData.channels[+k.slice(1)-1].name.replaceAll('"','""')+'"':k);
  const data=[header.join(",")];
  let size=0;
  for(let i=0;i<rows.length;i++){
    const row=names.map(k=>inputs[k](i)).join(",");
    size+=row.length+2;
    check(size<52000000,"通道表过大，请使用分片工区保存");
    data.push(row);
  }
  return exportText("平面通道表","\uFEFF"+data.join("\r\n"));
}
if(typeof module!=="undefined")module.exports={parseFormula,channelInputs,checkChannels,reviseChannels};

function lineFormula(index=-1){
  const old=index<0?null:p.pipeline[index];
  const available=layerKeys();
  check(available.length,"请先导入重力或磁力参考数据");
  fieldsDialog("测线通道公式",[
    ["处理对象",old?.key||available[0],available.map(k=>[k,seriesNames[k]])],
    ["表达式",old?.formula||"movavg(V,5)","text"],
    ["结果单位",old?.sameUnit?"same":"other",[["other","自定义　排除拟合"],["same","确认与输入同单位"]]],
    ["执行次序",old?index+1:p.pipeline.length+1]
  ],([key,formula,unit,pos])=>{
    check(Number.isInteger(pos)&&pos>=1&&pos<=p.pipeline.length+(old?0:1),"执行次序超出范围");
    const step={curveId:old?.curveId,op:"formula",key,formula,value:0,sameUnit:unit==="same",enabled:old?.enabled??true};
    const pipeline=p.pipeline.slice();
    if(old)pipeline.splice(index,1);
    pipeline.splice(pos-1,0,step);
    processData({...p,pipeline:pipeline.map(s=>s===step?{...s,enabled:true}:s)});
    change(q=>{q.pipeline=pipeline;},"更新测线公式");
    showProcessingResults();
  });
  const help=document.createElement("p");
  help.textContent="V 为上一步读数，X 为里程，H 为地表高程。diff(V) 首行取零，movavg(V,5) 含本行与前四行。条件示例 if(gt(V,0),V,0)。";
  $("dialogBody").append(help);
}

// Dimension tags accompany parsed expressions. A pure number can carry an
// implicit calibration factor only after the operator explicitly confirms it.
function formulaUnit(source,dimensions,expected){
  const tokens=source.match(/(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?|[a-z_]\w*|\S/gi)||[];
  let pos=0;
  const same=(a,b)=>{
    if(a&&b&&a!==b)throw Error("量纲不一致　"+a+" 与 "+b+" 不能直接相加或比较");
    return a||b;
  };
  function atom(){
    const t=tokens[pos++];
    if(t==="+"||t==="-")return atom();
    if(t==="("){const a=expr(0);pos++;return a;}
    if(Object.hasOwn(dimensions,t))return dimensions[t];
    if(tokens[pos]!=="(")return "";
    pos++;
    const args=[expr(0)];
    while(tokens[pos]===","){pos++;args.push(expr(0));}
    pos++;
    if(t==="if")return same(args[1],args[2]);
    if(t==="min"||t==="max")return same(args[0],args[1]);
    if(t==="gt"||t==="atan2"){same(args[0],args[1]);return "1";}
    if(["movavg","diff","abs"].includes(t))return args[0];
    if(t==="sqrt")return args[0]?"√("+args[0]+")":"";
    if(args[0]&&args[0]!=="1")throw Error(t+" 的输入需为无量纲");
    return "1";
  }
  function expr(min){
    let a=atom();
    const order={"+":1,"-":1,"*":2,"/":2,"^":3};
    while(Object.hasOwn(order,tokens[pos])&&order[tokens[pos]]>min){
      const op=tokens[pos++],b=expr(order[op]);
      if(op==="+"||op==="-")a=same(a,b);
      if(op==="*")a=!b||b==="1"?a:!a||a==="1"?b:a+"·"+b;
      if(op==="/")a=!b||b==="1"?a:a===b?"1":(a||"1")+"/"+b;
      if(op==="^"&&a)a=a+"^数值";
    }
    return a;
  }
  const result=expr(0);
  if(expected&&result&&result!==expected)throw Error("推断量纲 "+result+" 与输出 "+expected+" 不同");
  return result;
}
if(typeof module!=="undefined")module.exports.formulaUnit=formulaUnit;
