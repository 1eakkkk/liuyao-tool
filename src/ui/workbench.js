import { replayStagger } from './helpers.js';
import { castStore } from '../app/cast-store.js';

const wide = window.matchMedia?.('(min-width: 960px)');
let view;
let castId;
let indicated = [];
let pinnedIndicated = [];
let pressed = [];
let hovered = [];
let focused = [];
let pinned = [];
let positions = new Map();

function syncLinkedTargets(chips) {
  const referenced = new Set(chips.map(button => Number(button.dataset.line)));
  for (const [line, nodes] of positions) {
    const active = referenced.has(line);
    for (const node of nodes) {
      if (active) node.dataset.linkedTarget = 'true';
      else delete node.dataset.linkedTarget;
    }
  }
}

function platePositions() {
  const rows = [...view.plate.querySelectorAll('tbody > tr')].reverse();
  const columns = [...view.result.querySelectorAll('#castDiagram .gua-diagram-col')].map(
    column => [...column.querySelectorAll('.gd-line')].reverse()
  );
  const canonical = castStore.canonical?.lines ?? [];
  return new Map(rows.flatMap((row, index) => {
    const line = canonical[index]?.position;
    return line ? [[line, [row, ...columns.map(column => column[index]).filter(Boolean)]]] : [];
  }));
}

function showLinks() {
  for (const item of indicated) item.classList.remove('is-linked-highlight');
  for (const item of pinnedIndicated) item.classList.remove('is-linked-pinned');
  for (const button of pressed) button.setAttribute('aria-pressed', 'false');
  const active = hovered.length ? hovered : focused.length ? focused : pinned;
  const chips = [...view.reading.querySelectorAll('.reading-line-chip')].filter(button => button.dataset.cast === castId);
  syncLinkedTargets(chips);
  indicated = [...active.flatMap(line => positions.get(line) ?? []),
    ...chips.filter(button => active.includes(Number(button.dataset.line)))];
  pressed = chips.filter(button => pinned.includes(Number(button.dataset.line)));
  const pinnedActive = active.filter(line => pinned.includes(line));
  pinnedIndicated = [
    ...pinnedActive.flatMap(line => positions.get(line) ?? []),
    ...pressed,
  ];
  for (const item of indicated) item.classList.add('is-linked-highlight');
  for (const item of pinnedIndicated) item.classList.add('is-linked-pinned');
  for (const button of pressed) button.setAttribute('aria-pressed', 'true');
}

function clearLinks() {
  hovered = []; focused = []; pinned = [];
  showLinks();
}

function referencedLine(target) {
  if (!(target instanceof Element)) return [];
  const chip = target.closest('.reading-line-chip');
  if (chip && chip.dataset.cast === castId) return [Number(chip.dataset.line)];
  for (const [line, nodes] of positions) {
    if (nodes.some(node => node.contains(target)) &&
      view.reading.querySelector(`.reading-line-chip[data-line="${line}"]`)) return [line];
  }
  return [];
}

