// Retain native select values/change events; provide one accessible visual menu.
const controls = new Map();
let active = null, search = '', searchTimer;
function closeMenu(focus = false) {
  if (!active) return;
  const {button, menu, positionObserver} = active; active = null;
  positionObserver?.disconnect();
  button.setAttribute('aria-expanded','false'); menu.remove();
  if (focus) button.focus();
}
function sync() {
  for (const [select, button] of controls) {
    if (!select.isConnected) {controls.delete(select);continue;}
    const selected = select.selectedOptions[0];
    button.querySelector('span').textContent = selected?.dataset.triggerLabel || selected?.textContent || '请选择';
    button.disabled = select.disabled;
  }
  if (active?.select.disabled || (active && !active.button.getClientRects().length)) closeMenu();
}
export { sync as syncSelects };
function positionMenu(entry) {
  const {button, menu, dialog} = entry;
  if (button.closest('[inert]') || !button.getClientRects().length) { closeMenu(); return; }
  const box = button.getBoundingClientRect(), sheet = dialog?.getBoundingClientRect();
  const viewport = window.visualViewport;
  const viewTop = viewport?.offsetTop ?? 0;
  const viewBottom = viewTop + (viewport?.height ?? innerHeight);
  const top = Math.max(viewTop, sheet?.top ?? 0) + 12;
  const bottom = Math.min(viewBottom, sheet?.bottom ?? innerHeight) - 12;
  const left = Math.max(0, sheet?.left ?? 0) + 12;
  const right = Math.min(innerWidth, sheet?.right ?? innerWidth) - 12;
  const spaceBelow = bottom - box.bottom - 6, spaceAbove = box.top - top - 6;
  const below=spaceBelow>=Math.min(320,menu.childElementCount*44+12)||spaceBelow>=spaceAbove;
  const height=Math.max(44,Math.min(320,below?spaceBelow:spaceAbove));
  const width=Math.min(Math.max(box.width,200),right-left);
  // Inside the dialog top layer, use its local coordinates so that the menu
  // stays attached to the trigger while the sheet translates into view.
  menu.dataset.placement = below ? 'below' : 'above';
  Object.assign(menu.style,{
    position:dialog?'absolute':'fixed',width:`${width}px`,maxHeight:`${height}px`,
    left:`${Math.max(left,Math.min(box.left,right-width))-(sheet?.left ?? 0)}px`,
    top:'',bottom:'',
    ...(below?{top:`${box.bottom+6-(sheet?.top ?? 0)}px`}:{bottom:`${(sheet?.bottom ?? innerHeight)-box.top+6}px`}),
  });
  entry.anchor = box;
}
function openMenu(select, button) {
  if (button.closest('[inert]') || !button.getClientRects().length) return;
  if (active?.select === select) { closeMenu(true); return; }
  closeMenu();
  const menu = document.createElement('div'); menu.className='select-menu'; menu.id=`${select.id}-menu`;
  menu.setAttribute('role','listbox'); menu.setAttribute('aria-label',button.getAttribute('aria-label'));
  const choices=[...select.options].filter(o=>!o.hidden);
  const items=choices.map(option=>{
    const item=document.createElement('button'); item.type='button'; item.className='select-option';
    item.setAttribute('role','option'); item.setAttribute('aria-selected',String(option.selected));
    item.disabled=option.disabled || option.parentElement?.disabled === true;
    item.tabIndex=-1; item.textContent=option.textContent;
    item.addEventListener('click',()=>{
      select.value=option.value; select.dispatchEvent(new Event('input',{bubbles:true}));
      select.dispatchEvent(new Event('change',{bubbles:true})); sync(); closeMenu(true);
    }); menu.append(item); return item;
  });
  const dialog = button.closest('dialog');
  (dialog || document.body).append(menu);
  active={select,button,menu,dialog};
  positionMenu(active);
  button.setAttribute('aria-expanded','true');
  if (typeof ResizeObserver !== 'undefined') {
    const current = active;
    current.positionObserver = new ResizeObserver(() => {
      if (active === current) positionMenu(current);
    });
    for (let fold = button.closest('.accordion-expand'); fold; fold = fold.parentElement.closest('.accordion-expand')) {
      current.positionObserver.observe(fold);
    }
  }
  const available=items.filter(i=>!i.disabled);
  (available.find(i=>i.getAttribute('aria-selected')==='true') || available[0])?.focus({preventScroll:true});
  const selected = document.activeElement;
  if (selected && menu.contains(selected)) menu.scrollTop = Math.max(0, selected.offsetTop - menu.clientHeight + selected.offsetHeight);
  menu.addEventListener('keydown',e=>{
    let index=available.indexOf(document.activeElement);
    if(e.key==='Escape'){e.preventDefault();closeMenu(true);return;}
    if(e.key==='Tab'){closeMenu(true);return;}
    if(['ArrowDown','ArrowUp','Home','End'].includes(e.key)) {
      e.preventDefault(); index=e.key==='Home'?0:e.key==='End'?available.length-1:(index+(e.key==='ArrowDown'?1:-1)+available.length)%available.length;
      available[index]?.focus();
    } else if(e.key.length===1 && !e.ctrlKey && !e.metaKey && e.key!==' ') {
      search+=e.key.toLowerCase(); clearTimeout(searchTimer); searchTimer=setTimeout(()=>search='',600);
      available.find(i=>i.textContent.toLowerCase().startsWith(search))?.focus();
    }
  });
}
export function enhanceSelect(select) {
    if(controls.has(select)||select.multiple)return;
    const shell=document.createElement('div'); shell.className='select-shell'; select.before(shell); shell.append(select);
    const button=document.createElement('button'); button.type='button'; button.className='select-trigger';
    button.id=`${select.id}-trigger`; button.setAttribute('aria-haspopup','listbox'); button.setAttribute('aria-expanded','false');
    button.setAttribute('aria-controls',`${select.id}-menu`);
    const labels=[...select.labels];
    const labelText=labels.map(label=>{const copy=label.cloneNode(true);copy.querySelectorAll('select,button').forEach(n=>n.remove());return copy.textContent.trim();}).join(' ');
    button.setAttribute('aria-label',labelText||select.getAttribute('aria-label')||'选择');
    button.innerHTML='<span></span><svg viewBox="0 0 20 20" aria-hidden="true"><path d="m5 7.5 5 5 5-5"/></svg>';
    select.tabIndex=-1; select.setAttribute('aria-hidden','true'); shell.append(button); controls.set(select,button);
    labels.forEach(label=>label.addEventListener('click',e=>{if(!shell.contains(e.target)){e.preventDefault();button.focus();}}));
    button.addEventListener('click',()=>openMenu(select,button));
    button.addEventListener('keydown',e=>{if(['ArrowDown','ArrowUp'].includes(e.key)){e.preventDefault();openMenu(select,button);}});
    new MutationObserver(sync).observe(select,{attributes:true,childList:true,subtree:true,characterData:true});
  sync();
}
export function initializeSelects() {
  document.querySelectorAll('select:not([hidden],[data-segment-source])').forEach(enhanceSelect);
  document.addEventListener('change',sync);
  document.addEventListener('click',()=>queueMicrotask(sync));
  document.addEventListener('pointerdown',e=>{if(active&&!active.menu.contains(e.target)&&!active.button.contains(e.target))closeMenu();});
  window.addEventListener('resize',()=>closeMenu());
  document.addEventListener('scroll',e=>{
    if (!active || active.menu.contains(e.target)) return;
    if (active.button.closest('.accordion-expand.open:not(.is-settled)')) {
      positionMenu(active);
      return;
    }
    const box=active.button.getBoundingClientRect();
    if (Math.abs(box.top-active.anchor.top)>1 || Math.abs(box.left-active.anchor.left)>1) closeMenu();
  },true);
  sync();
}
