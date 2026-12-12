import { enhanceDetails } from './disclosure.js';
import { castStore } from '../app/cast-store.js';
import { renderPlate } from './casting-view.js';
import { coinLog, syncCastingQuestion, hasNewCastingDraft } from './dom.js';
import { logCastEvent } from '../storage/cast-log.js';
import { createCoinWorld } from '../core/physics.js';
import { advanceCastCoinWorld } from '../core/physical-settlement.js';


function commitPhysicsCast(lines, { clearQuestionOnCommit = false, fromReading = false } = {}){
  if (!fromReading) syncCastingQuestion();
  if (clearQuestionOnCommit && !hasNewCastingDraft(castStore.question)) {
    const question = document.getElementById('questionInput');
    question.value = ''; question.dispatchEvent(new Event('input'));
  }
  renderPlate(lines,'physics');logCastEvent();
  coinLog.textContent=lines.map((l,i)=>`${['初','二','三','四','五','上'][i]}爻 ${l.coins.join('')} · ${l.sum}`).join(' ｜ ');
  return castStore.legacy;
}


// The initiating click's coordinates and timestamp supply initial conditions;
// no random result is selected. Simulation yields between fixed-step batches.
function castInputFromEvent(event){
  const t=(event?.timeStamp ?? performance.now())/1000;
  return {duration:t%10,distance:Math.hypot(event?.clientX||0,event?.clientY||0)%450,
    vx:((event?.clientX||0)%600)-300,vy:((event?.clientY||0)%600)-300};
}

async function solveBackgroundCast(input, onProgress, signal){
  const lines=[];
  for(let round=0;round<6;round++){
    onProgress?.(round,6);
    let line=null;
    for(let attempt=0;attempt<4&&!line;attempt++){
      const sim=createCoinWorld({...input,duration:input.duration+attempt*.413},round);
      let result=null;
      while(!result){
        signal?.throwIfAborted();
        const deadline = performance.now() + 8;
        do { result=advanceCastCoinWorld(sim); } while (!result && performance.now() < deadline);
        await new Promise(resolve=>setTimeout(resolve,0));
      }
      line=result.line||null;
    }
    if(!line) throw new Error('铜钱未能稳定落下，本次未扣次数，请重新点击起卦');
    lines.push(line);
  }
  signal?.throwIfAborted();
  onProgress?.(6,6);
  return lines;
}

async function performBackgroundCast(input, onProgress){
  return commitPhysicsCast(await solveBackgroundCast(input, onProgress), {fromReading:true});
}

function focusCastSummary(){
  if (document.querySelector('dialog[open]')) return;
  queueMicrotask(()=>{
    const summary=document.getElementById('castSummary');
    summary.focus({preventScroll:true});
    summary.scrollIntoView({block:'start',behavior:'instant'});
  });
}

function bindCastDismissal(stage, cancel){
  const listeners = new AbortController();
  const { signal } = listeners;
  stage.querySelector('.physics-close').addEventListener('click', cancel, {signal});
  window.addEventListener('pagehide', cancel, {once:true, signal});
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !event.defaultPrevented && !document.querySelector('dialog[open], .select-menu')) {
      event.preventDefault();
      cancel();
    }
  }, {signal});
  return () => listeners.abort();
}

async function performQuickCast(options, startEvent){
  const stage = document.createElement('section');
  stage.className = 'physics-dialog physics-inline physics-quick';
  stage.setAttribute('aria-labelledby', 'quickCastTitle');
  stage.innerHTML = `<div class="physics-quick-copy stagger-in" style="--d:0"><h3 id="quickCastTitle">正在一键摇卦</h3>
    <p class="physics-quick-progress" role="status">已落定 00 / 06</p></div>
    <button type="button" class="physics-close">取消</button>
    <div class="physics-quick-track stagger-in" style="--d:1" aria-hidden="true"><i></i></div>`;
  document.querySelector('.question-composer').before(stage);
  stage.scrollIntoView({block:'nearest',behavior:'instant'});
  stage.querySelector('.physics-close').focus({preventScroll:true});

  const controller = new AbortController();
  const { signal } = controller;
  const progress = stage.querySelector('.physics-quick-progress');
  const track = stage.querySelector('.physics-quick-track');
  let finishIntro;
  const intro = new Promise(resolve => { finishIntro = resolve; });
  const timer = setTimeout(finishIntro, 600);
  const unbind = bindCastDismissal(stage, () => {
    controller.abort(new DOMException('已取消本卦，未扣除摇卦次数', 'AbortError'));
    finishIntro();
  });
  try {
    const input = castInputFromEvent(startEvent);
    const lines = await solveBackgroundCast(input, (done, total) => {
      progress.textContent = `已落定 ${String(done).padStart(2,'0')} / 06`;
      track.style.setProperty('--settled', `${done / total * 100}%`);
    }, signal);
    await intro;
    signal.throwIfAborted();
    const data = commitPhysicsCast(lines, options);
    focusCastSummary();
    return data;
  } catch (error) {
    requestAnimationFrame(()=>{
      const trigger = document.getElementById('castBtn');
      if (trigger.getClientRects().length && !document.querySelector('dialog[open]')) trigger.focus({preventScroll:true});
    });
    throw error;
  } finally {
    clearTimeout(timer);
    unbind();
    stage.remove();
  }
}

