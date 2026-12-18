'use strict';
const stateKey='ridge-run-visibility-v1';
let preferences=new Map();
try{preferences=new Map(JSON.parse(localStorage.getItem(stateKey)||'[]'));}catch{}
function runKey(group){
  const p=group.a[0];
  return source.startsWith('DEMO')?'demo:'+p.run:p.t+':'+p.run;
}
function stateOf(group){return preferences.get(runKey(group));}
function persistVisibility(){
  try{localStorage.setItem(stateKey,JSON.stringify([...preferences]));}
  catch{note('Run preferences are temporary. Browser storage is unavailable.');}
}
function changeVisibility(group,state){
  if(state)preferences.set(runKey(group),state);
  else preferences.delete(runKey(group));
  persistVisibility();
  const scroll=$('list').scrollTop;
  applyRange(range);
  $('list').scrollTop=scroll;
}
function makeRow(group,button,name){
  const pinned=stateOf(group)==='pin';
  const row=document.createElement('div');
  row.className='runRow';
  if(pinned){
    button.classList.add('pinned');
    const star=document.createElement('b');
    star.textContent='★ ';star.title='Highlighted across all dates';
    button.querySelector('span').prepend(star);
  }
  const more=document.createElement('button');
  more.type='button';more.className='more';more.textContent='⋯';
  more.setAttribute('aria-label','Options for '+name+' on '+dayLabel(group.a[0].t));
  more.setAttribute('aria-haspopup','dialog');
  more.onclick=()=>{
    const panel=$('options');
    $('pin').textContent=pinned?'★  Remove highlight':'☆  Highlight';
    $('pin').onclick=()=>{panel.close();changeVisibility(group,pinned?null:'pin');};
    $('hide').onclick=()=>{panel.close();changeVisibility(group,'hide');};
    const r=more.getBoundingClientRect();
    panel.showModal();
    panel.style.left=Math.max(8,r.right-panel.offsetWidth)+'px';
    panel.style.top=(r.bottom+panel.offsetHeight+10<innerHeight?r.bottom+4:Math.max(8,r.top-panel.offsetHeight-4))+'px';
  };
  row.append(button,more);$('list').append(row);
}
function updateHidden(){
  const hidden=groups.filter(g=>stateOf(g)==='hide').reverse();
  const trigger=$('hiddenRuns');
  trigger.hidden=!hidden.length;
  trigger.textContent='Hidden ('+hidden.length+')';
  $('restoreList').replaceChildren();
  for(const group of hidden){
    const p=group.a[0],row=document.createElement('div'),label=document.createElement('span'),restore=document.createElement('button');
    row.className='restoreRow';
    label.textContent='Run '+String(p.run).padStart(2,'0')+' · '+new Date(p.t).toLocaleString([],{month:'short',day:'numeric',year:'numeric',hour:'numeric',minute:'2-digit'});
    restore.textContent='Restore';
    restore.onclick=()=>{
      changeVisibility(group,null);
      if(trigger.hidden)$('hiddenDialog').close();
      if(!inWindow(group.day,range))note('Run restored. Choose All time to see it.');
    };
    row.append(label,restore);$('restoreList').append(row);
  }
}
$('hiddenRuns').onclick=()=>$('hiddenDialog').showModal();
for(const id of ['options','hiddenDialog']){
  const panel=$(id);
  panel.onclick=e=>{
    const r=panel.getBoundingClientRect();
    if(e.target===panel&&(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom))panel.close();
  };
}
