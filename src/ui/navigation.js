import { replayFadeIn } from './helpers.js';
/* ---------------- tabs ----------------
   role="tablist"/"tab"/"tabpanel" 用的是标准 ARIA tabs 模式：每次切换要同步
   aria-selected（哪个tab被选中）和"roving tabindex"（tabindex在tab之间挪动，
   同一时刻只有当前激活的tab能被Tab键聚焦到，符合键盘用户对"标签页"控件的
   标准预期——Tab键只在tablist和当前面板之间跳两下，不会挨个把4个tab都走一遍）。
   鼠标点击的视觉效果和之前完全一样，这里只是把底层语义和键盘可达性补上。
   ---------------- */
const tabButtons = Array.from(document.querySelectorAll('.tab-btn'));

function switchTab(tabName, { animate = true } = {}){
  const previous = document.querySelector('.panel.active');
  if(previous?.id==='caster' && tabName!=='caster') previous.querySelector('.physics-inline .physics-close')?.click();
  tabButtons.forEach(b=>{
    const active = b.dataset.tab === tabName;
    b.classList.toggle('active', active);
    const isTab=b.getAttribute('role')==='tab';
    b.setAttribute(isTab?'aria-selected':'aria-pressed', active ? 'true' : 'false');
    b.tabIndex = !isTab || active ? 0 : -1;
  });
  document.querySelectorAll('.panel').forEach(p=>p.classList.toggle('active', p.id === tabName));
  const current = document.getElementById(tabName);
  if (current !== previous) {
    previous?.getAnimations().forEach(animation => animation.cancel());
    if (animate) replayFadeIn(current);
  }
  if (!document.querySelector('.tabs .tab-btn.active')) document.querySelector('.tabs .tab-btn').tabIndex=0;
  updateIndicator();
  if(tabName === 'ai') window.updateCurrentCastStatus();
  // Long readings should not leave the newly selected page scrolled halfway
  // down. Keep the header when already at the top; return to content otherwise.
  const main = document.querySelector('main');
  if (main && window.scrollY > main.offsetTop) {
    const inset = (document.querySelector('.app-header')?.getBoundingClientRect().height || 72) + 20;
    window.scrollTo({ top: Math.max(0, main.offsetTop - inset), behavior: 'instant' });
  }
}

export { tabButtons, switchTab };

const navigation = document.querySelector('.tabs');
const indicator = document.createElement('span');
indicator.className = 'tab-indicator'; indicator.setAttribute('aria-hidden','true');
navigation?.prepend(indicator);
function updateIndicator() {
  const current=navigation?.querySelector('.tab-btn.active');
  indicator.hidden=!current;
  if (!navigation || !current) return;
  indicator.style.width=`${current.offsetWidth}px`;
  indicator.style.height=`${current.offsetHeight}px`;
  indicator.style.transform=`translate(${current.offsetLeft}px,${current.offsetTop}px)`;
  navigation.classList.add('has-indicator');
}
if (navigation && typeof ResizeObserver !== 'undefined') new ResizeObserver(updateIndicator).observe(navigation);
requestAnimationFrame(updateIndicator);
