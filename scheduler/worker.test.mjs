import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkAndRefresh } from './worker.mjs';

const now = 1793000000000;
const minutesAgo = minutes => new Date(now - minutes * 60000).toISOString();
const makeRun = (status, createdMinutesAgo, startedMinutesAgo = createdMinutesAgo) => ({
  status,
  created_at: minutesAgo(createdMinutesAgo),
  ...(status === 'in_progress' ? { run_started_at: minutesAgo(startedMinutesAgo) } : {}),
});

for (const scenario of [
  { name: 'fresh image skips GitHub', imageAge: 10, runs: [], action: 'fresh', count: 1 },
  { name: 'stale image dispatches', imageAge: 40, runs: [], action: 'dispatched', count: 3 },
  { name: 'recent queued run prevents duplicate', imageAge: 40, runs: [makeRun('queued', 10)], action: 'already-running', count: 2 },
  { name: 'stale queued run does not block recovery', imageAge: 40, runs: [makeRun('queued', 4 * 24 * 60)], action: 'dispatched', count: 3 },
  { name: 'recent in-progress run prevents duplicate', imageAge: 40, runs: [makeRun('in_progress', 20)], action: 'already-running', count: 2 },
  { name: 'stalled in-progress run does not block recovery', imageAge: 40, runs: [makeRun('in_progress', 120)], action: 'dispatched', count: 3 },
  { name: 'unavailable image recovers', imageAge: null, runs: [], action: 'dispatched', count: 3 },
]) test(scenario.name, async () => {
  const calls = [];
  const mock = async (url, options) => {
    calls.push(url);
    if (url.includes('manifest.json')) return scenario.imageAge === null ? new Response('', { status: 503 }) : Response.json({ generatedAt: now - scenario.imageAge * 60000 });
    assert.equal(options.headers.Authorization, 'Bearer test');
    if (url.includes('/runs?')) return Response.json({ workflow_runs: scenario.runs });
    assert.equal(options.method, 'POST');
    assert.deepEqual(JSON.parse(options.body), { ref: 'main' });
    return new Response(null, { status: 204 });
  };
  assert.equal((await checkAndRefresh({ GITHUB_TOKEN: 'test' }, mock, now)).action, scenario.action);
  assert.equal(calls.length, scenario.count);
});

test('GitHub rejection is reported as failure', async () => {
  await assert.rejects(checkAndRefresh({ GITHUB_TOKEN: 'test' }, async url => url.includes('manifest') ? Response.json({ generatedAt: 1 }) : new Response('', { status: 401 }), now), /GitHub 401/);
});
