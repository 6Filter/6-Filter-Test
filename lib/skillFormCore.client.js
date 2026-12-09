/* The 6 Filters input form. Used by the stand-alone form app and by the Menu/Logs app, so "Submit an idea" opens it at once. */
function SFForm(root,opts){
opts=opts||{};
const VERIFIED={name:(opts.verified&&opts.verified.name)||"",team:(opts.verified&&opts.verified.team)||""};
const RESUB={ideaId:"",version:0,values:null,orig:{}};
const LOCKED=["Proposition name","Category","Division","Declared attribute","Benchmark"];
const OTHER="__other";
const TEAMS=["Ambient & Beverages","CC","CIA","Digital Marketing","FD and Dairy","IB","Manufacturing","Manufacturing and Commodities","MED","Media","Packaging Development","PC","Pets Division","R&D","Sales & Distribution FMCG","Sales & Distribution PPD","SN","Strategic Purchase"];
const DIV=["Professional Care","Personal Care","Foods","Snacks","Bakery","Ambient Dairy","Beverages","Dairy Craft - Non-UHT","Dairy Craft - UHT Milk","Cold Chain","International"];
const S=[
{t:"Start with the idea",d:"",f:[
["Your name","text","Your full name, as in the company directory",1],["Select your team","select",TEAMS,1],
["Proposition name","text","Herbal cooling hair oil",1],["Category","text","e.g. Hair oils",1],
["Division","combo",DIV,1],["Launch geography","combo",["Pan-India","South","Region (state it in the idea description)"],1],
["Planned launch month","text","e.g. March 2027",0],["Pure commodity?","select",["No","Yes"],1],
["Idea description","area","Describe the product idea",1,"full"]]},
{t:"F1 - Success possibility & growth",d:"attribute / benchmark / gap (floor 2)",f:[
["Declared attribute","text","Main benefit in consumer words, e.g. how soft hair",1,"","multi"],
["Benchmark","text","Single strongest competitor: brand, variant, pack",1],
["Declared gap (points, floor 2)","text","e.g. 2",1],
["Gap derivation","area","What we intend to beat - the differentiating factor",1,"full"],
["Parity exceptions","area","Attributes we may lose on - or none",1,"full"],
["Growth route","combo",["Low-penetration category","Mature or cluttered category"],1],
["Growth argument","area","One paragraph - every number traceable to a source",1,"full"]]},
{t:"F2 - Net margin",d:"Division minimum is applied automatically",f:[
["COGS (Rs/unit at scale)","text","e.g. 5.00",1],["Other allocated costs (Rs/unit)","text","",0],
["Net margin % at scale","text","e.g. 30",1],["GST rate %","text","e.g. 18",1],
["Pack size","text","e.g. 100 ml or 100 g",1],["MRP after tax (Rs)","text","Leave blank to derive from COGS, margin, GST",0],
["Trade / channel deductions % of ex-GST value","text","Blank = 30% assumed",0]]},
{t:"F3 - Price resilient",d:"",f:[
["Current / planned price point (Rs)","text","e.g. 20",1],
["How the 10% volume-loss rule is met","area","If shelf price stays the same for 5 years and inflation is included, explain why volume loss stays inside 10%",1,"full"]]},
{t:"F4 - Survives tech & habit shift",d:"Optional - your view on each point",f:[
["Functional core stability","area","",0],["Consumption context stability","area","",0],
["Manufacturing disruption risk","area","",0],["User habit shift potential","area","",0],
["Adjacent substitution threat","area","",0],["Purchase frequency shift","area","",0],["Regulatory disruption risk","area","",0]]},
{t:"F5 - Revenue target (3rd full year)",d:"Fill Method A, Method B, or both",f:[
["Channel route","combo",["All channels","E-com / MT / Cosmetic"],1],
["Net realisation per unit (Rs, company revenue - not MRP)","text","e.g. 10",1],
["Method A - addressable households","text","",0],["Method A - trial %","text","",0],
["Method A - repeat %","text","",0],["Method A - annual purchases per repeating household","text","",0],
["Method B - outlet universe","text","",0],["Method B - % category-relevant outlets","text","",0],
["Method B - listing %","text","",0],["Method B - productive outlets","text","",0],
["Method B - units per outlet per month","text","",0],
["Year 1 / 2 / 3 revenue bridge","area","e.g. Y1 Rs 5 Cr, Y2 Rs 14 Cr, Y3 Rs 26 Cr - and why",0,"full"]]}];
const esc=s=>String(s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/"/g,"&quot;");
root.classList.add("sfm");
root.innerHTML='<h1>6 Filters Test: input form</h1><p class="sub">Fill in what you have. A blank box cannot earn marks; values you enter are accepted as declared at this stage (Filter 6 tests them). Then click <b>Send</b>: your answers go straight into the conversation.</p>'
 +'<div id="sfrs" class="sec" style="display:none"></div><div id="sfform"></div>'
 +'<div id="sffb" class="sec fb"><h3>Could not post automatically</h3><p class="d">Click Copy, then paste it into the chat box and press Enter.</p><textarea id="sffbt" readonly></textarea><div class="fbar"><span id="sfcpm"></span><button class="go" id="sfcp" type="button">Copy</button></div></div>'
 +'<div class="fbar"><span id="sfprog"></span><span class="ferr" id="sferr"></span><button id="sfsend" class="go" type="button">Send</button></div>';
const q=s=>root.querySelector(s);
/* Dropdowns are drawn by the page itself (a list that opens in place), because the browser's own dropdown does not open inside the chat. */
function ddHtml(id,list,withOther){return '<div class="dd" id="'+id+'" data-v=""><button type="button" class="ddb"><span class="ddt">- select -</span><span>&#9662;</span></button><div class="ddl" style="display:none">'
 +list.map(o=>'<button type="button" class="ddo" data-v="'+esc(o)+'">'+esc(o)+'</button>').join("")
 +(withOther?'<button type="button" class="ddo" data-v="'+OTHER+'">Other (type your own)</button>':"")+'</div></div>'
 +(withOther?'<input id="'+id+'o" placeholder="Type your own" style="display:none;margin-top:6px">':"")}
function setDd(id,v){const el=q("#"+id);el.dataset.v=v;el.querySelector(".ddt").textContent=v===OTHER?"Other (type your own)":(v||"- select -")}
let n=0;const ids=[];const kind={};
const form=q("#sfform");
S.forEach(s=>{const c=document.createElement("div");c.className="sec";c.innerHTML="<h3>"+s.t+"</h3>"+(s.d?'<p class="d">'+s.d+"</p>":"");
const g=document.createElement("div");g.className="grid";
s.f.forEach(([lab,type,ph,req,cls,multi])=>{const id="sff"+(n++);ids.push([id,lab,req]);kind[id]=type;
const w=document.createElement("div");w.className="f "+(cls||"");
let el;
if(type=="select"||type=="combo")el=ddHtml(id,ph,type=="combo");
else if(type=="area")el='<textarea id="'+id+'" placeholder="'+esc(ph)+'"></textarea>';
else el='<input id="'+id+'" placeholder="'+esc(ph)+'">';
w.innerHTML="<label>"+lab+(req?' <span class="req">*</span>':' <span class="o">optional</span>')+"</label>"+el;
if(multi)w.innerHTML+='<div id="sfextra"></div><button class="add" type="button" id="sfaddb">+ Add another attribute</button>';
g.appendChild(w)});c.appendChild(g);form.appendChild(c)});
const isDd=id=>kind[id]=="select"||kind[id]=="combo";
const val=id=>{const el=q("#"+id);if(isDd(id)){const v=el.dataset.v||"";return v===OTHER?(q("#"+id+"o").value||"").trim():v.trim()}return(el.value||"").trim()};
function setVal(id,v){const el=q("#"+id);
 if(isDd(id)){const hit=[...el.querySelectorAll(".ddo")].find(x=>x.dataset.v===v&&v!==OTHER);
  if(hit&&v!=="")setDd(id,v);else if(v&&kind[id]=="combo"){setDd(id,OTHER);const t=q("#"+id+"o");t.value=v;t.style.display=""}else setDd(id,"")}
 else el.value=v}
function lock(id,on){const el=q("#"+id);if(isDd(id)){el.classList.toggle("dis",on);const t=q("#"+id+"o");if(t)t.readOnly=on}else el.readOnly=on;el.classList.toggle("lk",on);el.title=on?"Defines the idea; cannot change on a resubmission":""}
function prog(){const left=ids.filter(([id,l,r])=>r&&!val(id)).length;q("#sfprog").textContent=left?left+" required boxes still blank (a blank box cannot earn marks)":"All required boxes filled"}
function size(){opts.onSize&&opts.onSize()}
root.addEventListener("click",e=>{if(e.target.id=="sfaddb"){const x=q("#sfextra");const i=document.createElement("input");i.className="ex";i.placeholder="Another attribute";i.style.marginTop="6px";x.appendChild(i);size()}});
root.addEventListener("input",()=>{prog();checkWhy()});
root.addEventListener("click",e=>{
 const b=e.target.closest&&e.target.closest(".ddb,.ddo");
 if(!b){root.querySelectorAll(".ddl").forEach(l=>l.style.display="none");return}
 const dd=b.closest(".dd");if(!dd)return;const id=dd.id;
 if(b.classList.contains("ddb")){if(dd.classList.contains("dis"))return;const l=dd.querySelector(".ddl");const open=l.style.display==="none";root.querySelectorAll(".ddl").forEach(x=>x.style.display="none");l.style.display=open?"":"none";size();return}
 const v=b.dataset.v;setDd(id,v);dd.querySelector(".ddl").style.display="none";
 const t=q("#"+id+"o");if(t){t.style.display=v===OTHER?"":"none";if(v===OTHER)t.focus()}
 prog();checkWhy();size()});
function applyVerified(){
 if(VERIFIED.name){const a=q("#sff0");a.value=VERIFIED.name;a.readOnly=true;a.title="Verified by Slack code"}
 if(VERIFIED.team&&TEAMS.includes(VERIFIED.team)){setDd("sff1",VERIFIED.team);lock("sff1",true);q("#sff1").title="Verified by Slack code"}
 prog()}
function applyResub(){
 const rs=q("#sfrs");rs.style.display="block";
 rs.innerHTML="<h3>Resubmitting an earlier idea (version "+(RESUB.version||"?")+')</h3><p class="d">The boxes hold your earlier answers. Change only what is genuinely different about the idea. <b>Every changed value needs a specific reason</b> (what changed in the product, cost, price or route). The fields that define the idea are locked: a different idea, attribute, benchmark, category or division is a new idea, so start a new one.</p>';
 ids.forEach(([id,lab])=>{let v=RESUB.values[lab];if(v==null)return;v=String(v);if(v==="[NOT PROVIDED]")v="";setVal(id,v);RESUB.orig[lab]=v.trim();if(LOCKED.includes(lab))lock(id,true)});
 applyVerified();checkWhy()}
function checkWhy(){
 if(!RESUB.ideaId)return;
 ids.forEach(([id,lab])=>{if(!(lab in RESUB.orig))return;
  const el=q("#"+id);const changed=val(id)!==RESUB.orig[lab];let w=q("#sfwhy_"+id);
  if(changed&&!w){w=document.createElement("textarea");w.id="sfwhy_"+id;w.className="why";w.placeholder="Why did '"+lab+"' change? Be specific (min 15 characters)";el.parentElement.appendChild(w)}
  if(!changed&&w)w.remove()});size()}
function changes(){const o=[];ids.forEach(([id,lab])=>{if(!(lab in RESUB.orig))return;const now=val(id);if(now!==RESUB.orig[lab]){const w=q("#sfwhy_"+id);o.push([lab,RESUB.orig[lab],now,w?(w.value||"").trim():""])}});return o}
function build(){let o=RESUB.ideaId?"=== 6 FILTERS TEST - RESUBMISSION ===\nIdea ID: "+RESUB.ideaId+"\nBased on version: "+RESUB.version+"\n":"=== 6 FILTERS TEST - INPUT FORM ===\n";let k=0;
S.forEach(s=>{o+="\n-- "+s.t.toUpperCase()+" --\n";s.f.forEach(([lab])=>{const id="sff"+(k++);let v=val(id);
if(lab=="Declared attribute"){const ex=[...root.querySelectorAll(".ex")].map(i=>i.value.trim()).filter(Boolean);if(ex.length)v=[v,...ex].filter(Boolean).join(" | ")}
o+=lab+": "+(v||"[NOT PROVIDED]")+"\n"})});
 if(RESUB.ideaId){o+="\n-- CHANGES SINCE VERSION "+RESUB.version+" (typed reasons) --\n";const c=changes();if(!c.length)o+="No values changed.\n";c.forEach(([l,a,b,w])=>{o+=l+": "+(a||"[NOT PROVIDED]")+" -> "+(b||"[NOT PROVIDED]")+" | Reason: "+(w||"[NONE GIVEN]")+"\n"})}
 return o}
const sendBtn=q("#sfsend"),err=q("#sferr");
sendBtn.onclick=async()=>{
 if(!val("sff0")){err.textContent="Enter your name first.";return}
 if(!val("sff1")){err.textContent="Select your team first.";return}
 if(!val("sff2")){err.textContent="Enter the proposition name first.";return}
 if(RESUB.ideaId){const bad=changes().filter(c=>c[3].length<15);if(bad.length){err.textContent="Give a specific reason (15+ characters) for: "+bad.map(c=>c[0]).join(", ");return}}
 err.textContent="";
 const text=(RESUB.ideaId?"Here is my resubmission. Please re-screen it as a new version of the same idea.":"Here is my completed input form. Please screen it.")+(opts.suffix?opts.suffix():"")+"\n\n"+build();
 sendBtn.disabled=true;sendBtn.textContent="Sending...";
 let ok=false;try{ok=await opts.send(text)}catch(e){ok=false}
 if(ok){sendBtn.textContent="Sent";err.textContent="";return}
 sendBtn.disabled=false;sendBtn.textContent="Send";
 const fb=q("#sffb");fb.style.display="block";q("#sffbt").value=text;size();q("#sffbt").select()};
q("#sfcp").onclick=()=>{const t=q("#sffbt");t.select();let ok=false;try{ok=document.execCommand("copy")}catch(e){}
 try{navigator.clipboard&&navigator.clipboard.writeText(t.value)}catch(e){}
 q("#sfcpm").textContent=ok?"Copied. Paste it into the chat.":"Press Ctrl+C, then paste it into the chat."};
if(opts.resub&&opts.resub.ideaId&&opts.resub.values){RESUB.ideaId=String(opts.resub.ideaId);RESUB.version=Number(opts.resub.version)||0;RESUB.values=opts.resub.values;applyResub()}
applyVerified();prog();size();
return{
 setVerified(v){if(v.name)VERIFIED.name=String(v.name);if(v.team)VERIFIED.team=String(v.team);applyVerified()},
 setResub(ideaId,version,values){if(RESUB.ideaId||!ideaId||!values)return;RESUB.ideaId=String(ideaId);RESUB.version=Number(version)||0;RESUB.values=values;applyResub()}
}}