const coinArtwork = `
  <linearGradient id="coin-bronze" x2=".82" y2="1"><stop stop-color="#ac9671"/><stop offset=".43" stop-color="#766249"/><stop offset=".73" stop-color="#655642"/><stop offset="1" stop-color="#8b7353"/></linearGradient>
  <linearGradient id="coin-bronze-back" x2=".82" y2="1"><stop stop-color="#907958"/><stop offset=".62" stop-color="#574a39"/><stop offset="1" stop-color="#786449"/></linearGradient>
  <linearGradient id="coin-bevel" x2=".26" y2="1"><stop stop-color="#d4bc90"/><stop offset=".45" stop-color="#9e825e"/><stop offset="1" stop-color="#524231"/></linearGradient>
  <path id="coin-flan" fill-rule="evenodd" d="M27.7 0A27.7 27.7 0 1 0-27.7 0a27.7 27.7 0 1 0 55.4 0ZM-6-6H6V6H-6Z"/>
  <g id="coin-rim" fill="none">
    <circle r="26.65" stroke="url(#coin-bevel)" stroke-width="1.8"/>
    <circle r="24.45" stroke="#473b2d" stroke-opacity=".72" stroke-width=".7"/>
    <circle r="23.85" stroke="#c5a778" stroke-opacity=".37" stroke-width=".48"/>
    <path d="M-7.25 7.25V-7.25H7.25" stroke="#bf9f75" stroke-width="1.6"/>
    <path d="M-7.25 7.25H7.25V-7.25" stroke="#483728" stroke-width="1.6"/>
    <path d="M-23-7l4 1m-2-8 2-1m4-4 2 2m13-6 3 .5m10 4 4 2m4 5 1 4m-1 12-3 1m-4 7-3 2m-5 2-3 .2m-8 0-4-1m-6-2-2-3m-5-6-1-3m12 7 2-1m20-15 1 3" stroke="#d0ad7c" stroke-opacity=".27" stroke-width=".8" stroke-linecap="round"/>
    <path d="M-19-4l2 1m-3 10 2 3m-4-18 1-2m7-8 3-.5m10-4 3 1m8 3 2 2m8 6 1 2m-1 15-4 1m-4 7-2 1m-9 3-4-1m-12-7 2 .5" stroke="#302c25" stroke-opacity=".44" stroke-width="1.1" stroke-linecap="round"/>
  </g>
  <g id="coin-lettering" font-family="KaiTi,STKaiti,'Noto Serif SC',serif" font-size="11" font-weight="600" text-anchor="middle"><text y="-11">乾</text><text y="21">隆</text><text x="16" y="4">通</text><text x="-16" y="4">寶</text></g>
  <g id="coin-front-art">
    <use href="#coin-flan" fill="url(#coin-bronze)"/><use href="#coin-rim"/>
    <use href="#coin-lettering" fill="#3e3024" transform="translate(.45 .65)"/><use href="#coin-lettering" fill="#c7ac82"/>
  </g>
  <g id="coin-back-art">
    <use href="#coin-flan" fill="url(#coin-bronze-back)"/><use href="#coin-rim"/>
    <path d="M-16-10q-4 9 0 20m4-15-2 5 2 5m28-15q4 9 0 20m-4-15 2 5-2 5M-5-15l5-3 5 3M-5 15l5 3 5-3" fill="none" stroke="#b39972" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"/>
  </g>`;

