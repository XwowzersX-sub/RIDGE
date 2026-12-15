'use strict';
let earth, loaded=false, flat=false, popup, pointer, orbit=false, trail2, hitPopup;
const imagery='https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
const ground='https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';
const collection=features=>({type:'FeatureCollection',features});
const feature=(type,coordinates,properties)=>({type:'Feature',properties,geometry:{type,coordinates}});
const loc=p=>[p.lon,p.lat];
const grades={Beginner:'#008666',Intermediate:'#174dcc',Advanced:'#182237',Lift:'#b53126'};
const credit='<a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a>';
// Simulated snow preserves aerial detail in forests and brightens open slopes.
async function snowTile({url},controller){
  const response=await fetch(url.replace('snow://','https://'),{signal:controller.signal});
  if(!response.ok)throw Error('Imagery unavailable');
  const img=await createImageBitmap(await response.blob());
  const c=document.createElement('canvas'); c.width=img.width;c.height=img.height;
  const ctx=c.getContext('2d');ctx.drawImage(img,0,0);img.close();
  const tile=ctx.getImageData(0,0,c.width,c.height),d=tile.data;
  for(let i=0;i<d.length;i+=4){
    const l=.34*d[i]+.52*d[i+1]+.14*d[i+2];
    const open=Math.min(1, Math.max(0,(l-23)/92));
    const v=49+open*(2-open)*161+.21*l;
    d[i]=v-15*(1-open);d[i+1]=v+12-8*open;d[i+2]=v+30-20*open;
  }
  ctx.putImageData(tile,0,0);
  const blob=await new Promise(resolve=>c.toBlob(resolve));
  return {data:await blob.arrayBuffer()};
}
function setupEarth(){
  if(!trail2){
    trail2=L.layerGroup().addTo(map);
    for(const grade of Object.keys(grades)){
      const group=document.createElement('optgroup');group.label=grade;
      for(const n of [...new Set(pistes.filter(p=>p.grade===grade).map(p=>p.name))].sort())group.append(new Option(n,n));
      $('trail').append(group);
    }
    $('trail').onchange=showTrail;
    for(const id of ['winter','sat','standard'])$(id).onclick=()=>setMode(id);
    $('angle').oninput=()=>{stopSpin();earth.setPitch(+$('angle').value);};
    $('turn').onclick=()=>{if(orbit)return stopSpin();orbit=true;$('turn').textContent='Ⅱ Stop';spin(performance.now());};
    try{
      if(!window.maplibregl || !document.createElement('canvas').getContext('webgl2'))throw Error('WebGL 2 required');
      const gl=maplibregl;
      gl.addProtocol('snow',snowTile);
      const dem={type:'raster-dem',tileSize:256,tiles:[ground],encoding:'terrarium',maxzoom:14,attribution:'Elevation © Mapzen / AWS'};
      const sat={type:'raster',tileSize:256,tiles:[imagery],maxzoom:18,attribution:'Imagery © Esri, Maxar, Earthstar Geographics, GIS User Community'};
      earth=new gl.Map({container:'earth',center:loc(points[0]),zoom:13,maxZoom:19,pitch:56,maxPitch:75,bearing:154,
        style:{version:8,sources:{
          terrain:dem,relief:{...dem},satellite:sat,snow:{...sat,tiles:[imagery.replace('https://','snow://')]},
          tracks:{type:'geojson',data:collection([]),attribution:credit},trails:{type:'geojson',data:collection([])}},
          terrain:{source:'terrain',exaggeration:1.25},
          sky:{'sky-color':'#95c5ed','horizon-color':'#ecf7ff','fog-color':'#deedfc','fog-ground-blend':.32},
          layers:[
            {id:'base',type:'background',paint:{'background-color':'#dbeaf4'}},
            {id:'sat',type:'raster',source:'satellite',layout:{visibility:'none'}},
            {id:'winter',type:'raster',source:'snow'},
            {id:'shade',type:'hillshade',source:'relief',paint:{'hillshade-shadow-color':'#193559','hillshade-highlight-color':'#ffffff','hillshade-exaggeration':.48}},
            {id:'trails',type:'line',source:'trails',paint:{'line-color':['get','color'],'line-width':3.5,'line-dasharray':[3,1.5]}},
            ...['rim','routes'].map(id=>({id,type:'line',source:'tracks',filter:['==',['geometry-type'],'LineString'],layout:{'line-cap':'round','line-join':'round'},paint:{'line-color':id==='rim'?'white':['get','color'],'line-width':id==='rim'?8:5}})),
            {id:'hits',type:'circle',source:'tracks',filter:['==',['geometry-type'],'Point'],paint:{'circle-radius':7,'circle-color':'#ed4e31','circle-stroke-color':'white','circle-stroke-width':2}}
          ]}});
      earth.addControl(new gl.NavigationControl({visualizePitch:true}),'top-left');
      popup=new gl.Popup({closeButton:false,closeOnClick:false,offset:12});
      earth.on('style.load',()=>{loaded=true;syncTracks();showTrail();highlight(0);});
      let globe=false;
      earth.on('zoomend',()=>{
        const wide=earth.getZoom()<6;
        if(globe===wide||!loaded)return;
        globe=wide;
        if(wide)earth.setTerrain(null);
        earth.setProjection({type:wide?'globe':'mercator'});
        if(!wide)earth.setTerrain({source:'terrain',exaggeration:1.25});
      });
      earth.on('pitch',()=>$('angle').value=earth.getPitch());
      earth.on('dragstart',stopSpin);earth.on('rotatestart',e=>{if(e.originalEvent)stopSpin();});
      earth.on('mousemove',e=>{
        const f=earth.queryRenderedFeatures(e.point,{layers:['routes','hits','trails']})[0];
        earth.getCanvas().style.cursor=f?'pointer':'';
        if(!f){popup.remove();highlight(0);return;}
        const p=f.properties;highlight(p.id||0);
        popup.setLngLat(e.lngLat).setText(p.label).addTo(earth);
      });
      earth.getCanvas().addEventListener('mouseleave',()=>{popup.remove();highlight(0);});
      earth.on('click',e=>{
        const f=earth.queryRenderedFeatures(e.point,{layers:['routes','hits','trails']})[0];
        if(!f)return;
        const p=f.properties;
        if(f.layer.id==='routes')select(runs.find(r=>r.id===p.id),true);
        else if(f.layer.id==='trails'){$('trail').value=p.name;showTrail();}
        else {popup.remove();hitPopup?.remove();hitPopup=new gl.Popup().setLngLat(f.geometry.coordinates).setText(p.label).addTo(earth);}
      });
      earth.on('error',e=>{if(!flat && e.sourceId){$('offline').textContent='Some tiles unavailable · Try 2D';$('offline').hidden=false;}});
      earth.on('webglcontextlost',()=>setMode('standard'));
      new ResizeObserver(()=>earth.resize()).observe($('earth'));
    }catch(e){
      console.warn(e);earth=null;
      $('winter').disabled=$('sat').disabled=true;setMode('standard');
    }
  }
  $('trail').value='';trail2.clearLayers();hitPopup?.remove();popup?.remove();
  if(loaded){syncTracks();showTrail();}
}
function syncTracks(){
  const fs=[];
  for(const r of runs){
    const geometry=r.segments.filter(s=>s.length>1).map(s=>s.map(([lat,lon])=>[lon,lat]));
    if(geometry.length)fs.push(feature('MultiLineString',geometry,{id:r.id,pinned:r.pinned,color:r.color,label:r.name+' · Max '+r.high.toFixed(1)+' mph'}));
    for(const p of r.a)if(p.hit)fs.push(feature('Point',loc(p),{id:r.id,label:r.name+' · Possible impact '+p.g.toFixed(1)+' g · '+p.mph.toFixed(1)+' mph · '+new Date(p.t).toLocaleString()+' · '+p.lat.toFixed(6)+', '+p.lon.toFixed(6)}));
  }
  earth.getSource('tracks').setData(collection(fs));
}
function highlight(id){
  if(!loaded||flat||highlight.key===id+':'+(focus?.id||0))return;
  highlight.key=id+':'+(focus?.id||0);
  for(const name of ['routes','rim']){
    const size=name==='rim'?8:5;
    earth.setPaintProperty(name,'line-width',['case',['==',['get','id'],id||focus?.id||0],size+3,['==',['get','pinned'],true],size+2,size]);
    earth.setPaintProperty(name,'line-opacity',focus?['case',['in',['get','id'],['literal',[focus.id,id]]],1,['==',['get','pinned'],true],1,.33]:1);
  }
}
function frame(bounds){
  if(!earth)return;
  stopSpin();
  const bearing=154;
  const cam=earth.cameraForBounds([[bounds.getWest(),bounds.getSouth()],[bounds.getEast(),bounds.getNorth()]],{padding:Math.min(70,earth.getContainer().clientHeight*.16),bearing,maxZoom:16});
  if(cam)earth.jumpTo({center:cam.center,zoom:cam.zoom,bearing,pitch:cam.zoom>8?56:0});
}
function viewRuns(r){
  $('trail').value='';showTrail();
  const bounds=L.latLngBounds([]);
  for(const item of r?[r]:runs)bounds.extend(item.line.getBounds());
  frame(bounds);highlight(0);
}
function showTrail(){
  const choice=$('trail').value;
  if(choice)stopSpin();
  const chosen=pistes.filter(t=>choice==='*'||t.name===choice);
  trail2.clearLayers();
  const bounds=L.latLngBounds([]);
  const fs=chosen.map(t=>{
    const ll=t.path.map(([x,y])=>[y,x]),color=grades[t.grade],label=t.name+' · '+t.grade;
    bounds.extend(ll);
    L.polyline(ll,{color,weight:4,dashArray:'9 5'}).bindTooltip(label).addTo(trail2);
    return feature('LineString',t.path,{color,label,name:t.name});
  });
  if(loaded)earth.getSource('trails').setData(collection(fs));
  if(choice){map.fitBounds(bounds,{padding:[48,52],maxZoom:17});frame(bounds);}
}
function trackDot(p){
  if(!earth||flat)return;
  if(!p){pointer?.remove();pointer=null;return;}
  if(!pointer){
    const el=document.createElement('div');el.className='trackDot';
    pointer=new maplibregl.Marker({element:el}).setLngLat(loc(p)).addTo(earth);
  }
  pointer.setLngLat(loc(p));
}
function setMode(id){
  stopSpin();flat=id==='standard';
  for(const key of ['sat','standard','winter'])$(key).classList.toggle('on',key===id);
  $('snowlabel').hidden=id!=='winter';$('tilt').hidden=flat;
  $('earth').classList.toggle('off',flat);$('offline').hidden=true;
  if(flat){
    $('offline').textContent='Map tiles unavailable · GPS tracks only';
    if(!map.hasLayer(tiles))tiles.addTo(map);
    map.invalidateSize();
  }else{
    if(map.hasLayer(tiles))map.removeLayer(tiles);
    earth.resize();
    for(const key of ['winter','sat'])earth.setLayoutProperty(key,'visibility',key===id?'visible':'none');
    highlight(0);
  }
}
function stopSpin(){orbit=false;$('turn').textContent='↻ Orbit';}
function spin(last){
  requestAnimationFrame(now=>{
    if(!orbit)return;
    earth.setBearing(earth.getBearing()+Math.min(100,now-last)*.009);spin(now);
  });
}
