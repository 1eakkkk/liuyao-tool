import { replayStagger } from './helpers.js';
import { updateSegThumb, observeSegment } from './segments.js';
import { syncWorkbench, workbenchOpen } from './workbench.js';
/* ---------------- tabs ----------------
   role="tablist"/"tab"/"tabpanel" 用的是标准 ARIA tabs 模式：每次切换要同步
   aria-selected（哪个tab被选中）和"roving tabindex"（tabindex在tab之间挪动，
   同一时刻只有当前激活的tab能被Tab键聚焦到，符合键盘用户对"标签页"控件的
   标准预期——Tab键只在tablist和当前面板之间跳两下，不会挨个把4个tab都走一遍）。
   鼠标点击的视觉效果和之前完全一样，这里只是把底层语义和键盘可达性补上。
   ---------------- */
const tabButtons = Array.from(document.querySelectorAll('.tab-btn'));
for (const panel of document.querySelectorAll('#basics, #guide')) {
  [...panel.children].forEach((module, index) => {
    module.classList.add('stagger-in');
    module.style.setProperty('--d', String(index));
  });
}

function switchTab(tabName, { animate = true } = {}){
  const inWorkbench = workbenchOpen();
  const previous = document.querySelector('.panel.active');
  if(previous?.id==='caster' && tabName!=='caster'){
    const physics = inWorkbench && tabName === 'ai' ? '.physics-inline:not(.is-complete)' : '.physics-inline';
    previous.querySelector(`${physics} .physics-close`)?.click();
  }
  tabButtons.forEach(b=>{
    const active = b.dataset.tab === tabName;
    b.classList.toggle('active', active);
    const isTab=b.getAttribute('role')==='tab';
    b.setAttribute(isTab?'aria-selected':'aria-pressed', active ? 'true' : 'false');
    b.tabIndex = !isTab || active ? 0 : -1;
  });
  document.querySelectorAll('.panel').forEach(p=>p.classList.toggle('active', p.id === tabName));
  const sameWorkbench = syncWorkbench(tabName) && inWorkbench;
  const current = document.getElementById(tabName);
  if (current !== previous && !sameWorkbench) {
    if (tabName === 'caster' || tabName === 'ai') {
      current.dataset.tabEntry = animate ? 'quick' : 'instant';
    } else if (animate) {
      replayStagger(current);
    }
  }
  if (!document.querySelector('.tabs .tab-btn.active')) document.querySelector('.tabs .tab-btn').tabIndex=0;
  if (navigation) updateSegThumb(navigation);
  if(tabName === 'ai') window.updateCurrentCastStatus();
  if (!sameWorkbench && window.scrollY > 0) window.scrollTo({top:0, behavior:'instant'});
}

export { tabButtons, switchTab };

const navigation = document.querySelector('.tabs');
const indicator = document.createElement('span');
indicator.className = 'seg-thumb tab-indicator'; indicator.setAttribute('aria-hidden','true');
navigation?.prepend(indicator);
if (navigation) {
  observeSegment(navigation);
  requestAnimationFrame(() => updateSegThumb(navigation));
}
