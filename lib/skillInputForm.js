/** The 6 Filters input form, served to Claude as an interactive MCP App (ui:// resource). It posts the filled form into the chat.
 *  The form itself lives in skillFormCore.* and is shared with the Menu/Logs app, so "Submit an idea" opens it without a round trip. */
import { readFileSync } from "node:fs";
export const INPUT_FORM_URI = "ui://six-filter-test/input-form-v35.html";
export const INPUT_FORM_MIME = "text/html;profile=mcp-app";
export const FORM_CSS = readFileSync(new URL("./skillFormCore.css", import.meta.url), "utf8");
export const FORM_JS = readFileSync(new URL("./skillFormCore.client.js", import.meta.url), "utf8");

const BRIDGE = `
let nid=1;const pend=new Map();
function req(method,params,ms){return new Promise((ok,no)=>{const id=nid++;pend.set(id,{ok,no});parent.postMessage({jsonrpc:"2.0",id,method,params},"*");
 setTimeout(()=>{if(pend.has(id)){pend.delete(id);no(new Error("timeout"))}},ms||5000)})}
function note(method,params){parent.postMessage({jsonrpc:"2.0",method,params:params||{}},"*")}
function size(){note("ui/notifications/size-changed",{width:Math.ceil(document.documentElement.scrollWidth),height:Math.ceil(document.documentElement.scrollHeight)})}
const FORM=SFForm(document.getElementById("root"),{verified:{},onSize:size,
 send:async text=>{try{await req("ui/message",{role:"user",content:[{type:"text",text}]},8000);return true}catch(e){try{await req("ui/message",{role:"user",content:{type:"text",text}},8000);return true}catch(e2){return false}}}});
window.addEventListener("message",e=>{const m=e.data;if(!m||m.jsonrpc!=="2.0")return;
 if(m.method){
  if(m.method==="ui/notifications/tool-input"||m.method==="ui/notifications/tool-input-partial"){const a=(m.params&&m.params.arguments)||{};
    FORM.setVerified({name:a.name,team:a.team});if(a.ideaId&&a.values&&typeof a.values==="object")FORM.setResub(a.ideaId,a.version,a.values)}
  if(m.method==="ui/notifications/tool-result"){const f=m.params&&m.params.structuredContent&&m.params.structuredContent.form;
    if(f){FORM.setVerified({name:f.name,team:f.team});if(f.ideaId&&f.values&&typeof f.values==="object")FORM.setResub(f.ideaId,f.version,f.values)}}
  if(m.id!=null&&m.method==="ui/resource-teardown")parent.postMessage({jsonrpc:"2.0",id:m.id,result:{}},"*");
  return}
 if(m.id!=null&&pend.has(m.id)){const p=pend.get(m.id);pend.delete(m.id);m.error?p.no(new Error(m.error.message||"error")):p.ok(m.result||{})}});
(async()=>{const p={protocolVersion:"2026-01-26",appInfo:{name:"six-filter-input-form",version:"1.1.0"},appCapabilities:{}};
 try{await req("ui/initialize",p,2500)}catch(e){try{await req("initialize",{...p,capabilities:{},clientInfo:p.appInfo},2500)}catch(e2){}}
 note("ui/notifications/initialized");size()})();
new ResizeObserver(()=>size()).observe(document.body);
(function(){
 const KEY="6ft-zoom",MIN=60,MAX=160,STEP=10;
 const clamp=n=>{n=Math.round(Number(n)/STEP)*STEP;if(!isFinite(n))return 100;return Math.max(MIN,Math.min(MAX,n))};
 const read=()=>{try{const v=sessionStorage.getItem(KEY);return v==null||v===""?100:clamp(v)}catch(e){return 100}};
 const write=v=>{try{sessionStorage.setItem(KEY,String(v))}catch(e){}};
 let pct=read();
 const apply=()=>{const app=document.getElementById("root");if(app)app.style.zoom=pct===100?"":String(pct/100);const z=document.getElementById("zval");if(z)z.textContent=pct+"%";const out=document.getElementById("zout"),inn=document.getElementById("zin"),rst=document.getElementById("zreset");if(out)out.disabled=pct<=MIN;if(inn)inn.disabled=pct>=MAX;if(rst)rst.hidden=pct===100;size()};
 const set=v=>{pct=clamp(v);write(pct);apply()};
 const typing=el=>{if(!el)return false;const t=String(el.tagName||"").toLowerCase();return t==="input"||t==="textarea"||t==="select"||el.isContentEditable};
 const zout=document.getElementById("zout"),zin=document.getElementById("zin"),zreset=document.getElementById("zreset");
 if(zout)zout.onclick=()=>set(pct-STEP);
 if(zin)zin.onclick=()=>set(pct+STEP);
 if(zreset)zreset.onclick=()=>set(100);
 document.addEventListener("keydown",e=>{if(e.ctrlKey||e.metaKey||e.altKey)return;if(typing(e.target))return;if(e.key==="+"||e.key==="="){e.preventDefault();set(pct+STEP)}else if(e.key==="-"||e.key==="_"){e.preventDefault();set(pct-STEP)}else if(e.key==="0"){e.preventDefault();set(100)}});
 apply();
})();
`;

export const INPUT_FORM_HTML =
  '<!DOCTYPE html>\n<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">\n<title>6 Filters Test - input form</title>\n<style>\n' +
  ":root{color-scheme:light dark;--bg:#fff;--card:#faf8f3;--bd:#d9d2c3;--tx:#222;--mu:#6b6558;--ac:#8a4b1f;--ng:#b3261e;--in:#fff}\n" +
  "@media(prefers-color-scheme:dark){:root{--bg:#1f1d1a;--card:#2a2723;--bd:#4a453d;--tx:#efeae0;--mu:#a79f90;--ac:#e0a070;--ng:#ff8a80;--in:#1f1d1a}}\n" +
  "*{box-sizing:border-box}body{margin:0;padding:8px;background:transparent}\n" +
  ".zoom-control{display:inline-flex;align-items:center;gap:6px;margin:0 0 8px}\n" +
  ".zoom-btn{width:36px;height:36px;border-radius:10px;background:#FFFDF8;border:1px solid #D7CFBF;color:#2A2722;font:700 20px/1 system-ui,sans-serif;cursor:pointer;padding:0}\n" +
  ".zoom-btn:hover:not(:disabled){background:#F3EEE3}\n" +
  ".zoom-btn:disabled{opacity:.4;cursor:not-allowed}\n" +
  ".zoom-btn:focus-visible,.zoom-reset:focus-visible{outline:2px solid #2A2722;outline-offset:2px}\n" +
  ".zoom-readout{min-width:48px;text-align:center;font-size:13px;font-variant-numeric:tabular-nums;color:#7A6A52}\n" +
  ".zoom-reset{border:0;background:transparent;color:#2A2722;font:600 12px/1 system-ui,sans-serif;cursor:pointer;padding:4px 2px}\n" +
  FORM_CSS +
  '</style></head><body><div class="zoom-control" role="group" aria-label="Zoom"><button type="button" class="zoom-btn" id="zout" aria-label="Zoom out">−</button><span class="zoom-readout" id="zval" aria-live="polite">100%</span><button type="button" class="zoom-btn" id="zin" aria-label="Zoom in">+</button><button type="button" class="zoom-reset" id="zreset" aria-label="Reset zoom" hidden>Reset</button></div><div id="root" data-page-zoom=""></div>\n<script>\n' +
  FORM_JS +
  BRIDGE +
  "</script></body></html>\n";