// A workbench contains the live nodes. Leaving it returns those same nodes to
// their ordinary tabs, including drafts, disclosures and attached listeners.
export function syncWorkbench(tab = document.querySelector('.panel.active')?.id) {
  if (!view) return false;
  const { host, rail, caster, ai, box, controls, result, plate, reading, actions, summary } = view;
  const ready = !!plate.querySelector('table');
  const desktop = !!wide?.matches && ready && result.dataset.view === 'pro' && (tab === 'caster' || tab === 'ai');
  const active = document.activeElement;
  const inContent = result.contains(active) || reading.contains(active);
  if (desktop) {
    const destination = tab === 'caster' ? box : ai;
    if (host.parentElement !== destination || host.hidden) destination.prepend(host);
    if (result.parentElement !== rail) {
      rail.append(result);
      host.append(reading);
      plate.after(actions);
    }
    host.hidden = false;
  } else {
    if (host.parentElement !== box) box.append(host);
    host.hidden = true;
    if (reading.parentElement !== ai) ai.append(reading);
    if (actions.parentElement !== summary) summary.append(actions);
    if (ready && result.nextElementSibling !== controls) controls.before(result);
    if (!ready && controls.nextElementSibling !== result) controls.after(result);
  }
  const nextCast = desktop ? castStore.canonical?.meta.cast_id : undefined;
  if (castId !== nextCast) {
    castId = nextCast;
    clearLinks();
  }
  const previousPositions = positions;
  positions = desktop ? platePositions() : new Map();
  if (!desktop) {
    for (const nodes of previousPositions.values()) {
      for (const node of nodes) delete node.dataset.linkedTarget;
    }
  }
  showLinks();
  if (inContent && active !== document.activeElement && active.getClientRects().length) active.focus({preventScroll:true});
  caster.classList.toggle('has-workbench', desktop && tab === 'caster');
  return desktop;
}

export function workbenchOpen() {
  return !!view && !view.host.hidden;
}

export function focusWorkbenchPlate() {
  view.summary.focus({preventScroll:true});
  view.summary.scrollIntoView({block:'nearest', behavior:'instant'});
}

export function showWorkbenchReading(panel) {
  if (!workbenchOpen()) return false;
  const top = parseFloat(getComputedStyle(view.rail).top);
  const readingTop = panel.getBoundingClientRect().top - top;
  // Keep the rail inside its grid at the end of short replies.
  const railLimit = view.host.getBoundingClientRect().bottom - view.rail.offsetHeight - top;
  window.scrollTo({top:Math.max(0, window.scrollY + Math.min(readingTop, railLimit)), behavior:'instant'});
  return true;
}

export function initializeWorkbench() {
  const host = document.getElementById('castWorkbench');
  const plate = document.getElementById('plateWrap');
  const controls = document.querySelector('.caster-controls');
  view = {
    host, plate, controls, box: controls.parentElement, rail: host.querySelector('.workbench-plate'),
    caster: document.getElementById('caster'), ai: document.getElementById('ai'),
    result: plate.closest('.cast-result'), summary: document.getElementById('castSummary'),
    actions: document.getElementById('castNext'),
    reading: document.getElementById('readingWorkspace'),
  };
  function presentCast() {
    const wasOpen = !view.host.hidden;
    const desktop = syncWorkbench();
    const ready = !!plate.querySelector('table');
    document.getElementById('castDiagram').classList.toggle('studio-animate', ready);
    if (desktop && ready) {
      delete view.caster.dataset.tabEntry;
      delete view.ai.dataset.tabEntry;
      if (!wasOpen) {
        plate.getAnimations().forEach(animation => animation.cancel());
        replayStagger(host);
      }
    }
  }
  new MutationObserver(presentCast).observe(plate, {childList:true});
  new MutationObserver(() => {
    if (!view.reading.querySelector('.reading-line-chip')) clearLinks();
    else showLinks();
  }).observe(document.getElementById('readingTurns'), {childList:true});
  wide?.addEventListener('change', () => syncWorkbench());
  for (const event of ['pointerover','pointerout','focusin','focusout']) {
    host.addEventListener(event, e => {
      const target = event.endsWith('out') ? e.relatedTarget : e.target;
      if (event.startsWith('pointer')) {
        if (e.pointerType === 'touch') return;
        hovered = referencedLine(target);
      } else focused = referencedLine(target);
      showLinks();
    });
  }
  host.addEventListener('click', event => {
    const line = referencedLine(event.target);
    if (!line.length) return;
    pinned = pinned.includes(line[0]) ? [] : line;
    showLinks();
  });
  host.addEventListener('keydown', event => {
    if (event.key === 'Escape' && (pinned.length || indicated.length)) {
      event.preventDefault();
      clearLinks();
    }
  });
  presentCast();
}
