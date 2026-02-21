// @ts-check
const elementIds = /** @type {const} */([ 'modelSelect', 'variantSelect', 'weightSlider', 'protSlider', 'minSpeed', 'startPct', 'totalDist', 'arrivalPct', 'maxSpeed', 'maxChargeKw', 'carMass'])
/** @type {{[K in (typeof elementIds)[number]]:HTMLInputElement }} */
const elements = Object.fromEntries(elementIds.map(v=>([v,document.getElementById(v)])))

const urlParams = new URLSearchParams(location.search);
const hasUrlState = urlParams.has('m');

// ═══════════════════════════════════════════════════
// TESLA MODEL DATABASE
// ═══════════════════════════════════════════════════
const TESLA_DB = {
  'Model S': {
    variants: {
      'Long Range AWD': { cap: 100, maxKw: 250, topSpeed: 250, mass: 2162, Cd: 0.208, A: 2.23 },
      'Plaid':          { cap: 100, maxKw: 250, topSpeed: 322, mass: 2256, Cd: 0.208, A: 2.23 }
    }
  },
  'Model 3': {
    variants: {
      'RWD (Standard)':  { cap: 62,  maxKw: 170, topSpeed: 225, mass: 1752, Cd: 0.217, A: 2.20 },
      'Long Range RWD':  { cap: 82,  maxKw: 250, topSpeed: 225, mass: 1783, Cd: 0.217, A: 2.20 },
      'Long Range AWD':  { cap: 82,  maxKw: 250, topSpeed: 233, mass: 1828, Cd: 0.217, A: 2.20 },
      'Performance AWD': { cap: 82,  maxKw: 250, topSpeed: 261, mass: 1854, Cd: 0.217, A: 2.20 }
    }
  },
  'Model X': {
    variants: {
      'Long Range AWD': { cap: 100, maxKw: 250, topSpeed: 250, mass: 2459, Cd: 0.250, A: 2.72 },
      'Plaid':          { cap: 100, maxKw: 250, topSpeed: 262, mass: 2544, Cd: 0.250, A: 2.72 }
    }
  },
  'Model Y': {
    variants: {
      'RWD (Standard)':  { cap: 62,  maxKw: 170, topSpeed: 201, mass: 1909, Cd: 0.227, A: 2.66 },
      'Long Range RWD':  { cap: 79,  maxKw: 250, topSpeed: 201, mass: 1979, Cd: 0.227, A: 2.66 },
      'Long Range AWD':  { cap: 79,  maxKw: 250, topSpeed: 201, mass: 2003, Cd: 0.227, A: 2.66 },
      'Performance AWD': { cap: 82,  maxKw: 250, topSpeed: 250, mass: 2035, Cd: 0.227, A: 2.66 }
    }
  },
  'Cybertruck': {
    variants: {
      'AWD (Dual Motor)':       { cap: 123, maxKw: 325, topSpeed: 177, mass: 3159, Cd: 0.338, A: 3.82 },
      'Cyberbeast (Tri-Motor)': { cap: 123, maxKw: 325, topSpeed: 209, mass: 3232, Cd: 0.338, A: 3.82 }
    }
  }
};

let currentCar = TESLA_DB['Model S'].variants['Plaid'];

// ═══════════════════════════════════════════════════
// LOCALSTORAGE — model, variant, weight, prot, minSpeed
// ═══════════════════════════════════════════════════
const LS_KEY = 'evrc_v1';

const loadPrefs = () => {
  try { const r = localStorage.getItem(LS_KEY); return r ? JSON.parse(r) : {}; }
  catch(e) { return {}; }
}

const savePrefs = () => {
  try {
    localStorage.setItem(LS_KEY, JSON.stringify({
      model:    elements.modelSelect.value,
      variant:  elements.variantSelect.value,
      weight:   elements.weightSlider.value,
      prot:     elements.protSlider.value,
      minSpeed: elements.minSpeed.value
    }));
  } catch(e) {}
}

const prefs = hasUrlState ? {
  model:    urlParams.get('m')  ?? undefined,
  variant:  urlParams.get('v')  ?? undefined,
  weight:   urlParams.get('wt') ?? undefined,
  prot:     urlParams.get('pt') ?? undefined,
  minSpeed: urlParams.get('ns') ?? undefined
} : loadPrefs();