function physicsCoinSvg(id){
  return `<g class="physics-coin" data-coin="${id}"><title>字面记二，背面记三</title>
    <use class="coin-edge" href="#coin-flan" fill="#594636" stroke="#47392c" stroke-width=".85" vector-effect="non-scaling-stroke"/>
    <use class="coin-edge-mid" href="#coin-flan" fill="#634f3d" stroke="#594636" stroke-width="1.2" vector-effect="non-scaling-stroke"/>
    <g class="coin-face"><use class="coin-inscription" href="#coin-front-art"/><use class="coin-reverse" href="#coin-back-art" style="display:none"/></g></g>`;
}


function performCast(options = {}, startEvent = null){
  return new Promise((resolve,reject)=>{
    const labels=['初爻','二爻','三爻','四爻','五爻','上爻'];
    const auto=document.getElementById('castPace').value==='all';
    const motionPreference = window.matchMedia('(prefers-reduced-motion: reduce)');
    const dialog=document.createElement('section');dialog.className='physics-dialog physics-inline';
    dialog.setAttribute('aria-labelledby','physics-title');dialog.setAttribute('aria-describedby','physics-description');
    dialog.innerHTML=`<header class="physics-header stagger-in" style="--d:0"><h3 id="physics-title">三钱起卦</h3><button type="button" class="physics-close" aria-label="收起投掷区"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg></button></header>
    <p class="physics-question" hidden></p>
    <details class="physics-review" hidden><summary>六爻已成 · 查看投掷记录</summary></details>
    <div class="physics-body"><section class="physics-table stagger-in" style="--d:1"><div class="physics-table-top"><span><i></i> 三钱起卦</span><span>${auto?'逐爻慢摇':'逐爻亲投'}</span></div>
    <svg class="physics-scene" viewBox="0 0 600 400" role="img" aria-label="铜钱物理投掷桌面">
    <defs><radialGradient id="table-glow"><stop stop-color="var(--stage-center)"/><stop offset="1" stop-color="var(--stage-edge)"/></radialGradient><radialGradient id="coin-shadow"><stop stop-color="#000" stop-opacity=".5"/><stop offset="1" stop-color="#000" stop-opacity="0"/></radialGradient>${coinArtwork}</defs>
    <rect width="600" height="400" fill="url(#table-glow)"/>
    <g fill="none" stroke="var(--accent)" stroke-opacity=".16">
      <ellipse cx="300" cy="238" rx="236" ry="136"/>
      <ellipse cx="300" cy="238" rx="244" ry="142" stroke-dasharray="1 9"/>
    </g>
    <g class="physics-shadows">${[0,1,2].map(i=>`<ellipse data-shadow="${i}" cx="${220+i*80}" cy="250" rx="34" ry="12" fill="url(#coin-shadow)"/>`).join('')}</g><g class="physics-coins">${[0,1,2].map(physicsCoinSvg).join('')}</g>
    </svg><div class="physics-table-caption"><span class="physics-stage-caption">字面记二 · 背面记三</span></div></section>
    <aside class="physics-record stagger-in" style="--d:2"><div class="physics-record-title"><h4>投掷结果</h4><span class="physics-count">00 <small>/ 06</small></span></div><ol class="physics-results" aria-label="六爻投掷结果">${labels.map((name,i)=>`<li data-line="${i}" class="${i===0?'is-current':''}"><span class="physics-line-number">${name}</span><span class="physics-line-glyph"><i></i><i></i></span><span class="physics-line-name">${i===0?'待投':'—'}</span></li>`).reverse().join('')}</ol></aside></div>
    <footer class="physics-footer stagger-in" style="--d:3"><div class="physics-guidance"><strong class="physics-status" role="status" aria-live="polite">准备投掷初爻</strong><p id="physics-description">${auto?'六爻依次自动投掷 · ':''}字面记二 · 背面记三</p></div><button type="button" class="physics-throw"><span>投掷初爻</span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14m-5-5 5 5-5 5"/></svg></button></footer>`;
    document.querySelector('.question-composer').before(dialog);
    const question = document.getElementById('castQuestionInput').value.trim();
    const questionNote = dialog.querySelector('.physics-question');
    if (question) {
      questionNote.textContent = '所问 · ' + question;
      questionNote.hidden = false;
    }
    const status=dialog.querySelector('.physics-status'),launch=dialog.querySelector('.physics-throw');
    const count=dialog.querySelector('.physics-count'),caption=dialog.querySelector('.physics-stage-caption');
    const coinNodes=[...dialog.querySelectorAll('.physics-coin')],shadows=[...dialog.querySelectorAll('[data-shadow]')];
    const coinLayer = dialog.querySelector('.physics-coins');
    const castTrigger=document.getElementById('castBtn');
    let lines=[],sim=null,frame=0,nextTimer=0,running=false,closed=false,complete=false,previousTime=0,accumulator=0;
    let input={vx:0,vy:0,distance:0,duration:0},retries=0;
    function cleanup(){
      if(closed)return;
      closed=true;cancelAnimationFrame(frame);clearTimeout(nextTimer);
      unbind();
      dialog.remove();
      requestAnimationFrame(()=>{
        if (castTrigger.getClientRects().length && !document.querySelector('dialog[open]')) {
          castTrigger.focus({preventScroll:true});
        }
      });
    }
    function cancel(){cleanup();if(!complete)reject(new Error('已取消本卦，未扣除摇卦次数'));}
    const unbind = bindCastDismissal(dialog, cancel);
    const VIEW = { x: -637, y: 2597, z: 1643 };
    const HALF_THICKNESS = 0.035;
    const COIN_RADIUS = 0.5;
    const COIN_ORDERS = [[0,1,2],[0,2,1],[1,0,2],[1,2,0],[2,0,1],[2,1,0]];
    const dotView = p => VIEW.x * p.x + VIEW.y * p.y + VIEW.z * p.z;
    const dot3 = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
    function project(p){return {x:300+p.x*53+p.y*13,y:220+p.y*31-p.z*49};}
    function pointOnDiskAtScreen(state, sx, sy) {
      if (Math.abs(state.det) < 1e-3) return null;
      const dx = sx - state.center.x, dy = sy - state.center.y;
      const a = (dx * state.ryY - dy * state.ryX) / state.det;
      const b = (state.rxX * dy - state.rxY * dx) / state.det;
      if (a * a + b * b > 1) return null;
      return {
        x: state.pos.x + a * state.axisX.x + b * state.axisY.x,
        y: state.pos.y + a * state.axisX.y + b * state.axisY.y,
        z: state.pos.z + a * state.axisX.z + b * state.axisY.z,
      };
    }
    function compareCoinPair(sa, sb) {
      const minX = Math.max(sa.center.x - sa.halfW, sb.center.x - sb.halfW);
      const maxX = Math.min(sa.center.x + sa.halfW, sb.center.x + sb.halfW);
      const minY = Math.max(sa.center.y - sa.halfH, sb.center.y - sb.halfH);
      const maxY = Math.min(sa.center.y + sa.halfH, sb.center.y + sb.halfH);
      if (minX < maxX && minY < maxY) {
        let raySum = 0, rayCount = 0;
        const spanX = maxX - minX, spanY = maxY - minY;
        for (let gx = 0; gx < 5; gx++) {
          const sx = minX + spanX * (gx + 0.5) * 0.2;
          for (let gy = 0; gy < 5; gy++) {
            const sy = minY + spanY * (gy + 0.5) * 0.2;
            const pa = pointOnDiskAtScreen(sa, sx, sy);
            const pb = pointOnDiskAtScreen(sb, sx, sy);
            if (pa && pb) {
              raySum += dotView(pa) - dotView(pb);
              rayCount++;
            }
          }
        }
        if (rayCount > 0 && Math.abs(raySum) > 1e-3) return [raySum, 1000];

        const dBA = dot3({ x: sb.pos.x - sa.pos.x, y: sb.pos.y - sa.pos.y, z: sb.pos.z - sa.pos.z }, sa.nVis);
        const cosAB = Math.min(1, Math.abs(dot3(sb.normal, sa.nVis)));
        const extent = COIN_RADIUS * Math.sqrt(Math.max(0, 1 - cosAB * cosAB)) + HALF_THICKNESS * cosAB;
        if (dBA - extent >= -0.02 && dBA > 0.01) return [-1, 500];
        if (dBA + extent <= 0.02 && dBA < -0.01) return [1, 500];

        const dAB = dot3({ x: sa.pos.x - sb.pos.x, y: sa.pos.y - sb.pos.y, z: sa.pos.z - sb.pos.z }, sb.nVis);
        if (dAB - extent >= -0.02 && dAB > 0.01) return [1, 500];
        if (dAB + extent <= 0.02 && dAB < -0.01) return [-1, 500];
      }
      return [sa.depth - sb.depth, 1];
    }
    function resolveCoinOrder(states) {
      const pairs = [[0, 1], [0, 2], [1, 2]].map(([a, b]) => [a, b, ...compareCoinPair(states[a], states[b])]);
      let best = COIN_ORDERS[0], bestPenalty = Infinity;
      for (const order of COIN_ORDERS) {
        let penalty = 0;
        for (const [a, b, diff, weight] of pairs) {
          const aBeforeB = order.indexOf(a) < order.indexOf(b);
          if ((diff > 0 && aBeforeB) || (diff < 0 && !aBeforeB)) penalty += weight;
        }
        if (penalty < bestPenalty) { bestPenalty = penalty; best = order; }
      }
      return best;
    }
    function draw(){
      const states = sim ? new Array(3) : null;
      coinNodes.forEach((node,i)=>{
        if(!sim){
          node.querySelector('.coin-edge').setAttribute('transform',`translate(${220+i*80} 222) scale(1 .72)`);
          node.querySelector('.coin-edge-mid').setAttribute('transform',`translate(${220+i*80} 220) scale(1 .72)`);
          node.querySelector('.coin-face').setAttribute('transform',`translate(${220+i*80} 218) scale(1 .72)`);
          return;
        }
        const b=sim.bodies[i],q=b.quaternion,center=project(b.position);
        const axisX=q.vmult(new CANNON.Vec3(COIN_RADIUS,0,0)),axisY=q.vmult(new CANNON.Vec3(0,COIN_RADIUS,0));
        const pX=project(b.position.vadd(axisX)),pY=project(b.position.vadd(axisY));
        const rxX=pX.x-center.x,rxY=pX.y-center.y,ryX=pY.x-center.x,ryY=pY.y-center.y;
        const ux=rxX/28,uy=rxY/28,vx=ryX/28,vy=ryY/28;
        const normal=q.vmult(new CANNON.Vec3(0,0,1));
        const front=dotView(normal)>0;
        const nVis=front?normal:{x:-normal.x,y:-normal.y,z:-normal.z};
        const halfVec=normal.scale(front?HALF_THICKNESS:-HALF_THICKNESS);
        const topC=project(b.position.vadd(halfVec)),botC=project(b.position.vsub(halfVec));
        const mat=(cx,cy,flipX=false)=>`matrix(${flipX?-ux:ux} ${flipX?-uy:uy} ${vx} ${vy} ${cx} ${cy})`;
        node.querySelector('.coin-edge').setAttribute('transform',mat(botC.x,botC.y));
        node.querySelector('.coin-edge-mid').setAttribute('transform',mat(center.x,center.y));
        // Flip the back's local x axis so its relief is not mirror-written.
        node.querySelector('.coin-face').setAttribute('transform',mat(topC.x,topC.y,!front));
        node.querySelector('.coin-inscription').style.display=front?'':'none';node.querySelector('.coin-reverse').style.display=front?'none':'';
        const floor=project({x:b.position.x,y:b.position.y,z:0});
        const flatFactor=Math.abs(normal.z),heightScale=1+Math.min(Math.max(0,b.position.z),3)*.08;
        shadows[i].setAttribute('cx',floor.x);shadows[i].setAttribute('cy',floor.y+1);
        shadows[i].setAttribute('rx',(28+flatFactor*4)*heightScale);
        shadows[i].setAttribute('ry',(7+flatFactor*7)*heightScale);
        shadows[i].setAttribute('opacity',Math.max(.16,(.72+flatFactor*.28)*(1-b.position.z*.16)));
        states[i]={pos:b.position,center,axisX,axisY,normal,nVis,rxX,rxY,ryX,ryY,det:rxX*ryY-rxY*ryX,halfW:Math.hypot(rxX,ryX),halfH:Math.hypot(rxY,ryY),depth:dotView(b.position)};
      });
      if(sim)resolveCoinOrder(states).forEach((i,index)=>{
        if (coinLayer.children[index] !== coinNodes[i]) coinLayer.insertBefore(coinNodes[i], coinLayer.children[index]);
      });
    }
    function record(line){
      const index=lines.length-1,row=dialog.querySelector(`[data-line="${index}"]`);
      row.className='is-done just-settled'+(line.moving?' is-moving':'')+(line.yang?' is-yang':'');
      row.querySelector('.physics-line-name').textContent={6:'老阴',7:'少阳',8:'少阴',9:'老阳'}[line.sum];
      row.title=line.coins.join(' · ')+`，合计 ${line.sum}`;
      if(lines.length<6){const next=dialog.querySelector(`[data-line="${lines.length}"]`);next.classList.add('is-current','is-pending');next.querySelector('.physics-line-name').textContent='待投';}
      count.innerHTML=`${String(lines.length).padStart(2,'0')} <small>/ 06</small>`;
    }
    launch.oncontextmenu=e=>e.preventDefault();
    function begin(){
      if(closed||running||complete)return;
      try{sim=createCoinWorld(input,lines.length);accumulator=0;previousTime=0;running=true;launch.disabled=true;dialog.classList.add('is-rolling');coinNodes.forEach(n=>n.removeAttribute('transform'));status.textContent=`${labels[lines.length]} · 静候铜钱落定`;caption.textContent='铜钱翻转，卦象渐成';launch.querySelector('span').textContent='铜钱落定中';frame=requestAnimationFrame(tick);}catch(e){cleanup();reject(e);}
    }
    function retry(){
      running=false;dialog.classList.remove('is-rolling');
      if (retries < 3) {
        retries++; input = {...input, phase: (input.phase || 0) + .731, duration: input.duration + .413};
        status.textContent=`${labels[lines.length]}未平放，自动重投（${retries}/3）`;
        caption.textContent='保留已完成的爻，不计为另起一卦';
        nextTimer=setTimeout(begin,350); return;
      }
      status.textContent='铜钱未平稳落定';caption.textContent='已成之爻保留，本爻请再投一次';launch.disabled=false;launch.querySelector('span').textContent='重投'+labels[lines.length];
    }
    function tick(time){
      if(closed)return;
      try{
        accumulator+=previousTime?Math.min(.05,(time-previousTime)/1000):1/60;previousTime=time;
        const frameDeadline=performance.now()+8;
        while(accumulator>=1/120&&running&&performance.now()<frameDeadline){
          const result=advanceCastCoinWorld(sim);accumulator-=1/120;
          if(result?.line){
            lines.push(result.line);retries=0;running=false;record(result.line);dialog.classList.remove('is-rolling');draw();
            if(lines.length===6){
              const data=commitPhysicsCast(lines,options);
              complete=true;
              status.textContent=data.guaName;
              caption.textContent='六爻投掷完成';
              questionNote.hidden=true;
              const review=dialog.querySelector('.physics-review');
              review.append(dialog.querySelector('.physics-body'));
              review.hidden=false;
              enhanceDetails(review);
              dialog.removeAttribute('aria-describedby');
              dialog.classList.add('is-complete');
              focusCastSummary();
              resolve(data);return;
            }
            status.textContent=`${labels[lines.length-1]}已成 · ${auto?'即将投掷':'下一爻为'}${labels[lines.length]}`;caption.textContent='铜钱已落定';launch.disabled=false;launch.querySelector('span').textContent='投掷'+labels[lines.length];
            if(auto){launch.disabled=true;nextTimer=setTimeout(begin,680);return;}
            launch.focus({preventScroll:true});
          }else if(result?.retry)retry();
        }
        if (running) {
          if (!motionPreference.matches) draw();
          frame = requestAnimationFrame(tick);
        }
      }catch(e){cleanup();reject(e);}
    }
    launch.onclick=(event)=>{retries=0;input={...castInputFromEvent(event),phase:(event.timeStamp/1000)%(Math.PI*2)};begin();};
    dialog.querySelectorAll('.physics-results li').forEach(row=>row.classList.add('is-pending'));
    draw();
    dialog.scrollIntoView({block:'start',behavior:'instant'});
    dialog.querySelector('.physics-close').focus({preventScroll:true});
    retries=0;input={...castInputFromEvent(startEvent),phase:((startEvent?.timeStamp||performance.now())/1000)%(Math.PI*2)};begin();
  });
}

export { commitPhysicsCast, castInputFromEvent, performBackgroundCast, physicsCoinSvg, performCast, performQuickCast };
