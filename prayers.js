(()=>{
const root=document.getElementById('prayersApp');
if(!root)return;
const main=[
  {id:'fajr',name:'Fajr'},
  {id:'jumma',normal:'Dhuhr / Luhar',friday:'Jumma'},
  {id:'asr',name:'Asr'},
  {id:'maghrib',name:'Maghrib'},
  {id:'isha',name:'Isha'}
];
let state={date:null,currentDate:null,day:null,busy:false,confirmEnd:false,message:''};
const escapeHtml=value=>String(value==null?'':value).replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const todayColombo=()=>{
  const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Colombo',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());
  const values={};parts.forEach(part=>{values[part.type]=part.value});
  return values.year+'-'+values.month+'-'+values.day;
};
const dateLabel=date=>new Date(date+'T12:00:00Z').toLocaleDateString('en-GB',{timeZone:'Asia/Colombo',weekday:'long',day:'numeric',month:'long',year:'numeric'});
const isFriday=date=>new Date(date+'T12:00:00Z').toLocaleDateString('en-US',{timeZone:'Asia/Colombo',weekday:'long'})==='Friday';
const ended=()=>!!(state.day&&state.day.finalizedAt);
const editable=()=>state.date===state.currentDate&&!ended();
function render(){
  if(!state.day)return;
  const friday=isFriday(state.date),count=main.filter(item=>state.day.main&&state.day.main[item.id]).length;
  const others=Array.isArray(state.day.custom)?state.day.custom:[];
  const locked=!editable(),mainRows=main.map(item=>{
    const label=item.id==='jumma'?(friday?item.friday:item.normal):item.name;
    const done=!!(state.day.main&&state.day.main[item.id]);
    return '<div class="pr-row"><div><strong>'+label+'</strong></div><button class="pr-check" type="button" data-pr="main" data-id="'+item.id+'" aria-pressed="'+done+'" '+(locked||state.busy?'disabled':'')+' aria-label="'+(done?'Completed':'Mark completed')+'">'+(done?'✓':'○')+'</button></div>';
  }).join('');
  const customRows=others.map(item=>'<div class="pr-row"><div><strong>'+escapeHtml(item.title)+'</strong><p class="pr-muted">Custom prayer</p></div><div class="pr-actions"><button class="pr-check" type="button" data-pr="custom" data-id="'+escapeHtml(item.id)+'" aria-pressed="'+!!item.done+'" '+(locked||state.busy?'disabled':'')+' aria-label="'+(item.done?'Completed':'Mark completed')+'">'+(item.done?'✓':'○')+'</button><button class="pr-button" type="button" data-pr="delete" data-id="'+escapeHtml(item.id)+'" '+(locked||state.busy?'disabled':'')+' aria-label="Delete custom prayer">Delete</button></div></div>').join('');
  const status=state.message||(window.__3aRealtimeConnected?'Saved · live updates connected':window.__3aRealtimeConfigured===false?'Saved · live updates need ABLY_API_KEY':'Changes sync automatically');
  root.innerHTML=
    '<div class="pr-card"><div class="pr-top"><div><h3 class="pr-date">'+escapeHtml(dateLabel(state.date))+(friday?' · Jumma':'')+'</h3><p class="pr-sub">'+(state.date===state.currentDate?'Today · Colombo time':'Read-only history')+(ended()?' · Day Ended':'')+'</p></div><span class="pr-pill">'+count+' / 5</span></div>'
    +'<div class="pr-progress"><i style="width:'+(count*20)+'%"></i></div>'
    +'<div class="pr-actions" style="margin-top:14px"><button class="pr-button" type="button" data-pr="previous">‹ Previous day</button>'+(state.date!==state.currentDate?'<button class="pr-button" type="button" data-pr="today">Today</button>':'')+'</div></div>'
    +'<div class="pr-card"><div class="pr-top"><h3 class="pr-date" style="font-size:17px">Main prayers</h3><span class="pr-muted">'+(locked?'Read only':'Tap when completed')+'</span></div>'+mainRows+'</div>'
    +'<div class="pr-card"><div class="pr-top"><h3 class="pr-date" style="font-size:17px">Other prayers</h3><span class="pr-pill">'+others.filter(item=>item.done).length+' completed</span></div>'
    +(customRows||'<p class="pr-muted">Add your own prayers for today.</p>')
    +'<div class="pr-form"><input id="prCustomTitle" maxlength="80" placeholder="Add a custom prayer" '+(locked||state.busy?'disabled':'')+'><button class="pr-button primary" type="button" data-pr="add" '+(locked||state.busy?'disabled':'')+'>Add</button></div></div>'
    +'<div class="pr-card">'+(ended()?'<span class="pr-pill">Day Ended · locked</span><p class="pr-feedback">'+escapeHtml(state.day.feedback||'')+'</p><p class="pr-sub">Challenge reward: '+Number(state.day.award&&state.day.award.amount||0)+' XP</p>':state.date===state.currentDate?'<button class="pr-button danger" type="button" data-pr="end" '+(state.busy?'disabled':'')+'>Day Ended</button>':'<p class="pr-muted">Past days cannot be changed or finalized.</p>')
    +(state.confirmEnd?'<div class="pr-confirm"><p>End today and lock this prayer record? This cannot be undone.</p><div class="pr-actions"><button class="pr-button danger" type="button" data-pr="confirm" '+(state.busy?'disabled':'')+'>Confirm Day Ended</button><button class="pr-button" type="button" data-pr="cancel">Keep editing</button></div></div>':'')
    +'<p class="pr-status" role="status">'+escapeHtml(status)+'</p></div>';
}
async function request(action,date,extra){
  const url=new URL('api/prayers',location.href);
  const headers={};
  if(action){headers['content-type']='application/json';headers['x-sync-origin']=window.__3aSyncOrigin||''}
  const response=await fetch(action?url:new URL('api/prayers?op=data'+(date?'&date='+encodeURIComponent(date):''),location.href),{
    method:action?'POST':'GET',headers,body:action?JSON.stringify(Object.assign({action,date},extra||{})):undefined,
    cache:'no-store',credentials:'same-origin'
  });
  let data={};try{data=await response.json()}catch(error){}
  if(!response.ok){const error=new Error(data.error||'Prayer data request failed.');error.status=response.status;throw error}
  return data;
}
function applyAwards(awards){
  if(!window.__challengePoints||typeof window.__challengePoints.applyPrayerAward!=='function')return;
  (awards||[]).forEach(award=>window.__challengePoints.applyPrayerAward(award));
}
async function load(date){
  if(state.busy)return;
  state.message='';
  try{
    const data=await request(null,date);
    state.date=data.date;state.currentDate=data.currentDate;state.day=data.day;applyAwards(data.awards);render();
  }catch(error){state.day=null;root.innerHTML='<div class="pr-card"><p class="pr-feedback">'+escapeHtml(error.status===401?'Connect Cloud Sync with your existing SYNC_KEY to open Prayers.':error.message)+'</p><p class="pr-status" role="status">No prayer data was changed.</p></div>'}
}
async function change(action,extra){
  if(state.busy||!editable())return;
  state.busy=true;state.message='Saving…';render();
  try{
    const data=await request(action,state.date,extra);
    state.date=data.date;state.currentDate=data.currentDate;state.day=data.day;state.confirmEnd=false;
    applyAwards(data.awards);
    state.message=data.notified?'Saved · live update sent':'Saved · changes will sync when live notifications are available';
  }catch(error){state.message=error.message||'Could not save this change.'}
  finally{state.busy=false;render()}
}
root.addEventListener('click',event=>{
  const button=event.target.closest('[data-pr]');
  if(!button)return;
  const action=button.dataset.pr,id=button.dataset.id;
  if(action==='previous'){
    const previous=new Date(state.date+'T12:00:00Z');previous.setUTCDate(previous.getUTCDate()-1);
    load(previous.toISOString().slice(0,10));return;
  }
  if(action==='today'){load();return}
  if(action==='end'){state.confirmEnd=true;render();return}
  if(action==='cancel'){state.confirmEnd=false;render();return}
  if(action==='confirm'){change('finalize');return}
  if(action==='main'){change('main',{id,done:!(state.day.main&&state.day.main[id])});return}
  if(action==='custom'){const item=state.day.custom.find(entry=>entry.id===id);if(item)change('custom',{id,done:!item.done});return}
  if(action==='delete'){change('delete-custom',{id});return}
  if(action==='add'){
    const input=root.querySelector('#prCustomTitle'),title=(input&&input.value||'').trim();
    if(!title)return;
    const id=crypto.randomUUID?crypto.randomUUID().replace(/-/g,''):Math.random().toString(36).slice(2)+Date.now().toString(36);
    change('add-custom',{id,title});
  }
});
window.addEventListener('3a:prayers-changed',event=>{
  if(!state.day||!state.date)return;
  const changedDate=event.detail&&event.detail.date;
  if(!changedDate||changedDate===state.date)load(state.date===state.currentDate?undefined:state.date);
});
window.addEventListener('3a:realtime-state',()=>{
  if(state.day){state.message='';render()}
});
document.addEventListener('click',event=>{
  if(event.target.closest('[data-page="prayers"],[data-home-page="prayers"]')){
    setTimeout(()=>{if(document.getElementById('prayers').classList.contains('active'))load()},80);
  }
},true);
setInterval(()=>{
  if(!document.getElementById('prayers').classList.contains('active'))return;
  if(window.__3aRealtimeConnected){
    if(state.date===state.currentDate&&todayColombo()!==state.currentDate)load();
    return;
  }
  load(state.date===state.currentDate?undefined:state.date);
},60000);
if(document.getElementById('prayers').classList.contains('active'))load();
})();