// ═══════════════════════════════════════════════════
// PHYSICS
// ═══════════════════════════════════════════════════
const RHO = 1.225, G = 9.81, ETA = 0.92, ACC = 800;

const eWh = (vKmh) => {
  const v = vKmh / 3.6;
  const pAero = 0.5 * RHO * currentCar.Cd * currentCar.A * v * v * v;
  const pRoll = currentCar.mass * G * 0.012 * v;
  return ((pAero + pRoll) / ETA + ACC) / v / 3.6;
}

// ═══════════════════════════════════════════════════
// CHARGING CURVES
// ═══════════════════════════════════════════════════
const CURVES = {
  SX:     [[0,80],[3,200],[5,250],[8,250],[33,245],[40,200],[46,155],[50,140],[60,120],[70,90],[80,55],[88,32],[95,18],[100,8]],
  '3Y_LR':[[0,70],[3,180],[5,250],[8,250],[28,248],[35,210],[42,160],[50,130],[60,100],[70,72],[80,45],[88,28],[95,14],[100,6]],
  '3Y_STD':[[0,60],[3,140],[5,170],[15,170],[50,165],[60,150],[70,120],[80,80],[88,45],[95,20],[100,10]],
  CT:     [[0,90],[3,260],[5,325],[8,325],[25,322],[32,280],[40,230],[50,175],[60,130],[70,90],[80,55],[88,32],[95,16],[100,7]]
};

const getCurveKey = (model) => {
  if (model === 'Model S' || model === 'Model X') return 'SX';
  if (model === 'Cybertruck') return 'CT';
  return elements.variantSelect.value.indexOf('Standard') >= 0 ? '3Y_STD' : '3Y_LR';
}

const chargeKw = (socPct, maxKw, key) => {
  const c = CURVES[key] || CURVES.SX;
  for (let i = 0; i < c.length - 1; ++i) {
    if (socPct >= c[i][0] && socPct <= c[i+1][0])
      return Math.min(maxKw, c[i][1] + (socPct - c[i][0]) / (c[i+1][0] - c[i][0]) * (c[i+1][1] - c[i][1]));
  }
  return Math.min(maxKw, 6);
}

// ═══════════════════════════════════════════════════
// MODEL SELECTOR — with localStorage restore
// ═══════════════════════════════════════════════════
/** @type {HTMLSelectElement} */

for(const m of Object.keys(TESLA_DB)) {
  const o = document.createElement('option'); o.value = m; o.textContent = 'Tesla ' + m;
  elements.modelSelect.appendChild(o);
};
if (prefs.model && TESLA_DB[prefs.model]) elements.modelSelect.value = prefs.model;
else elements.modelSelect.value = 'Model S';

const populateVariants = (tryRestoreVariant) => {
  const model = elements.modelSelect.value;
  elements.variantSelect.innerHTML = '';
  Object.keys(TESLA_DB[model].variants).forEach((v) =>{
    const o = document.createElement('option'); o.value = v; o.textContent = v;
    elements.variantSelect.appendChild(o);
  });
  if (tryRestoreVariant && prefs.variant && TESLA_DB[model].variants[prefs.variant])
    elements.variantSelect.value = prefs.variant;
  else if (model === 'Model S')
    elements.variantSelect.value = 'Plaid';
  applyCarDefaults();
}

const applyCarDefaults = () => {
  const model = elements.modelSelect.value, variant = elements.variantSelect.value;
  currentCar = TESLA_DB[model].variants[variant];
  elements.maxSpeed.value = currentCar.topSpeed+"";
  elements.maxChargeKw.value = currentCar.maxKw+"";
  elements.carMass.value = currentCar.mass+"";
  renderModelInfo(model, variant);
  savePrefs();
}

const renderModelInfo = (model, variant) => {
  const c = TESLA_DB[model].variants[variant];
  document.getElementById('modelInfoBar').innerHTML =
    badge('Cap', c.cap+' kWh') + badge('Peak', c.maxKw+' kW') +
    badge('Vmax', c.topSpeed+' km/h') + badge('Mass', c.mass+' kg') +
    badge('Cd', c.Cd.toFixed(3)) + badge('A', c.A.toFixed(2)+' m²');
}

const badge = (lbl, val) =>  '<div class="model-badge"><span class="badge-label">'+lbl+'</span><span class="badge-val">'+val+'</span></div>';

