import { renderPlate } from './casting-view.js';
import { buildGuaDiagramHtml } from './plate-markup.js';
import { showToast } from './dialogs.js';
import { plateWrap, coinLog, manualLinesWrap } from './dom.js';
import { state } from '../app/state.js';
import { lineFromSum } from '../core/physics.js';
import { EIGHT_PALACE_MAP } from '../core/constants.js';



 // 'system' | 'manual'

const MANUAL_LINE_LABELS = ['初爻','二爻','三爻','四爻','五爻','上爻'];

const MANUAL_LINE_OPTIONS = [
  { value: '7', short: '少阳', label: '少阳（阳，不变）' },
  { value: '8', short: '少阴', label: '少阴（阴，不变）' },
  { value: '9', short: '老阳', label: '老阳（阳，动 ○）' },
  { value: '6', short: '老阴', label: '老阴（阴，动 ✕）' },
];


const manualLineInputs = () => [...manualLinesWrap.querySelectorAll('select')];
const manualStatus = () => document.getElementById('manualCastStatus');

function resetManualLines(){
  for (const input of manualLineInputs()) input.value = '';
  manualStatus().textContent = '';
}

function validateManualLines(){
  const missing = manualLineInputs().filter(input => !input.value);
  if (missing.length === 0) return true;
  const labels = missing.map(input => input.labels[0].textContent);
  manualLinesWrap.closest('details').open = true;
  manualStatus().textContent = `请补选${labels.join('、')}。`;
  queueMicrotask(() => document.getElementById(`${missing[0].id}-trigger`).focus());
  return false;
}


// 生成六行手动选择器：三枚铜钱字面记2、背面记3，三枚之和 6/7/8/9
// 对应 老阴(6,动)/少阳(7)/少阴(8)/老阳(9,动)，跟现实摇钱结果一一对应，
// 用户只要照着自己现实摇出的老少阴阳选就行，不用换算铜钱正反数。
function buildManualLinesUI(){
  manualLinesWrap.innerHTML = MANUAL_LINE_LABELS.map((label, idx) => `
    <div class="manual-line-row">
      <label for="manualLine${idx}">${label}</label>
      <select id="manualLine${idx}">
        <option value="" disabled selected>请选择</option>
        ${MANUAL_LINE_OPTIONS.map(o => `<option value="${o.value}" data-trigger-label="${o.short}">${o.label}</option>`).join('')}
      </select>
    </div>
  `).join('');
  for (const [idx, input] of manualLineInputs().entries()) {
    input.addEventListener('change', ()=>{
      manualStatus().textContent = '';
      if(state.castMode === 'manual') renderManualPreview(idx);
    });
  }
}


// 预览只读六爻输入，正式生成排盘时才提交到当前工作区。
function renderManualPreview(changedPos = -1){
  document.getElementById('castSummary').hidden = true;
  document.getElementById('castNext').hidden = true;
  const sums = manualLineInputs().map(input => Number(input.value));
  const selectedCount = sums.filter(Boolean).length;

  if(selectedCount === 6){
    // 六爻已经全部选过：换算成正式排盘同款的{yang,moving,isWorld,isResponse}，
    // 直接调用跟"生成排盘"共用的buildGuaDiagramHtml()——查宫位、世应爻位、变卦
    // 卦名这几步照抄renderPlate()里的算法，保证这里画出来的图跟点一下"生成排盘"
    // 之后看到的正式卦画一模一样，不是另一套简化画风。
    const lines = sums.map(lineFromSum);
    const lowerKey = lines.slice(0,3).map(l=>l.yang?'1':'0').join('');
    const upperKey = lines.slice(3,6).map(l=>l.yang?'1':'0').join('');
    const palaceInfo = EIGHT_PALACE_MAP[lowerKey+upperKey];
    const hasMoving = lines.some(l => l.moving);
    const bianLowerKey = lines.slice(0,3).map(l => (l.moving ? !l.yang : l.yang) ? '1':'0').join('');
    const bianUpperKey = lines.slice(3,6).map(l => (l.moving ? !l.yang : l.yang) ? '1':'0').join('');
    const bianInfo = hasMoving ? EIGHT_PALACE_MAP[bianLowerKey+bianUpperKey] : null;
    const diagramLines = lines.map((l, idx) => ({
      yang: l.yang,
      moving: l.moving,
      isWorld: (idx+1) === palaceInfo.world,
      isResponse: (idx+1) === palaceInfo.response,
    }));
    plateWrap.innerHTML = `<div class="manual-preview-complete">
      <div class="manual-preview-hint">六爻已选满，卦画预览如下（点"生成排盘"查看完整纳甲六亲）</div>
      ${buildGuaDiagramHtml(diagramLines, palaceInfo.name, bianInfo ? bianInfo.name : null)}
    </div>`;
    return;
  }

  // 还没选满：逐行画骨架，已选的爻正常画阴阳线，没选的爻画虚线占位——不去猜一个默认值，
  // 免得用户还没碰过的爻看着像"已经选好是少阳"。位置标签（初/二/三/四/五/上）先顶替正式
  // 结果里"世/应"那个位置，世应要等六爻齐了、查出宫位之后才有意义，选不全的时候强行算
  // 没有意义。
  const rows = [];
  for(let pos = 5; pos >= 0; pos--){ // 6爻画最上、1爻画最下，跟传统卦画自下而上的顺序一致
    const posLabel = MANUAL_LINE_LABELS[pos][0];
    if(sums[pos]){
      const l = lineFromSum(sums[pos]);
      const bar = l.yang
        ? `<span class="gd-bar-full"></span>`
        : `<span class="gd-bar-half gd-bar-left"></span><span class="gd-bar-half gd-bar-right"></span>`;
      const mark = l.moving ? (l.yang ? '○' : '✕') : '';
      const justSelected = pos === changedPos ? ' is-just-selected' : '';
      rows.push(`<div class="gd-line${l.moving ? ' moving' : ''}${justSelected}">
        <span class="gd-bar">${bar}</span><span class="gd-mark">${mark}</span><span class="gd-tag">${posLabel}</span>
      </div>`);
    }else{
      rows.push(`<div class="gd-line pending">
        <span class="gd-bar"><span class="gd-bar-pending"></span></span><span class="gd-mark">·</span><span class="gd-tag">${posLabel}</span>
      </div>`);
    }
  }
  const hint = selectedCount === 0
    ? '选择任一爻，即可预览卦画'
    : `已选 ${selectedCount}/6 爻`;
  plateWrap.innerHTML = `<div class="manual-preview-partial">
    <div class="manual-preview-hint">${hint}</div>
    <div class="gua-diagram-lines">${rows.join('')}</div>
  </div>`;
}


function performManualCast(isCorrection){
  const lines = manualLineInputs().map(input => lineFromSum(Number(input.value)));
  coinLog.innerHTML = ''; // 清掉上一次系统摇卦残留的铜钱记录，避免和手动排盘混淆
  renderPlate(lines, 'manual');
  if (isCorrection) showToast('已按修正结果排盘，占用一次起卦次数。', 'success');
  queueMicrotask(() => {
    const summary = document.getElementById('castSummary');
    summary.focus({preventScroll:true});
    summary.scrollIntoView({block:'start', behavior:'instant'});
  });
}

export { MANUAL_LINE_LABELS, MANUAL_LINE_OPTIONS, buildManualLinesUI, resetManualLines, validateManualLines, renderManualPreview, performManualCast };
