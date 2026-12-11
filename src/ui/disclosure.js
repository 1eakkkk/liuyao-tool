const settleTimers = new WeakMap();

export function setAccordion(expand, open, settled = false) {
  clearTimeout(settleTimers.get(expand));
  expand.inert = !open;
  expand.classList.toggle('open', open);
  expand.classList.toggle('is-settled', open && settled);
  if (open && !settled) {
    const timer = setTimeout(() => {
      expand.classList.add('is-settled');
      settleTimers.delete(expand);
    }, window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches ? 0 : 420);
    settleTimers.set(expand, timer);
  }
}

function wrapAccordion(...nodes) {
  const expand = document.createElement('div');
  expand.className = 'accordion-expand';
  const inner = document.createElement('div');
  inner.className = 'accordion-inner';
  inner.append(...nodes);
  expand.append(inner);
  return expand;
}

function addPlus(trigger) {
  const plus = document.createElement('span');
  plus.className = 'acc-plus';
  plus.setAttribute('aria-hidden', 'true');
  plus.textContent = '+';
  trigger.append(plus);
}

// Keep native summary activation and programmatic .open behavior. The inner
// grid handles the visual exit, even after the native open state is removed.
export function enhanceDetails(details) {
  if (details.classList.contains('fold-details')) return;
  const summary = details.querySelector(':scope > summary');
  const expand = details.querySelector(':scope > .accordion-expand') ??
    wrapAccordion(...[...details.childNodes].filter(node => node !== summary));
  if (!expand.parentNode) details.append(expand);
  details.classList.add('fold-details');
  if (summary && !summary.hidden) {
    if (details.closest('#journalDialog')) {
      const arrow = document.createElement('span');
      arrow.className = 'journal-chevron';
      arrow.setAttribute('aria-hidden', 'true');
      summary.append(arrow);
    } else if (!summary.querySelector('.acc-plus')) addPlus(summary);
    summary.classList.add('fold-trigger');
  }
  setAccordion(expand, details.open, true);
  new MutationObserver(() => setAccordion(expand, details.open))
    .observe(details, {attributes:true, attributeFilter:['open']});
}

export function initializeDisclosures() {
  const selector = '.cast-options > details, .casting-help, .plate-calendar, .term-guide details, .acc-card, .reading-body details, #readingRegistration, .drawer-panel details';
  document.querySelectorAll(selector).forEach(enhanceDetails);
  new MutationObserver(records => {
    for (const record of records) {
      for (const node of record.addedNodes) {
        if (node.nodeType !== Node.ELEMENT_NODE) continue;
        if (node.matches(selector)) enhanceDetails(node);
        node.querySelectorAll(selector).forEach(enhanceDetails);
      }
    }
  }).observe(document.body, {childList:true, subtree:true});
}

export function bindDisclosure(heading, content, owner, id) {
  if (!heading || !content) return;
  content.id ||= id;
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'disclosure-trigger fold-trigger';
  button.setAttribute('aria-controls', content.id);
  button.append(...heading.childNodes);
  addPlus(button);
  heading.append(button);
  const following = content.nextSibling;
  const expand = wrapAccordion(content);
  owner.insertBefore(expand, following);
  const sync = (settled = false) => {
    const open = owner.classList.contains('open');
    button.setAttribute('aria-expanded', String(open));
    setAccordion(expand, open, settled);
  };
  sync(true);
  button.addEventListener('click', () => owner.classList.toggle('open'));
  new MutationObserver(() => sync()).observe(owner, {attributes:true, attributeFilter:['class']});
}