elements.modelSelect.addEventListener('change', () => { populateVariants(false); savePrefs(); encodeUrl(); });
elements.variantSelect.addEventListener('change', () => { applyCarDefaults(); savePrefs(); encodeUrl(); });
populateVariants(true);

// Restore sliders and minSpeed from localStorage (after variant applied, so we don't overwrite maxSpeed)
if (prefs.weight !== undefined) elements.weightSlider.value = prefs.weight;
if (prefs.prot   !== undefined) elements.protSlider.value   = prefs.prot;
if (prefs.minSpeed !== undefined) elements.minSpeed.value   = prefs.minSpeed;

// ═══════════════════════════════════════════════════
// STOPS
// ═══════════════════════════════════════════════════
const stops = [];

// ═══════════════════════════════════════════════════
// URL STATE — encode/decode app state in query params
// ═══════════════════════════════════════════════════
const encodeUrl = () => {
  const p = new URLSearchParams();
  p.set('m',  elements.modelSelect.value);
  p.set('v',  elements.variantSelect.value);
  p.set('sp', elements.startPct.value);
  p.set('td', elements.totalDist.value);
  p.set('ap', elements.arrivalPct.value);
  p.set('xs', elements.maxSpeed.value);
  p.set('ns', elements.minSpeed.value);
  p.set('ck', elements.maxChargeKw.value);
  p.set('cm', elements.carMass.value);
  p.set('wt', elements.weightSlider.value);
  p.set('pt', elements.protSlider.value);
  if (stops.length > 0)
    p.set('st', stops.map(s => `${s.cumDist||0}:${s.detour||0}:${s.maxKw||currentCar.maxKw}`).join(','));
  history.replaceState(null, '', '?' + p.toString());
};

const loadFromUrl = () => {
  if (!hasUrlState) return;
  const g = (k) => urlParams.get(k);
  if (g('sp')) elements.startPct.value    = g('sp');
  if (g('td')) elements.totalDist.value   = g('td');
  if (g('ap')) elements.arrivalPct.value  = g('ap');
  if (g('xs')) elements.maxSpeed.value    = g('xs');
  if (g('ck')) elements.maxChargeKw.value = g('ck');
  if (g('cm')) elements.carMass.value     = g('cm');
  const st = g('st');
  if (st) {
    stops.length = 0;
    st.split(',').forEach(part => {
      const [d, det, kw] = part.split(':').map(Number);
      stops.push({ cumDist: d||0, detour: det||0, maxKw: kw||currentCar.maxKw });
    });
  }
};

const makeInputUnit = (labelText, placeholder, val, unit, onChange) => {
  const wrap = document.createElement('div');
  const lbl = document.createElement('label'); lbl.textContent = labelText;
  const iw = document.createElement('div'); iw.className = 'input-unit-wrap';
  const inp = document.createElement('input'); inp.type = 'number'; inp.step = '1';
  if (val) inp.value = val; inp.placeholder = placeholder;
  const u = document.createElement('span'); u.className = 'input-unit-inline'; u.textContent = unit;
  inp.addEventListener('input', () => { onChange(inp.value); });
  iw.appendChild(inp); iw.appendChild(u);
  wrap.appendChild(lbl); wrap.appendChild(iw);
  return wrap;
}

const renderStops = () => {
  const list = document.getElementById('stopsList'); list.innerHTML = '';
  stops.forEach((s, i) =>{
    const row = document.createElement('div'); row.className = 'stop-row';
    const lbl = document.createElement('span'); lbl.className = 'stop-number'; lbl.textContent = 'STOP '+(i+1);
    row.appendChild(lbl);
    row.appendChild(makeInputUnit('Distance from Origin','km from start', s.cumDist||'','km',(v) => {stops[i].cumDist=parseFloat(v)||0; encodeUrl();}));
    row.appendChild(makeInputUnit('Detour (round-trip)','extra km', s.detour||'','km',(v) => {stops[i].detour=parseFloat(v)||0; encodeUrl();}));

    const kw = document.createElement('div');
    const kl = document.createElement('label'); kl.textContent = 'Max Charge Rate';
    const kiw = document.createElement('div'); kiw.className = 'input-unit-wrap';
    const ki = document.createElement('input'); ki.type='number'; ki.min='1'; ki.max='500'; ki.step='5';
    ki.value = s.maxKw !== undefined ? s.maxKw : currentCar.maxKw;
    const ku = document.createElement('span'); ku.className = 'input-unit-inline'; ku.textContent = 'kW';
    ki.addEventListener('input', () => { stops[i].maxKw = parseFloat(ki.value)||currentCar.maxKw; encodeUrl(); });
    kiw.appendChild(ki); kiw.appendChild(ku); kw.appendChild(kl); kw.appendChild(kiw);
    row.appendChild(kw);

    const btn = document.createElement('button'); btn.className = 'btn-remove'; btn.textContent = '✕';
    btn.addEventListener('click', () => { stops.splice(i,1); renderStops(); });
    row.appendChild(btn);
    list.appendChild(row);
  });
  encodeUrl();
}

