'use strict';
// Use the computer's calendar, including local daylight-saving transitions.
function dayKey(t){
  const d=new Date(t);
  return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
}
function inWindow(day,range,now=new Date()){
  if(range==='all')return true;
  if(range!=='7' && range!=='30')return day===range;
  const start=new Date(now.getFullYear(),now.getMonth(),now.getDate()-Number(range)+1);
  return day>=dayKey(start)&&day<=dayKey(now);
}
function combine(old,data){
  const samples=new Map();
  for(const batch of [old,data])for(const p of batch)samples.set(p.t+':'+p.run,p);
  return Array.from(samples.values()).sort((a,b)=>a.t-b.t);
}
function splitRuns(samples){
  const groups=[];
  let a,prev;
  for(const p of samples){
    // Erasing the tracker restarts its numbering. Active runs end after 5 s of GPS loss.
    if(!prev || prev.run!==p.run || p.t-prev.t>15000){
      a=[];groups.push({day:dayKey(p.t),a,id:groups.length+1});
    }
    a.push(p);prev=p;
  }
  return groups;
}
