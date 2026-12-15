'use strict';
const $=id=>document.getElementById(id);
const colors=['#1266e2','#078472','#864bc7','#cd6a08','#be3786','#345681'];
const map=L.map('map',{preferCanvas:true}).setView([42.3,-113.6],13);
const tiles=L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{
  maxZoom:19,attribution:'© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
});
tiles.on('tileerror',()=>$('offline').hidden=false);
tiles.on('tileload',()=>$('offline').hidden=true);
const layers=L.layerGroup().addTo(map);
const note=text=>$('status').textContent=text;
let runs=[],points=[],focus=null,marker=null,port=null,busy=false,deviceCount=0,source='';
const duration=ms=>Math.floor(ms/60000)+':'+String(Math.floor(ms/1000)%60).padStart(2,'0');
const pos=p=>[p.lat,p.lon];
function sample(){
  const data=[];
  ['Spud','Instructor','Fence Line','Meadow'].forEach((name,index)=>{
    const path=pistes.find(p=>p.name===name).path;
    const r=index+1;
    const start=new Date();start.setDate(start.getDate()-[32,9,2,0][index]);start.setHours(10,r*5,0,0);
    for(let i=0;i<=300;i++){
      const t=i/300, v=t*(path.length-1), j=Math.min(Math.floor(v),path.length-2);
      const [lon,lat]=path[j].map((n,k)=>n+(path[j+1][k]-n)*(v-j));
      const hit=+(r===3 && i===178 || r===1 && i===90);
      data.push({run:r,t:start.getTime()+500*i,lat,lon,
        mph:+((18+3*r+6*Math.sin(t*17+r)+3*Math.cos(t*39))*Math.min(1,t*12,12*(1-t))).toFixed(1),
        m:2675-269*t,g:hit?4.2:1.1,hit});
    }
  });
  return data;
}
function validate(p){
  if(!p || !['run','t','lat','lon','mph','m','g','hit'].every(k=>Number.isFinite(p[k])) ||
    !Number.isInteger(p.run)||p.run<1||p.run>65535||p.t<1e12||p.t>5e12||
    Math.abs(p.lat)>90||Math.abs(p.lon)>180||p.mph<0||p.mph>150||![0,1].includes(p.hit))
    throw Error('Invalid Ridge sample. Check the file or re-import.');
  return p;
}
let historyPoints=[],groups=[],range='all',canPersist=true;
const dayLabel=t=>new Date(t).toLocaleDateString([],{weekday:'long',month:'short',day:'numeric',year:'numeric'});
function display(data,label){
  if(!Array.isArray(data)||!data.length)throw Error('No saved runs yet.');
  data.forEach(validate);
  source=label;
  points=data;
  groups=splitRuns(points);
  applyRange('all');
}
function refreshDays(){
  const days=new Map();
  for(const g of groups)if(stateOf(g)!=='hide')days.set(g.day,(days.get(g.day)||0)+1);
  $('day').replaceChildren(new Option('Choose a ski day · '+days.size+' recorded',''));
  for(const [key,n] of Array.from(days).reverse()){
    $('day').append(new Option(dayLabel(key+'T12:00:00')+' · '+n+(n===1?' run':' runs'),key));
  }
  if(!days.has(range)&&range.includes('-'))$('day').append(new Option(dayLabel(range+'T12:00:00')+' · 0 runs',range));
}
$('day').onchange=()=>applyRange($('day').value||'all');
for(const b of document.querySelectorAll('[data-range]'))b.onclick=()=>applyRange(b.dataset.range);
function applyRange(value){
  range=value;
  refreshDays();updateHidden();
  const preset=['all','7','30'].includes(range);
  $('day').value=preset?'':range;
  for(const b of document.querySelectorAll('[data-range]'))b.setAttribute('aria-pressed',String(b.dataset.range===range));
  const now=new Date();
  const available=groups.filter(g=>stateOf(g)!=='hide').reverse();
  const matching=available.filter(g=>inWindow(g.day,range,now));
  const extra=available.filter(g=>stateOf(g)==='pin'&&!inWindow(g.day,range,now));
  const visible=matching.concat(extra);
  $('extra').hidden=!extra.length;
  $('extra').textContent=extra.length+' highlighted outside this period · excluded from totals';
  $('title').textContent=range==='all'?'All time':preset?'Past '+range+' days':dayLabel(range+'T12:00:00');
  $('source').textContent=source;
  trackDot(null); layers.clearLayers();map.closePopup();$('list').replaceChildren();
  focus=marker=null;
  if(!visible.length){
    runs=[];setupEarth();stopSpin();
    for(const key of ['max','dist','drop'])$(key).textContent='—';
    $('count').textContent='0 runs';$('all').disabled=true;
    $('list').innerHTML='<div class="noRuns">No runs in this period. Choose a ski day or All time.</div>';
    $('selected').textContent='No runs in this period';
    for(const key of ['details','plot','elapsed','reading'])$(key).textContent='';
    $('plot').onpointermove=$('plot').onpointerleave=null;
    return;
  }
  $('all').disabled=false;
  let distance=0,drop=0,top=0;
  runs=visible.map(({id,a,day},i)=>{
    if(!i||visible[i-1].day!==day){
      const heading=document.createElement('div');
      heading.className='dayHeading';heading.textContent=dayLabel(a[0].t);
      $('list').append(heading);
    }
    const first=a[0],last=a[a.length-1],color=colors[(id-1)%colors.length];
    let high=0,miles=0,hits=0;
    const segments=[[]];
    a.forEach((p,j)=>{
      high=Math.max(high,p.mph);
      if(j){
        const d=map.distance(pos(p),pos(a[j-1]));
        if(p.t-a[j-1].t>2000||d>120)segments.push([]);
        else miles+=d/1609.344;
      }
      segments[segments.length-1].push(pos(p));
      hits+=p.hit;
    });
    const included=i<matching.length;
    if(included){top=Math.max(top,high); distance+=miles;}
    const descent=Math.max(0,Math.round((first.m-last.m)*3.28084)); if(included)drop+=descent;
    const name=source.startsWith('DEMO') ? ['Spud','Instructor','Fence Line','Meadow'][first.run-1] || 'Run '+id : 'Run '+String(first.run).padStart(2,'0');
    const line=L.polyline(segments,{color,weight:5,opacity:.9,smoothFactor:.4}).addTo(layers);
    const button=document.createElement('button');
    button.className='run';
    const clock=new Date(first.t).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'});
    button.innerHTML='<i style="background:'+color+'"></i><span>'+name+'<small>'+clock+' · '+duration(last.t-first.t)+'</small></span><span class="spacer"></span><span>'+high.toFixed(1)+' mph<small>'+miles.toFixed(2)+' mi</small></span>';
    makeRow(visible[i],button,name);
    const run={pinned:stateOf(visible[i])==='pin',id,name,a,line,segments,button,color,high,hits,descent};
    line.bindTooltip(name+' · Max '+high.toFixed(1)+' mph',{sticky:true});
    line.on('mouseover',()=>line.setStyle({weight:9,opacity:1}));
    line.on('mouseout',()=>styleRun(run));
    line.on('click',()=>select(run,true));
    button.onclick=()=>select(run,true);
    button.onmouseenter=()=>{line.setStyle({weight:9,opacity:1});highlight(id);};
    button.onmouseleave=()=>{styleRun(run);highlight(0);};
    return run;
  });
  for(const r of runs) for(const p of r.a) if(p.hit){
    L.circleMarker(pos(p),{radius:7,fillColor:'#ed4e31',color:'white',weight:2,fillOpacity:1})
      .bindPopup('<b>Possible impact · '+p.g.toFixed(1)+' g</b><br>'+r.name+' · '+p.mph.toFixed(1)+' mph<br>'+new Date(p.t).toLocaleString()+'<br>'+p.lat.toFixed(6)+', '+p.lon.toFixed(6)).addTo(layers);
  }
  $('max').textContent=top.toFixed(1);$('dist').textContent=distance.toFixed(2);$('drop').textContent=drop.toLocaleString();
  $('count').textContent=matching.length+(matching.length===1?' run':' runs');
  setupEarth();
  $('all').onclick=()=>{select(runs[0],false); map.fitBounds(runs.map(r=>r.line.getBounds()),{padding:[42,50],maxZoom:17,animate:false});};
  $('all').onclick();

}
function styleRun(r){
  r.line.setStyle({weight:focus===r||r.pinned?7:5,opacity:(focus && focus!==r && !r.pinned) ? .43 : .95});
}
function select(r,zoom){
  focus=zoom?r:null;
  viewRuns(focus);
  for(const item of runs){styleRun(item); item.button.classList.toggle('active',item===r);}
  if(zoom) map.fitBounds(r.line.getBounds(),{padding:[40,50],maxZoom:17});
  const a=r.a,end=a[a.length-1].t-a[0].t;
  $('selected').textContent=r.name;
  $('details').textContent=r.high.toFixed(1)+' mph max · '+r.descent+' ft drop · '+r.hits+' impact'+(r.hits===1?'':'s');
  $('elapsed').textContent=duration(end);
  const coords=a.map(p=>[(p.t-a[0].t)*1000/Math.max(1,end),87-p.mph*81/Math.max(r.high,1)]);
  const path=coords.map(([x,y])=>x.toFixed(1)+','+y.toFixed(1)).join(' ');
  $('plot').innerHTML='<svg width="100%" height="100%" viewBox="0 0 1000 90" preserveAspectRatio="none"><path d="M0 30H1000M0 60H1000" stroke="#e1eaf0"/><polygon points="0,90 '+path+' 1000,90" fill="'+r.color+'" opacity=".11"/><polyline points="'+path+'" fill="none" stroke="'+r.color+'" vector-effect="non-scaling-stroke" stroke-width="2"/><path id="cursor" stroke="#17344e"/></svg>';
  $('plot').onpointerleave=()=>{
    trackDot(null);
    if(marker)layers.removeLayer(marker);marker=null;$('reading').textContent='Speed · mph';$('cursor').removeAttribute('d');
  };
  $('plot').onpointerleave();
  $('plot').onpointermove=ev=>{
    const rect=$('plot').getBoundingClientRect(),x=(ev.clientX-rect.left)/rect.width;
    let i=0,j=a.length-1;
    while(i<j){const k=(i+j)>>1;if(coords[k][0]<x*1000)i=k+1;else j=k;}
    const p=a[i];
    if(!marker)marker=L.circleMarker(pos(p),{radius:6,color:'#082b42',fillColor:'white',fillOpacity:1,interactive:false}).addTo(layers);
    marker.setLatLng(pos(p));trackDot(p);
    $('cursor').setAttribute('d','M'+coords[i][0]+' 0v90');
    $('reading').textContent=duration(p.t-a[0].t)+' · '+p.mph.toFixed(1)+' mph · '+Math.round(p.m*3.28084)+' ft';
  };
}