const weightLabel = () => {
  const v = parseInt(elements.weightSlider.value, 10);
  const labels = ['Total Trip','Lean Fast','Balanced','Charge & Speed','Drive Fast'];
  const thresholds = [8,25,55,80];let idx = 0;
  for (let t = 0; t < thresholds.length; t++) { if (v > thresholds[t]) idx = t+1; }
  return labels[idx];
}

const protLabel = () => {
  const v = parseInt(elements.protSlider.value, 10);
  return v===0 ? 'None' : v===100 ? 'Max (10–70%)' : (v*0.10).toFixed(0)+'–'+(100-v*0.30).toFixed(0)+'%';
}

// ═══════════════════════════════════════════════════
// CALCULATE
// ═══════════════════════════════════════════════════
const worker = new Worker('/worker.js');

const calculate = () => {
  const model = elements.modelSelect.value, variant = elements.variantSelect.value;
  const db = TESLA_DB[model].variants[variant];
  currentCar = {cap:db.cap, Cd:db.Cd, A:db.A,
    mass: parseFloat(elements.carMass.value)||db.mass,
    maxKw: parseFloat(elements.maxChargeKw.value)||db.maxKw,
    topSpeed: db.topSpeed};
  const cap = currentCar.cap;
  const startPct  = parseFloat(elements.startPct.value);
  const totalDist = parseFloat(elements.totalDist.value);
  const arrPct    = parseFloat(elements.arrivalPct.value);
  const maxV      = parseFloat(elements.maxSpeed.value);
  const minV      = parseFloat(elements.minSpeed.value);
  const w         = parseInt(elements.weightSlider.value,10)/100;
  const maxKw     = parseFloat(elements.maxChargeKw.value)||currentCar.maxKw;
  const prot      = parseInt(elements.protSlider.value,10)/100;
  const key       = getCurveKey(model);
  const startKwh  = startPct/100*cap, arrKwh = arrPct/100*cap;

  if (!startPct||startPct<=0||startPct>100) {alert('Starting battery must be between 1–100%.');return;}
  if (!totalDist||totalDist<=0) {alert('Enter a valid total distance.');return;}
  if (arrPct<0||arrPct>100) {alert('Arrival battery must be between 0–100%.');return;}
  if (minV>=maxV) {alert('Min speed must be less than max speed.');return;}

  const validStops = stops
    .map((s,i) => ({cumDist:s.cumDist||0,detour:s.detour||0,origIdx:i,maxKw:s.maxKw}))
    .filter((s) => s.cumDist>0&&s.cumDist<totalDist)
    .sort((a,b) => a.cumDist-b.cumDist);

  if (arrKwh > startKwh && validStops.length === 0) {alert('Arrival battery cannot exceed starting battery with no charging stops.');return;}

  const btn = /** @type {HTMLButtonElement} */(document.getElementById('btnCalculate'));
  btn.textContent = 'CALCULATING…'; btn.disabled = true;

  worker.onmessage = ({ data: result }) => {
    btn.textContent = 'CALCULATE IDEAL ROUTE'; btn.disabled = false;
    const warnEl = document.getElementById('warningBox');
    if (!result) {
      warnEl.textContent = '⚠ No feasible route found. Check starting energy or add charging stops.';
      warnEl.style.display = 'block';
      document.getElementById('results').style.display = 'block';
      document.getElementById('summaryPanel').style.display = 'none';
      document.getElementById('segPanel').style.display = 'none';
      document.getElementById('physicsNote').textContent = '';
    } else {
      warnEl.style.display = 'none';
      displayResults(result, validStops, startKwh, arrKwh, totalDist, startPct, arrPct, key);
    }
  };

  worker.onerror = (e) => {
    btn.textContent = 'CALCULATE IDEAL ROUTE'; btn.disabled = false;
    alert('Calculation error: ' + e.message);
  };

  worker.postMessage({ currentCar, startKwh, totalDist, arrKwh, validStops, minV, maxV, w, maxKw, key, protLo: prot*0.10, protHi: 1.0-prot*0.30 });
}

