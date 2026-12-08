/**
 * The page the QR code opens on the phone: shows what is waiting, and saves it to Photos through the phone's share
 * menu. That menu only opens straight after a tap, so a batch is fetched before its Save button is enabled.
 */
export function syncPage(): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>picx</title>
<style>:root{color-scheme:light dark}[hidden]{display:none!important}body{font:17px/1.4 -apple-system,system-ui,sans-serif;margin:0 auto;padding:16px 16px 190px;max-width:760px}h1{font-size:24px;margin:4px 0}p{margin:4px 0 12px}
#grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(104px,1fr));gap:6px}
label{position:relative;display:block;aspect-ratio:1;border-radius:8px;overflow:hidden;background:#8884}
label img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}label span{position:absolute;inset:8px;font-size:12px;overflow:hidden;overflow-wrap:anywhere}
label input{position:absolute;right:6px;bottom:6px;width:24px;height:24px;margin:0}label b{position:absolute;left:6px;bottom:6px;font-size:12px;padding:1px 6px;border-radius:6px;background:#000b;color:#fff}
label.saved img{opacity:.35}#all{font:inherit;font-size:15px;border:0;background:none;color:#0a6cff;padding:8px 0}
#bar{position:fixed;left:0;right:0;bottom:0;padding:12px 16px calc(14px + env(safe-area-inset-bottom));background:Canvas;border-top:1px solid #8884}
#status{margin:0 0 10px;font-size:15px}#save{width:100%;font:inherit;font-weight:600;padding:14px;border:0;border-radius:12px;background:#0a6cff;color:#fff}#save:disabled{opacity:.4}</style></head><body>
<h1>Save to Photos</h1><p>Untick anything you don’t want. Tap Save, then choose <b>Save Images</b> in the menu.</p>
<button id="all" hidden></button><div id="grid"></div>
<div id="bar"><p id="status" role="status">Loading…</p><button id="save" disabled>Save</button></div>
<script>
const MAX_ITEMS=30,MAX_BYTES=150e6,TOO_BIG=1e9
const el=id=>document.getElementById(id),base=location.pathname.replace(/[/]+$/,'')
const items=new Map();let total=0,batch=[],run=0,sharing=false,ready=false,retry=null,message='',abort=null
const say=t=>{el('status').textContent=t},count=n=>n===1?'1 item':n+' items'
const picked=()=>[...items.values()].filter(i=>i.box.checked)
function mark(i,text){i.badge.textContent=text;i.badge.hidden=!text}
function add(d){
const i={...d,file:null,saved:false},l=document.createElement('label'),name=document.createElement('span'),img=document.createElement('img')
i.box=document.createElement('input');i.box.type='checkbox';i.box.setAttribute('aria-label',d.name);i.badge=document.createElement('b');i.label=l
name.textContent=d.name;img.loading='lazy';img.alt='';img.onerror=()=>img.remove();img.src=base+'/thumb/'+d.id
l.append(name,img,i.badge,i.box);mark(i,d.type.startsWith('video/')?'Video':'')
if(d.size>TOO_BIG){i.box.disabled=true;mark(i,'Too large')}else i.box.checked=true
i.box.onchange=()=>{message='';prepare()};items.set(d.id,i);el('grid').append(l)}
async function load(){
try{const r=await fetch(base+'/list');if(r.status===404){items.clear();el('grid').textContent='';ready=false;retry=load;show('This code no longer works. Scan the new one in picx.');return}
if(!r.ok)throw 0
const d=await r.json(),now=new Set(d.items.map(i=>i.id));total=d.total
for(const i of d.items)if(!items.has(i.id))add(i)
for(const i of [...items.values()])if(!i.saved&&!now.has(i.id)){i.label.remove();items.delete(i.id)}
retry=null;await prepare()}catch{lost()}}
function lost(){ready=false;retry=load;show('Can’t reach picx. Check that it’s open, the computer is awake, and both are on the same Wi-Fi.')}
function show(text){
const open=[...items.values()].filter(i=>!i.box.disabled),every=open.every(i=>i.box.checked)
el('all').hidden=open.length<2;el('all').textContent=every?'Untick all':'Select all'
say(text)
const b=el('save');b.disabled=sharing||!(retry||ready);b.textContent=retry?'Try again':batch.length?'Save '+count(batch.length):'Save'}
// Fetch the next batch of ticked items, so that Save can open the menu at once.
async function prepare(){
if(sharing)return
const me=++run;if(abort)abort.abort();abort=new AbortController();const signal=abort.signal
ready=false;retry=null;batch=[];let bytes=0;const want=picked()
for(const i of want){if(batch.length&&(batch.length>=MAX_ITEMS||bytes+i.size>MAX_BYTES))break;batch.push(i);bytes+=i.size}
for(const i of items.values())if(!batch.includes(i))i.file=null
if(!batch.length){show(message||(total>0||[...items.values()].some(i=>!i.saved)?'Nothing is ticked.':items.size?'All saved.':'Nothing is waiting. New photos in picx show up here.'));return}
for(const[n,i]of batch.entries()){
if(i.file)continue
show('Getting '+(n+1)+' of '+batch.length+'…')
let r,blob
try{r=await fetch(base+'/item/'+i.id,{signal});if(r.ok)blob=await r.blob()}catch{if(me===run)lost();return}
if(me!==run)return
const file=blob&&new File([blob],i.name,{type:i.type})
if(!navigator.canShare){show('This browser can’t save to Photos. Open this page in Safari on an iPhone.');return}
if(file&&navigator.canShare({files:[file]}))i.file=file
else{i.box.checked=false;i.box.disabled=true;mark(i,file?'Can’t save':'Failed')}}
if(batch.some(i=>!i.file))return prepare()
ready=true;const more=want.length-batch.length+Math.max(0,total-[...items.values()].filter(i=>!i.saved).length)
show((message?message+' ':'')+(more>0?count(more)+' more after this.':message?'':'Ready.'))}
el('save').onclick=async()=>{
if(retry){const f=retry;retry=null;message='';ready=false;show('Loading…');f();return}
if(!ready||sharing)return
const now=batch;sharing=true;message='';show('Choose Save Images in the menu.')
try{await navigator.share({files:now.map(i=>i.file)})}
catch(e){sharing=false;show(e.name==='AbortError'?'Not saved.':'That didn’t work. Try again, or with fewer items.');return}
for(const i of now){i.saved=true;i.file=null;i.box.checked=false;i.label.classList.add('saved');mark(i,'✓ Saved')}
message='Saved '+count(now.length)+'.'
await report(now.map(i=>i.id))}
async function report(ids){
sharing=true
try{const r=await fetch(base+'/done',{method:'POST',body:JSON.stringify(ids)});if(!r.ok)throw 0
sharing=false;await load()}
catch{sharing=false;ready=false;retry=()=>report(ids);show('Saved, but picx couldn’t be told. Open picx on the computer, then try again.')}}
el('all').onclick=()=>{const open=[...items.values()].filter(i=>!i.box.disabled),on=!open.every(i=>i.box.checked)
for(const i of open)i.box.checked=on;message='';prepare()}
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&!sharing&&!retry)load()})
load()
</script></body></html>`
}