async function cache(action,value){
  return new Promise((resolve,reject)=>{
    const req=indexedDB.open('ridge',1);
    req.onupgradeneeded=()=>req.result.createObjectStore('log');
    req.onerror=()=>reject(req.error);
    req.onsuccess=()=>{
      const db=req.result,tx=db.transaction('log','readwrite'),store=tx.objectStore('log');
      const q=action==='save'?store.put(value,'latest'):action==='forget'?store.delete('latest'):store.get('latest');
      tx.oncomplete=()=>{db.close();resolve(q.result);};
      tx.onabort=()=>{db.close();reject(tx.error);};
    };
  });
}
function lock(on){
  busy=on;
  for(const id of ['open','connect','save','forget'])$(id).disabled=on;
  $('clear').disabled=on||!port||!deviceCount;
}
async function addHistory(data){
  if(!Array.isArray(data)||!data.length)throw Error('No saved runs in this file.');
  data.forEach(validate);
  const next=combine(historyPoints,data),added=next.length-historyPoints.length;
  historyPoints=next;
  display(next,'SKI HISTORY • LOCAL TIME');
  $('forget').hidden=false;
  try{
    if(!canPersist)throw Error();
    await cache('save',next);
    note(added ? added.toLocaleString()+' new samples saved in this browser.' : 'Already in your history. No duplicates added.');
  }catch{note('Browser save failed. Use Back up all before closing.');}
}
async function closeUSB(){
  const p=port; port=null;deviceCount=0;
  if(p)try{await p.close();}catch{}
}
async function exchange(command){
  const reader=port.readable.getReader(),writer=port.writable.getWriter();
  const decoder=new TextDecoder(),data=[];
  let size=null,hash=2166136261,buf='',timer,deadline=Date.now()+1800000;
  try{
    await writer.write(new TextEncoder().encode(command+'\n'));
    while(Date.now()<deadline){
      timer=setTimeout(()=>reader.cancel().catch(()=>{}),12000);
      const {value,done}=await reader.read();
      clearTimeout(timer);
      if(done)break;
      buf+=decoder.decode(value,{stream:true});
      const lines=buf.split('\n');buf=lines.pop();
      if(buf.length>2048)throw Error('Serial framing error.');
      for(const raw of lines){
        const line=raw.trim();
        if(!line.startsWith('{'))continue;
        const obj=JSON.parse(line);
        if(obj.error)throw Error(obj.error);
        if(command!=='RIDGE GET'){if(obj.erased)return true;continue;}
        if('begin' in obj){
          if(size!==null||obj.version!==1||!Number.isInteger(obj.begin)||obj.begin<0||obj.begin>500000)throw Error('Unknown tracker format.');
          size=obj.begin;
        } else if('end' in obj){
          if(obj.end!==size||data.length!==size||hash!==obj.hash)throw Error('Incomplete USB transfer. Import again.');
          return data;
        } else if(size!==null){
          data.push(validate(obj));
          for(let i=0;i<line.length;i++)hash=Math.imul(hash^line.charCodeAt(i),16777619)>>>0;
          if(data.length%250===0)note('Importing '+data.length+' / '+size+' samples…');
        }
      }
    }
    throw Error('No complete response. Check the USB cable, sketch and serial port.');
  }finally{clearTimeout(timer);reader.releaseLock();writer.releaseLock();}
}
$('connect').onclick=async()=>{
  if(!navigator.serial)return note('Use desktop Chrome or Edge over HTTPS, or open a saved JSON file.');
  lock(true);
  try{
    if(port)await closeUSB();
    const chosen=await navigator.serial.requestPort();
    await chosen.open({baudRate:115200,bufferSize:65536});
    port=chosen;
    if(port.setSignals)await port.setSignals({dataTerminalReady:true});
    port.addEventListener('disconnect',()=>{if(port===chosen){port=null;deviceCount=0;$('clear').disabled=true;note('Tracker disconnected.');}});
    note('Reading tracker…');
    await new Promise(resolve=>setTimeout(resolve,1800));
    const data=await exchange('RIDGE GET');
    if(!data.length){note('Tracker is empty. Existing view unchanged.');await closeUSB();return;}
    await addHistory(data);
    deviceCount=data.length;
  }catch(e){await closeUSB();note(e.name==='NotFoundError'?'No device selected.':e.message);}
  finally{lock(false);}
};
$('clear').onclick=()=>$('confirm').showModal();
$('confirm').onclose=async()=>{
  if($('confirm').returnValue!=='erase'||!port||!deviceCount)return;
  lock(true);
  try{
    await exchange('RIDGE ERASE '+deviceCount);
    note('Tracker erased. Imported routes remain here.');
  }catch(e){note('Erase unconfirmed. '+e.message);}
  finally{await closeUSB();lock(false);}
};
$('save').onclick=()=>{
  const url=URL.createObjectURL(new Blob([JSON.stringify({version:1,source,points})],{type:'application/json'}));
  const a=document.createElement('a');a.href=url;a.download='ridge-'+(source.startsWith('DEMO')?'demo-':'')+new Date().toISOString().slice(0,10)+'.json';a.click();
  setTimeout(()=>URL.revokeObjectURL(url),30000);
};
$('open').onclick=()=>$('file').click();
$('file').onchange=async e=>{
  const f=e.target.files[0];if(!f)return;lock(true);
  try{
    await closeUSB();
    if(f.size>100000000)throw Error('File exceeds 100 MB.');
    const text=await f.text();let o;
    try{o=JSON.parse(text);}catch{o=text.trim().split(/\r?\n/).map(s=>JSON.parse(s)).filter(p=>'run' in p);}
    if(o.source?.startsWith('DEMO')){
      if(historyPoints.length)throw Error('Demo data cannot be added to your ski history.');
      display(o.points,'DEMO • SIMULATED STATS');
    }else await addHistory(o.points||o);
  }catch(err){note(err.message);}
  finally{lock(false);e.target.value='';}
};
$('forget').onclick=async()=>{
  if(!confirm('Remove ALL saved ski days from this browser? Back up all first. The tracker is unchanged.'))return;
  lock(true);
  try{await cache('forget');await closeUSB();$('forget').hidden=true;historyPoints=[];preferences.clear();persistVisibility();display(sample(),'DEMO • SIMULATED STATS');note('Local copy removed.');}
  catch(e){note(e.message);}finally{lock(false);}
};
window.addEventListener('DOMContentLoaded',async()=>{
  lock(true);
  try{
    const saved=await cache('read');
    if(!saved){display(sample(),'DEMO • SIMULATED STATS');return;}
    historyPoints=combine([],saved);display(historyPoints,'SKI HISTORY • LOCAL TIME');$('forget').hidden=false;
  }catch{canPersist=false;historyPoints=[];display(sample(),'DEMO • SIMULATED STATS');note('Could not read saved history. Check browser storage.');}
  finally{lock(false);}
});