// ═══════════════════════════════════════════════════
// DISPLAY HELPERS
// ═══════════════════════════════════════════════════
const fmt =(n,d)=>(+n).toFixed(d===undefined?1:d);
const fmtPct = (kwh)=> fmt(kwh/currentCar.cap*100,0)+'%';
const fmtTime=(h)=>{
  if(!isFinite(h)||h<0)return'—';
  const hrs=Math.floor(h),mins=Math.round((h-hrs)*60);
  if(hrs===0)return mins+'m'; if(mins===0)return hrs+'h';
  return hrs+'h '+mins+'m';
}
const metric=(val,key)=>'<div class="metric"><div class="metric-val">'+val+'</div><div class="metric-key">'+key+'</div></div>';

const chargeSvg = (startKwh, endKwh, maxKw, key) => {
  let soc=startKwh/currentCar.cap*100;const tgt=endKwh/currentCar.cap*100, data=[];let t=0;
  while(soc<tgt-0.01&&t<300){
    data.push({t:t,kw:chargeKw(soc,maxKw,key)});
    soc=Math.min(tgt,soc+chargeKw(soc,maxKw,key)*(0.3/60)/currentCar.cap*100);
    t+=0.3;
  }
  if(data.length<2)return'';
  const maxT=data[data.length-1].t||1, pk=Math.round(maxKw), W=280, H=40;
  const pts=data.map((d) => (d.t/maxT*W).toFixed(1)+','+(H-d.kw/(pk*1.05)*H).toFixed(1)).join(' ');
  return'<svg viewBox="0 0 '+W+' '+(H+14)+'" style="width:100%;height:54px;display:block;margin-top:10px">'
    +'<polyline points="'+pts+'" fill="none" stroke="rgba(64,255,184,0.65)" stroke-width="1.5" stroke-linejoin="round"/>'
    +'<line x1="0" y1="'+H+'" x2="'+W+'" y2="'+H+'" stroke="rgba(255,255,255,0.05)" stroke-width="1"/>'
    +'<text x="2" y="'+(H+12)+'" font-family="JetBrains Mono" font-size="8" fill="rgba(255,255,255,0.22)">0 min</text>'
    +'<text x="'+W+'" y="'+(H+12)+'" font-family="JetBrains Mono" font-size="8" fill="rgba(255,255,255,0.22)" text-anchor="end">'+fmt(maxT,0)+' min</text>'
    +'<text x="'+W+'" y="10" font-family="JetBrains Mono" font-size="8" fill="rgba(64,255,184,0.35)" text-anchor="end">'+pk+' kW peak</text>'
    +'</svg>';
}

