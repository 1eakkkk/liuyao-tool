// @vitest-environment node
import { test, expect } from 'vitest';
import fs from 'node:fs';
import { taskScopeRegressionContext } from '../../scripts/phase8/eval-task-scope-regression.js';
import { planQuery } from '../../src/knowledge/query-plan.js';
import { planTaskGate12 } from '../../src/knowledge/query-plan-v1.2.js';
import { planTaskGateScopeRevision } from '../../src/knowledge/query-plan-task-scope.js';

const { cases: taskCases, context } = taskScopeRegressionContext();
const queryCases = JSON.parse(fs.readFileSync(
  new URL('../../experiments/phase8/query-planning/benchmark.json', import.meta.url), 'utf8')).cases;

function checkPartition(plan, label) {
  const requested = plan.requested_concepts.map(x => x.concept_id);
  const decisions = [...plan.selected_concepts, ...plan.excluded_concepts.map(x => x.concept_id)];
  expect(new Set(requested).size, label).toBe(requested.length);
  expect(decisions.sort(), `${label} partition`).toEqual(requested.sort());

  const spanKey = ({ start, end }) => `${start}:${end}`;
  const unresolved = new Set(plan.unresolved_mentions.map(x => spanKey(x.question_span)));
  for (const request of plan.requested_concepts) {
    for (const span of [request.question_span, ...(request.additional_question_spans ?? [])]) {
      expect(unresolved, `${label} unresolved span`).not.toContain(spanKey(span));
    }
  }
}

test('each primary or alternative label partitions its own requests and keeps unresolved spans separate', () => {
  for (const item of [...queryCases, ...taskCases]) {
    checkPartition(item.primary_expected_plan, item.case_id);
    item.acceptable_plans.forEach((plan, i) => checkPartition(plan, `${item.case_id} alternative ${i}`));
  }
});

for (const [cases, planner] of [
  [queryCases, planQuery], [taskCases, planTaskGate12], [taskCases, planTaskGateScopeRevision]
]) {
  test(`${planner.name} partitions development requests without reusing unresolved spans`, () => {
    for (const item of cases.filter(x => x.split === 'development')) {
      checkPartition(planner(context(item)), item.case_id);
    }
  });
}

test('rejects extra exclusions, double decisions and unresolved primary or additional mentions', () => {
  const first = { start: 0, end: 2 }, second = { start: 4, end: 6 };
  const plan = {
    requested_concepts: [{ concept_id: 'advance', question_span: first, additional_question_spans: [second] }],
    selected_concepts: ['advance'], excluded_concepts: [], unresolved_mentions: []
  };
  for (const concept_id of ['retreat', 'advance']) {
    expect(() => checkPartition({ ...plan, excluded_concepts: [{ concept_id }] }, 'bad')).toThrow(/partition/);
  }
  for (const question_span of [first, second]) {
    expect(() => checkPartition({ ...plan, unresolved_mentions: [{ question_span }] }, 'bad')).toThrow(/unresolved span/);
  }
});
