const root = document.documentElement;
const system = window.matchMedia?.('(prefers-color-scheme: dark)');
const themeKey = 'liuyao_theme';
const accentKey = 'liuyao_accent';
const palette = document.getElementById('palettePopover');
const paletteButton = document.getElementById('paletteBtn');
const themeToggle = document.getElementById('themeToggle');
const systemButton = palette.querySelector('[data-theme-choice-button=system]');
const swatches = [...palette.querySelectorAll('[data-accent-choice]')];
let choice = root.dataset.themeChoice || 'system';
let accent = root.dataset.accent || 'sage';

function apply() {
  const dark = choice === 'dark' || (choice === 'system' && system?.matches);
  root.dataset.theme = dark ? 'dark' : 'light';
  root.dataset.themeChoice = choice;
  root.dataset.accent = accent;
  document.querySelector('meta[name="theme-color"]').content = getComputedStyle(root).getPropertyValue('--bg-canvas').trim();
  themeToggle.setAttribute('aria-label', dark ? '切换到浅色' : '切换到深色');
  document.getElementById('currentThemeModeLabel').textContent = dark ? '深色' : '浅色';
  systemButton.setAttribute('aria-pressed', String(choice === 'system'));
  for (const swatch of swatches) {
    const selected = swatch.dataset.accentChoice === accent;
    swatch.classList.toggle('selected', selected);
    swatch.setAttribute('aria-pressed', String(selected));
  }
}

function remember(key, value) {
  try { localStorage.setItem(key, value); } catch { /* Keep the current session's choice. */ }
}

function setPaletteOpen(open, restoreFocus = false) {
  palette.inert = !open;
  palette.classList.toggle('open', open);
  paletteButton.classList.toggle('is-active', open);
  paletteButton.setAttribute('aria-expanded', String(open));
  if (restoreFocus) paletteButton.focus({preventScroll:true});
}

paletteButton.addEventListener('click', () => {
  const open = palette.inert;
  if (open) document.querySelector('.learning-menu').open = false;
  setPaletteOpen(open);
});
themeToggle.addEventListener('click', () => {
  choice = root.dataset.theme === 'dark' ? 'light' : 'dark';
  remember(themeKey, choice);
  apply();
});
palette.addEventListener('click', event => {
  const swatch = event.target.closest('[data-accent-choice]');
  if (swatch) {
    accent = swatch.dataset.accentChoice;
    remember(accentKey, accent);
  } else if (event.target === systemButton) {
    choice = 'system';
    remember(themeKey, choice);
  } else return;
  apply();
  setPaletteOpen(false, true);
});
document.addEventListener('pointerdown', event => {
  if (!palette.inert && !palette.contains(event.target) && !paletteButton.contains(event.target)) setPaletteOpen(false);
});
document.addEventListener('keydown', event => {
  if (!palette.inert && event.key === 'Escape') {
    event.preventDefault();
    setPaletteOpen(false, true);
  }
});
system?.addEventListener('change', apply);
window.addEventListener('storage', event => {
  if (event.key === themeKey || event.key === null)
    choice = ['light','dark','system'].includes(event.newValue) ? event.newValue : 'system';
  if (event.key === accentKey || event.key === null)
    accent = swatches.some(swatch => swatch.dataset.accentChoice === event.newValue) ? event.newValue : 'sage';
  if ([themeKey,accentKey,null].includes(event.key)) apply();
});

apply();