const displayResults = (result, allStops, startKwh, arrKwh, totalDist, startPct, arrPct, key) => {
  document.getElementById('results').style.display = 'block';
  document.getElementById('summaryPanel').style.display = 'block';
  document.getElementById('segPanel').style.display = 'block';

  const stat = (val,lbl)=>'<div class="stat-box"><div class="stat-value">'+val+'</div><div class="stat-label">'+lbl+'</div></div>';
  document.getElementById('bigStats').innerHTML =
    stat(fmtTime(result.totalTimeH),'Total Time')+stat(fmtTime(result.driveTimeH),'Drive Time')+
    stat(fmtTime(result.chargeTimeH),'Charge Time')+
    stat(fmtPct(result.arrivalKwh),'Arrival SoC')+
    stat(result.usedStops.length,'Stops Used')+stat(result.skippedStops.length,'Stops Skipped');

  const notice = document.getElementById('skippedNotice'), n = allStops.length;
  if(n===0){notice.innerHTML='No stops configured — driving straight through.';}
  else if(result.skippedStops.length===0){notice.innerHTML='<span class="used">All '+n+' stop'+(n>1?'s':'')+' used.</span> Optimizer evaluated '+Math.pow(2,n)+' combinations.';}
  else{
    notice.innerHTML='<span class="hl">Skipped: '+result.skippedStops.map((i) => 'Stop '+(i+1)+' ('+allStops[i].cumDist+'km)').join(', ')+'</span><br>'
      +'<span class="used">Used: '+(result.usedStops.length>0?result.usedStops.map((i) => 'Stop '+(i+1)).join(', '):'—')+'</span><br>'
      +'Evaluated all '+Math.pow(2,n)+' combinations.';
  }

  const list = document.getElementById('segmentList'); list.innerHTML='';
  const addSeg = (html)=>{const d=document.createElement('div');d.className='segment';d.innerHTML=html;list.appendChild(d);}

  // Origin dot
  addSeg('<div class="seg-timeline"><div class="seg-dot"></div><div class="seg-line"></div></div>'
    +'<div class="seg-content"><div class="seg-card drive-card" style="padding:12px 16px">'
    +'<div class="seg-title" style="margin:0"><span>🚀 Origin</span>'
    +'<span class="seg-badge badge-drive">'+fmt(startKwh,1)+' kWh · '+fmtPct(startKwh)+' SoC</span>'
    +'</div></div></div>');

  result.segments.forEach((seg,i) => {
    const isLast = i === result.segments.length-1, line = isLast?'':'<div class="seg-line"></div>';
    if(seg.type==='drive'){
      const sS=seg.startKwh/currentCar.cap*100, sE=seg.endKwh/currentCar.cap*100;
      const col=sE<4?'var(--red)':sE<12?'var(--orange)':'var(--accent)';
      const sc = (p)=> p<4?'#ff4444':p<12?'#ff9d3a':p<50?'#e8ff40':'#40ffb8';
      addSeg('<div class="seg-timeline"><div class="seg-dot '+(seg.isFinal?'end':'')+'"></div>'+line+'</div>'
        +'<div class="seg-content"><div class="seg-card drive-card">'
        +'<div class="seg-title"><span>'+(seg.isFinal?'🏁':'🛣️')+' '+seg.label+'</span><span class="seg-badge badge-drive">DRIVE</span></div>'
        +'<div class="seg-metrics">'
        +metric(fmt(seg.speed,0)+' km/h','Optimal Speed')+metric(fmt(seg.dist,1)+' km','Distance')
        +metric(fmtTime(seg.timeH),'Travel Time')+metric(fmt(eWh(seg.speed),0)+' Wh/km','Efficiency')
        +metric(fmt(seg.usedKwh,2)+' kWh','Energy Used')
        +'<div class="metric"><div class="metric-val" style="color:'+col+'">'+fmt(seg.endKwh,1)+' kWh</div><div class="metric-key">Arrive With</div></div>'
        +'</div>'
        +'<div class="soc-track"><div class="soc-fill" style="margin-left:'+fmt(sE,1)+'%;width:'+fmt(Math.max(0,sS-sE),1)+'%;background:linear-gradient(90deg,'+sc(sE)+','+sc(sS)+')"></div></div>'
        +'<div class="soc-labels"><span>'+fmt(sE,0)+'% end</span><span>'+fmt(sS,0)+'% start</span></div>'
        +'</div></div>');
    } else {
      const avgKw = seg.energyAdded>0.01&&seg.chargingMinutes>0 ? fmt(seg.energyAdded/(seg.chargingMinutes/60),0) : '—';
      const detHtml = seg.detour>0
        ?'<div class="seg-card detour-card"><div class="seg-title" style="margin-bottom:6px"><span>🔄 Detour</span><span class="seg-badge badge-detour">+'+fmt(seg.detour,1)+' km</span></div><div class="seg-metrics">'+metric(fmt(seg.detourKwh,2)+' kWh','Detour Cost')+'</div></div>'
        :'';
      addSeg('<div class="seg-timeline"><div class="seg-dot charge"></div>'+line+'</div>'
        +'<div class="seg-content"><div class="seg-card charge-card">'
        +'<div class="seg-title"><span>⚡ '+seg.label+'</span><span class="seg-badge badge-charge">CHARGE</span></div>'
        +'<div class="seg-metrics">'
        +metric(fmtPct(seg.startKwh)+' → '+fmtPct(seg.endKwh),'SoC Range')
        +metric(fmt(seg.startKwh,1)+' → '+fmt(seg.endKwh,1)+' kWh','kWh')
        +metric('+'+fmt(seg.energyAdded,1)+' kWh','Added')
        +metric(fmt(seg.chargingMinutes,0)+' min','Charge Time')
        +metric(avgKw+' kW','Avg Power')
        +'</div>'
        +chargeSvg(seg.startKwh, seg.endKwh, seg.maxKwUsed!==undefined?seg.maxKwUsed:currentCar.maxKw, key)
        +'</div>'+detHtml+'</div>');
    }
  });

  // Destination dot
  const fKwh = result.segments.length>0?result.segments[result.segments.length-1].endKwh:result.arrivalKwh;
  addSeg('<div class="seg-timeline"><div class="seg-dot end"></div></div>'
    +'<div class="seg-content"><div class="seg-card" style="border-left:3px solid var(--text2);padding:12px 16px">'
    +'<div class="seg-title" style="margin:0"><span>🏁 Destination</span>'
    +'<span class="seg-badge" style="background:rgba(138,148,160,0.1);color:var(--text2)">'+fmt(fKwh,1)+' kWh · '+fmtPct(fKwh)+' SoC</span>'
    +'</div></div></div>');

  const car = currentCar;
  document.getElementById('physicsNote').textContent =
    'Physics: P=(½ρCdAv³+mgCᵣᵣv)/η  ·  '+elements.modelSelect.value+' '+elements.variantSelect.value
    +' · Cd='+car.Cd+' A='+car.A+'m² m='+car.mass+'kg  ·  Cᵣᵣ=0.012 η=92% acc=800W'
    +'  ·  Peak '+car.maxKw+' kW  ·  All '+Math.pow(2,Math.min(allStops.length,12))+' combos evaluated';

  lastResult=result; lastStops=allStops;
  lastInputs={model:elements.modelSelect.value,variant:elements.variantSelect.value,startPct:startPct,
    totalDist:totalDist,arrPct:arrPct,
    maxV:parseFloat(elements.maxSpeed.value),
    minV:parseFloat(elements.minSpeed.value),
    maxKw:parseFloat(elements.maxChargeKw.value)||car.maxKw,
    weightLabel:weightLabel(),
    protLabel:protLabel(),key:key};
  if(localStorage.getItem('admin'))document.getElementById('exportSection').style.display='block';
  document.getElementById('exportText').style.display='none';
  document.getElementById('copyConfirm').style.display='none';
  document.getElementById('results').scrollIntoView({behavior:'smooth',block:'start'});
}

