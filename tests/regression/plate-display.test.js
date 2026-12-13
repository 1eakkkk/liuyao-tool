import { afterEach, expect, test } from 'vitest';
import { buildCanonicalCast } from '../../src/core/normalize.js';
import { JIAZI60 } from '../../src/core/constants.js';
import { lineFromSum } from '../../src/core/physics.js';
import { loadHistory, saveHistory, HISTORY_MAX, LS_KEY_HISTORY } from '../../src/storage/history.js';
import { archiveUnifiedReading, savePlate } from '../../src/storage/unified-reading-history.js';
import { exportJournalBackup, parseJournalBackup, previewJournalImport, commitJournalImport } from '../../src/storage/journal-backup.js';

function chart(question = '下周如何准备面试？') {
  return buildCanonicalCast({
    question, lines: [9, 6, 6, 8, 6, 6].map(lineFromSum),
    calendar: {now:new Date('2026-10-09T12:00:00+08:00'), day:JIAZI60[0],
      ymh:{yearLabel:'丙午', monthLabel:'戊戌', hourLabel:'庚午'}, dateText:''},
  });
}

afterEach(() => localStorage.clear());

test.each(['', '安排面试\n要注意什么？'])('a saved plate round trips without an AI answer or a new cast (%s)', async question => {
  const cast = chart(question);
  const original = structuredClone(cast);
  const {id} = savePlate(cast);
  expect(savePlate(cast)).toEqual({id,existing:true});
  expect(cast).toEqual(original);
  const history = loadHistory();
  expect(history).toHaveLength(1);
  expect(history[0]).toMatchObject({id, question, type:'plate', turns:[{role:'user', text:question}]});
  expect(history[0].cast.canonical.lines).toEqual(cast.lines);
  const backup = await exportJournalBackup();
  localStorage.clear();
  expect(commitJournalImport(await previewJournalImport(await parseJournalBackup(backup)))).toBe(true);
  const [restored] = loadHistory();
  expect(restored.question).toBe(question);
  expect(restored.cast.canonical.meta.cast_id).toBe(cast.meta.cast_id);
  expect(restored.cast.canonical.lines).toEqual(cast.lines);
});

test('a reading updates the saved plate and does not overwrite an earlier reading', () => {
  const canonical = chart();
  const saved = savePlate(canonical);
  const session = {canonical, historyId:'reading-test', turns:[]};
  expect(archiveUnifiedReading(session, {question:canonical.question.text})).toBe(true);
  expect(session.historyId).toBe(saved.id);
  session.turns.push({question:canonical.question.text, text:'第一份解读', source:'external'});
  expect(archiveUnifiedReading(session)).toBe(true);
  expect(savePlate(canonical).existing).toBe(true);
  expect(loadHistory()).toHaveLength(1);
  expect(loadHistory()[0].turns[1].text).toBe('第一份解读');
  expect(archiveUnifiedReading({...session,historyId:'other'})).toBe(true);
  expect(loadHistory()).toHaveLength(2);
});

test('reading a saved untitled plate fills in the question only for the same cast', () => {
  const canonical = chart('');
  const saved = savePlate(canonical);
  const other = chart('');
  const keep = savePlate(other);
  canonical.question.text = '这周如何安排学习？';
  const session = {canonical, historyId:'reading-next', turns:[]};
  expect(archiveUnifiedReading(session, {question:canonical.question.text})).toBe(true);
  expect(session.historyId).toBe(saved.id);
  expect(loadHistory().map(r => [r.id, r.question])).toEqual([[saved.id, canonical.question.text], [keep.id, '']]);
  const edited = structuredClone(canonical);
  edited.question.text = '换一件事';
  expect(savePlate(edited).existing).toBe(false);
  expect(loadHistory()[0].question).toBe(canonical.question.text);
});

test('unsupported old snapshots cannot prevent a new save or be mistaken for this cast', () => {
  const old = {id:'old', type:'plate', cast:{canonical:{}}, question:'老记录'};
  saveHistory([old]);
  const canonical = chart('老记录');
  const saved = savePlate(canonical);
  expect(saved.existing).toBe(false);
  expect(archiveUnifiedReading({canonical, historyId:'reading-next', turns:[]}, {question:'老记录'})).toBe(true);
  expect(loadHistory()[0]).toEqual(old);
  expect(loadHistory()[1].id).toBe(saved.id);
});

test('no silent eviction or overwrite on full or unreadable storage', () => {
  saveHistory(Array.from({length:HISTORY_MAX},(_,i)=>({id:String(i), question:String(i)})));
  const before = localStorage.getItem(LS_KEY_HISTORY);
  expect(savePlate(chart()).error).toMatch(/已满/);
  expect(localStorage.getItem(LS_KEY_HISTORY)).toBe(before);
  localStorage.setItem(LS_KEY_HISTORY, '{invalid');
  expect(savePlate(chart()).error).toBeTruthy();
  expect(localStorage.getItem(LS_KEY_HISTORY)).toBe('{invalid');
});
