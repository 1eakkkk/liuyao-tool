import { test, expect, vi } from 'vitest';
import { createRequire } from 'node:module';
import { createCoinWorld, advanceCoinWorld } from '../../src/core/physics.js';
import { advanceCastCoinWorld } from '../../src/core/physical-settlement.js';
const require = createRequire(import.meta.url);
const { baseline } = require('./harness.cjs');

test('six physical rounds preserve the original settling result and step count', () => {
  const original = baseline();
  vi.stubGlobal('CANNON', original.window.CANNON);
  try {
    for (let round = 0; round < 6; round++) {
      const input = { phase: 1.2, duration: .35, distance: 180, vx: 240, vy: -150 };
      const old = original.window.createCoinWorld(input, round), current = createCoinWorld(input, round);
      let resultOld, resultNew;
      for (let step = 0; step < 2400; step++) {
        resultOld = original.window.advanceCoinWorld(old);
        resultNew = advanceCoinWorld(current);
        expect(JSON.parse(JSON.stringify(resultNew))).toEqual(JSON.parse(JSON.stringify(resultOld)));
        if (resultOld) break;
      }
      expect(resultNew).toBeTruthy();
      expect(current.steps).toBe(old.steps);
    }
  } finally { vi.unstubAllGlobals(); original.window.close(); }
}, 30000);


test('a reproducible edge-standing coin is rejected and a fresh physical throw can settle', () => {
  const original = baseline(); vi.stubGlobal('CANNON', original.window.CANNON);
  const settle = input => { const sim=createCoinWorld(input,1); let result; do { result=advanceCastCoinWorld(sim); } while(!result); return result; };
  try {
    const input={phase:7*.47,duration:.05,distance:0,vx:0,vy:0};
    expect(settle(input)).toEqual({retry:true});
    const next=settle({...input,phase:input.phase+.731,duration:input.duration+.413});
    expect(next.line.coins).toHaveLength(3);
    expect(next.line.sum).toBe(next.line.coins.reduce((sum,face)=>sum+(face==='字'?2:3),0));
  } finally { vi.unstubAllGlobals(); original.window.close(); }
},30000);

test('overlapping coins with stable readable faces settle before the old timeout', () => {
  const original = baseline();
  vi.stubGlobal('CANNON', original.window.CANNON);
  const input = { phase:.47, duration:.05+.173, distance:19, vx:-283, vy:-271 };
  const settle = (sim, advance) => { let result; do { result = advance(sim); } while (!result); return result; };
  try {
    const old = original.window.createCoinWorld(input, 1);
    expect(settle(old, original.window.advanceCoinWorld)).toEqual({retry:true});
    expect(old.steps).toBe(2400);
    const current = createCoinWorld(input, 1);
    expect(settle(current, advanceCastCoinWorld)).toEqual({
      line: {sum:8, coins:['字','背','背'], yang:false, moving:false},
    });
    expect(current.steps).toBeLessThan(old.steps);
  } finally { vi.unstubAllGlobals(); original.window.close(); }
},30000);