// ═══════════════════════════════════════════════════
// WIRE UP EVENTS
// ═══════════════════════════════════════════════════
elements.weightSlider.addEventListener('input', () => { savePrefs(); encodeUrl(); });
elements.protSlider.addEventListener('input',  () => { savePrefs(); encodeUrl(); });
elements.minSpeed.addEventListener('input',    () => { savePrefs(); encodeUrl(); });
['startPct','totalDist','arrivalPct','maxSpeed','maxChargeKw','carMass'].forEach(id => {
  elements[id].addEventListener('input', encodeUrl);
});
document.getElementById('btnAddStop').addEventListener('click',  () => { stops.push({cumDist:0,detour:0,maxKw:parseFloat(elements.maxChargeKw.value)||currentCar.maxKw}); renderStops(); });
document.getElementById('btnCalculate').addEventListener('click', calculate);

// ═══════════════════════════════════════════════════
// EXPORT
// ═══════════════════════════════════════════════════
let lastResult=null, lastStops=[], lastInputs={};

const generateMarkdown = (result,allStops,inp) => {
  const car=TESLA_DB[inp.model].variants[inp.variant], lines=[];
  lines.push('# EV Route Analysis — Tesla '+inp.model+' '+inp.variant);
  lines.push('\n## Vehicle\n| | |\n|---|---|');
  lines.push('| Model | Tesla '+inp.model+' — '+inp.variant+' |');
  lines.push('| Battery | '+car.cap+' kWh |\n| Peak Charge | '+car.maxKw+' kW |\n| Top Speed | '+car.topSpeed+' km/h |');
  lines.push('\n## Inputs\n| Parameter | Value |\n|---|---|');
  lines.push('| Starting Battery | '+inp.startPct+'% ('+fmt(inp.startPct/100*car.cap,1)+' kWh) |');
  lines.push('| Total Distance | '+inp.totalDist+' km |');
  lines.push('| Desired Arrival | '+inp.arrPct+'% ('+fmt(inp.arrPct/100*car.cap,1)+' kWh) |');
  lines.push('| Max Speed | '+inp.maxV+' km/h |\n| Min Speed | '+inp.minV+' km/h |');
  lines.push('| Optimization | '+inp.weightLabel+' |\n| Battery Protection | '+inp.protLabel+' |');
  if(allStops.length>0){
    lines.push('\n## Configured Stops\n| Stop | Distance | Detour | Used? |\n|---|---|---|---|');
    allStops.forEach((s,i) => {
      lines.push('| Stop '+(i+1)+' | '+s.cumDist+' km | '+(s.detour||0)+' km | '+(result.usedStops.indexOf(i)>=0?'✅':'⏭')+' |');
    });
  }
  lines.push('\n## Summary\n| Metric | Value |\n|---|---|');
  lines.push('| Total Time | '+fmtTime(result.totalTimeH)+' |\n| Drive Time | '+fmtTime(result.driveTimeH)+' |');
  lines.push('| Charge Time | '+fmtTime(result.chargeTimeH)+' |');
  lines.push('| Arrival SoC | '+fmtPct(result.arrivalKwh)+' ('+fmt(result.arrivalKwh,1)+' kWh) |');
  lines.push('\n## Segment Breakdown');
  result.segments.forEach((seg) => {
    if(seg.type==='drive'){
      lines.push('\n### '+(seg.isFinal?'🏁':'🛣️')+' '+seg.label+'\n| | |\n|---|---|');
      lines.push('| Speed | '+fmt(seg.speed,0)+' km/h |\n| Distance | '+fmt(seg.dist,1)+' km |');
      lines.push('| Time | '+fmtTime(seg.timeH)+'|\n| Efficiency | '+fmt(eWh(seg.speed),0)+' Wh/km |');
      lines.push('| Energy Used | '+fmt(seg.usedKwh,2)+' kWh |');
      lines.push('| Start SoC | '+fmtPct(seg.startKwh)+' ('+fmt(seg.startKwh,1)+' kWh) |');
      lines.push('| Arrive With | '+fmtPct(seg.endKwh)+' ('+fmt(seg.endKwh,1)+' kWh) |');
    } else {
      lines.push('\n### ⚡ '+seg.label+'\n| | |\n|---|---|');
      lines.push('| Charge From | '+fmtPct(seg.startKwh)+' ('+fmt(seg.startKwh,1)+' kWh) |');
      lines.push('| Charge To | '+fmtPct(seg.endKwh)+' ('+fmt(seg.endKwh,1)+' kWh) |');
      lines.push('| Added | +'+fmt(seg.energyAdded,1)+' kWh |\n| Charge Time | '+fmt(seg.chargingMinutes,0)+' min |');
      const avg=seg.energyAdded>0.01&&seg.chargingMinutes>0?fmt(seg.energyAdded/(seg.chargingMinutes/60),0)+' kW':'—';
      lines.push('| Avg Power | '+avg+' |');
      if(seg.detour>0) lines.push('| Detour | +'+fmt(seg.detour,1)+' km ('+fmt(seg.detourKwh,2)+' kWh) |');
    }
  });
  lines.push('\n---\n*Physics: P=(½ρCdAv³+mgCᵣᵣv)/η · '+inp.model+' '+inp.variant+' · Cd='+car.Cd+' A='+car.A+'m² m='+car.mass+'kg · Peak '+car.maxKw+'kW · All '+Math.pow(2,Math.min(allStops.length,12))+' combos evaluated*');
  return lines.join('\n');
}

document.getElementById('btnExport').addEventListener('click', () => {
  if(!lastResult)return;
  const md=generateMarkdown(lastResult,lastStops,lastInputs);
  const ta=/**@type {HTMLTextAreaElement}*/(document.getElementById('exportText')); ta.value=md; ta.style.display='block';
  const conf=document.getElementById('copyConfirm');
  if(navigator.clipboard&&navigator.clipboard.writeText){
    navigator.clipboard.writeText(md).then(() => {conf.style.display='block';setTimeout(() => {conf.style.display='none';},3000);});
  } else {ta.select();document.execCommand('copy');conf.style.display='block';setTimeout(() => {conf.style.display='none';},3000);}
});

// Init
if (hasUrlState) loadFromUrl();
renderStops();
