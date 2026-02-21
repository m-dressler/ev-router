// @ts-check
// ═══════════════════════════════════════════════════
// PHYSICS
// ═══════════════════════════════════════════════════
const RHO = 1.225, G = 9.81, ETA = 0.92, ACC = 800;

/** @type {{cap:number,Cd:number,A:number,mass:number,maxKw:number,topSpeed:number}} */
let currentCar;

const eWh = (vKmh) => {
  const v = vKmh / 3.6;
  const pAero = 0.5 * RHO * currentCar.Cd * currentCar.A * v * v * v;
  const pRoll = currentCar.mass * G * 0.012 * v;
  return ((pAero + pRoll) / ETA + ACC) / v / 3.6;
}

const driveKwh = (distKm, vKmh) => { return eWh(vKmh) * distKm / 1000; }

const optSpeed = (budgetKwh, distKm, minV, maxV) => {
  const tgt = budgetKwh * 1000 / distKm;
  if (eWh(minV) >= tgt) return minV;
  if (eWh(maxV) <= tgt) return maxV;
  let lo = minV, hi = maxV;
  for (let i = 0; i < 80; ++i) {
    const mid = (lo + hi) / 2;
    eWh(mid) < tgt ? lo = mid : hi = mid;
  }
  return (lo + hi) / 2;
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

const chargeKw = (socPct, maxKw, key) => {
  const c = CURVES[key] || CURVES.SX;
  for (let i = 0; i < c.length - 1; ++i) {
    if (socPct >= c[i][0] && socPct <= c[i+1][0])
      return Math.min(maxKw, c[i][1] + (socPct - c[i][0]) / (c[i+1][0] - c[i][0]) * (c[i+1][1] - c[i][1]));
  }
  return Math.min(maxKw, 6);
}

const simCharge = (startKwh, targetKwh, maxKw, key) => {
  if (targetKwh <= startKwh + 0.001) return 0;
  let cap = currentCar.cap, soc = startKwh/cap*100, tgt = Math.min(targetKwh/cap*100, 99.5), t = 0, dt = 0.2;
  while (soc < tgt - 0.01 && t < 900) {
    soc = Math.min(tgt, soc + chargeKw(soc, maxKw, key) * (dt/60) / cap * 100);
    t += dt;
  }
  return t;
}

// ═══════════════════════════════════════════════════
// OPTIMIZER
// ═══════════════════════════════════════════════════
const bestTarget = (arrKwh, detKwh, gapDist, leaveArr, minV, maxV, w, maxKw, key, protHi, protArrKwh) => {
  const cap = currentCar.cap;
  const ceil = cap * (protHi !== undefined ? protHi : 0.95), floor = protArrKwh || 0;
  const minNeed = leaveArr + detKwh + driveKwh(gapDist, minV);
  const pLow = Math.max(arrKwh, floor + detKwh + driveKwh(gapDist, minV));
  const pHigh = Math.min(cap*0.95, Math.max(pLow, ceil));
  let low, high;
  if (pLow <= pHigh && minNeed <= pHigh) {
    low = Math.max(arrKwh, Math.min(pHigh, minNeed)); high = pHigh;
  } else {
    const tm = (ceil > 0 || floor > 0) ? ceil/(ceil+floor) : 0.875, ex = minNeed - pHigh;
    low = Math.max(arrKwh, (floor - ex*(1-tm)) + detKwh + driveKwh(gapDist, minV));
    high = Math.min(cap*0.95, Math.max(low, ceil + ex*tm));
  }
  if (low >= cap*0.99) return cap*0.99;
  if (high <= low + 0.1) return low;
  let best = low;
  let bScore = Infinity;
  for (let i = 0; i <= 120; ++i) {
    const tgt = low + (high-low)*i/120;
    const cm = simCharge(arrKwh, tgt, maxKw, key);
    const spd = optSpeed(Math.max(0.001, tgt-detKwh-leaveArr), gapDist, minV, maxV);
    const score = (1-w)*(cm + gapDist/spd*60) + w*(gapDist/spd*60);
    if (score < bScore) { bScore = score; best = tgt; }
  }
  return best;
}

const simRoute = (startKwh, totalDist, arrKwh, allStops, mask, minV, maxV, w, maxKw, key, protLo, protHi) => {
  const used = allStops.filter((_,i) => mask&(1<<i));
  const gaps = [];let prev = 0;
  for (let si = 0; si < used.length; ++si) {
    gaps.push({dist:used[si].cumDist-prev,detour:used[si].detour,stopIdx:used[si].origIdx,stopMaxKw:used[si].maxKw});
    prev = used[si].cumDist;
  }
  gaps.push({dist:totalDist-prev,detour:0,stopIdx:-1,toFinal:true});
  for (let gi = 0; gi < gaps.length; ++gi) { if (gaps[gi].dist <= 0) return {feasible:false}; }
  const cap = currentCar.cap;let soc = startKwh;let totH = 0;let drvH = 0;
  let chgH = 0;let segs = [];
  for (let g = 0; g < gaps.length; ++g) {
    const gap = gaps[g], last = !!gap.toFinal;
    if (g > 0) {
      const dk = gap.detour > 0 ? driveKwh(gap.detour, Math.min(120,maxV)) : 0;
      const la = last ? arrKwh : 0;
      const sk = gaps[g-1].stopMaxKw !== undefined ? gaps[g-1].stopMaxKw : maxKw;
      const tgt = bestTarget(soc, dk, gap.dist, la, minV, maxV, w, sk, key, protHi, cap*(protLo||0));
      if (tgt < (la+dk+driveKwh(gap.dist,minV))-0.1 && soc < (la+dk+driveKwh(gap.dist,minV))-0.1) return {feasible:false};
      const cm = simCharge(soc, tgt, sk, key);
      chgH += cm/60; totH += cm/60;
      segs.push({type:'charge',stopIdx:gaps[g-1].stopIdx,detour:gap.detour,detourKwh:dk,
        startKwh:soc,endKwh:tgt,energyAdded:tgt-soc,chargingMinutes:cm,maxKwUsed:sk,
        label:'Charging Stop '+(gaps[g-1].stopIdx+1)});
      soc = tgt - dk;
      if (soc < 0) return {feasible:false};
    }
    const pf = last ? arrKwh : cap*(protLo||0);
    if (soc - driveKwh(gap.dist,minV) < (last?arrKwh:0)-0.01) return {feasible:false};
    const spd = soc-driveKwh(gap.dist,minV) >= pf-0.01 ? optSpeed(soc-pf,gap.dist,minV,maxV) : minV;
    const uk = driveKwh(gap.dist,spd), tH = gap.dist/spd;
    drvH += tH; totH += tH;
    segs.push({type:'drive',dist:gap.dist,speed:spd,usedKwh:uk,timeH:tH,
      startKwh:soc,endKwh:Math.max(0,soc-uk),isFinal:last,
      label:last?'Drive to Destination':'Drive to Stop '+(gap.stopIdx+1)});
    soc = Math.max(0, soc-uk);
  }
  return {feasible:true,totalTimeH:totH,driveTimeH:drvH,chargeTimeH:chgH,arrivalKwh:soc,
    usedStops:used.map((wp) => wp.origIdx),
    skippedStops:allStops.map((_,i) => i).filter((i) => !(mask&(1<<i))),
    segments:segs};
}

const optimize = (startKwh, totalDist, arrKwh, allStops, minV, maxV, w, maxKw, key, protLo, protHi) => {
  const n = Math.min(allStops.length,12);let best = null;let bs = Infinity;
  for (let mask = 0; mask < (1<<n); mask++) {
    const r = simRoute(startKwh,totalDist,arrKwh,allStops,mask,minV,maxV,w,maxKw,key,protLo,protHi);
    if (!r.feasible) continue;
    const s = (1-w)*r.totalTimeH + w*r.driveTimeH;
    if (s < bs) { bs = s; best = r; best.mask = mask; }
  }
  return best;
}

self.onmessage = ({ data }) => {
  currentCar = data.currentCar;
  self.postMessage(optimize(data.startKwh, data.totalDist, data.arrKwh, data.validStops, data.minV, data.maxV, data.w, data.maxKw, data.key, data.protLo, data.protHi));
};
