import { readFileSync } from 'node:fs';
import { expect, test, vi } from 'vitest';
import { evaluatePlateRules } from '../../src/core/plate-rules.js';
import { mountPlateRules } from '../../src/ui/plate-rule-view.js';
import monthPage from '../../knowledge/classics/zsby-1925-s2.json';
import dayPage from '../../knowledge/classics/zsby-1925-s4.json';
import changePage from '../../knowledge/classics/zsby-1925-s6.json';
import advancePage from '../../knowledge/classics/zsby-1925-s7.json';
import flyingPage from '../../knowledge/classics/zsby-1925-s8.json';

vi.mock('../../src/core/plate-rules.js', () => ({ evaluatePlateRules: vi.fn() }));

function showRules() {
  const named = { name: '乾为天', palace: '乾宫' };
  const pairs = [['子', '午'], ['寅', '申'], ['辰', '戌']];
  const halves = [{ side: '内卦', before: ['子', '寅', '辰'], after: ['子', '寅', '辰'] }];
  const line = { position: 2, original: '寅木', changed: '卯木', element: '木', changedElement: '木',
    month: '申', day: '申', hidden: '辰土' };
  evaluatePlateRules.mockReturnValue({
    primary: [{ ...named, code: 'six-combinations', pairs }, { ...named, code: 'six-clashes', pairs },
      { ...named, code: 'wandering' }, { ...named, code: 'returning' }],
    changed: [],
    transition: [{ code: 'echo', halves }, { code: 'branch-reversal', halves },
      { code: 'body-reversal', from: '乾为天', to: '坤为地' }],
    lines: ['advance', 'retreat', 'return-generate', 'return-control', 'return-combine', 'return-clash', 'month-clash', 'day-clash',
      'fly-generates', 'hidden-generates', 'fly-controls', 'hidden-controls', 'fly-hidden-equal']
      .map(code => ({ ...line, code })),
  });
  document.body.innerHTML = '<div id="plate"><div id="summary"></div><div id="lines"></div></div>';
  const root = document.getElementById('plate');
  mountPlateRules({}, { root, summary: root.querySelector('#summary'), lines: root.querySelector('#lines') });
  return root;
}

test('each of the 20 displayed rules has an excerpt after its explanation and before a matching chapter link', () => {
  const root = showRules();
  const buttons = [...root.querySelectorAll('[data-plate-rule]')];
  expect(new Set(buttons.map(button => button.dataset.plateRule)).size).toBe(20);
  for (const button of buttons) {
    button.click();
    const region = document.getElementById(button.getAttribute('aria-controls'));
    const quote = region.querySelector('.plate-rule-excerpt');
    const source = region.querySelector('.plate-rule-source');
    expect(quote.querySelector('p').textContent).toMatch(/^「[^」]+」$/);
    expect(quote.textContent).not.toMatch(/undefined|null/);
    expect(quote.previousElementSibling.classList.contains('plate-rule-copy')).toBe(true);
    expect(quote.nextElementSibling).toBe(source);
    expect(source.textContent).toMatch(/^《增删卜易》· .+/);
    expect(quote.cite).toBe(source.href);
    expect(new URL(source.href).protocol).toBe('https:');
    expect(quote.querySelector('span').textContent.startsWith('原典参照')).toBe(
      ['hidden-controls', 'fly-hidden-equal'].includes(button.dataset.plateRule)
    );
  }
});

test('citations backed by the checked repository excerpts preserve the edition text and image page', () => {
  const root = showRules();
  for (const [rule, page] of [
    ['month-clash', monthPage], ['day-clash', dayPage], ['return-generate', changePage],
    ['return-combine', changePage], ['return-clash', changePage],
    ['return-control', changePage], ['advance', advancePage], ['retreat', advancePage],
    ['fly-generates', flyingPage], ['hidden-controls', flyingPage],
  ]) {
    root.querySelector(`[data-plate-rule="${rule}"]`).click();
    const quote = root.querySelector('.plate-rule-excerpt');
    expect(page.text).toContain(quote.querySelector('p').textContent.slice(1, -1));
    expect(quote.cite).toBe(`${page.provenance.source_url}#page=${page.locator.image_page}`);
  }
});

test('the help includes a complete offline calculation, verification and interpretation explanation', () => {
  const html = new DOMParser().parseFromString(readFileSync('index.html', 'utf8'), 'text/html');
  const help = html.querySelector('#onboardOverlay details#onboardVerification');
  expect(help.querySelector('summary').textContent).toBe('排盘与核验口径说明');
  const paragraphs = [...help.querySelectorAll('p')].map(paragraph => paragraph.textContent.trim());
  expect(paragraphs).toHaveLength(3);
  expect(paragraphs[0]).toMatch(/火珠林.*八宫纳甲.*增删卜易.*离线/);
  expect(paragraphs[1]).toMatch(/1,200.*自动化测试.*盘面引用/);
  expect(paragraphs[2]).toMatch(/吉凶.*应期.*人或模型.*流派分歧/);
});
