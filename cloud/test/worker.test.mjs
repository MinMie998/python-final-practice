import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createHandler } from '../worker.mjs';
import { makeMemoryStore } from './local-server.mjs';

const origin = 'https://minmie998.github.io';
const key = globalThis.PRACTICE_ANSWER_KEY;
const answers = (set) => Object.fromEntries(key.filter((item) => item[1] === set).map(([id, _, answer]) => [id, answer]));

function fixture(storage = makeMemoryStore()) {
  const handle = createHandler({ storage: () => storage });
  const env = { FRONTEND_ORIGINS: origin };
  function rq(path, body, requestOrigin = origin) {
    return handle(new Request('https://example.test/api/' + path, {
      method: body ? 'PUT' : 'GET',
      headers: { Origin: requestOrigin, 'Content-Type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {})
    }), env);
  }
  return { rq };
}

const payload = (overrides = {}) => ({
  revision: null, writeId: randomUUID(), progress: { progDrafts: { example: 'print(42)' } }, ...overrides
});

test('empty slots, creation, retries, multiple devices and CORS', async () => {
  const { rq } = fixture();
  assert.equal((await rq('archive/06')).status, 404);
  const first = payload();
  assert.equal((await rq('archive/06', first)).status, 201);
  assert.equal((await rq('archive/06', first)).status, 200);
  assert.equal((await (await rq('archive/06')).json()).progress.progDrafts.example, 'print(42)');
  assert.equal((await rq('archive/26', payload())).status, 201);
  assert.equal((await rq('archive/06', payload())).status, 409);
  assert.equal((await rq('archive/06', payload({ revision: first.writeId }), 'https://other.example')).status, 403);
  assert.equal((await rq('archive/../06')).status, 404);
});

test('valid answers are scored, incomplete sets are rejected, latest ranks replace earlier ranks', async () => {
  const { rq } = fixture();
  const full = { set: 1, answers: answers(1), roundId: randomUUID() };
  const partial = { ...full, answers: Object.fromEntries(Object.entries(full.answers).slice(1)) };
  assert.equal((await rq('archive/06', payload({ completions: [partial] }))).status, 400);
  const first = payload({ nickname: '测试一', completions: [full] });
  assert.equal((await rq('archive/06', first)).status, 201);
  assert.equal((await rq('archive/26', payload({ nickname: '测试二', completions: [full] }))).status, 201);
  const tied = (await (await rq('leaderboard')).json()).sets[0].entries;
  assert.equal(tied.length, 2);
  assert(tied.every((entry) => entry.correct === 50 && entry.total === 50 && entry.rank === 1));
  const lower = { set: 1, answers: { ...full.answers }, roundId: randomUUID() };
  const any = Object.keys(lower.answers)[0];
  lower.answers[any] = lower.answers[any] === 'A' ? 'B' : 'A';
  assert.equal((await rq('archive/06', payload({
    nickname: '测试一', revision: first.writeId, completions: [lower]
  }))).status, 200);
  const board = await (await rq('leaderboard')).json();
  assert.equal(board.sets[0].entries[1].correct, 49);
  assert.deepEqual(board.sets[0].entries[1], { rank: 2, nickname: '测试一', correct: 49, total: 50 });
  assert.equal(board.sets[1].entries.length, 0);
  assert(!JSON.stringify(board).includes('progDrafts'));
});

test('concurrent writes in different slots preserve both; same-slot races produce a conflict', async () => {
  const { rq } = fixture();
  const results = await Promise.all([rq('archive/01', payload()), rq('archive/02', payload())]);
  assert(results.every((response) => response.status === 201));
  const entry = await (await rq('archive/02')).json();
  const same = await Promise.all([rq('archive/02', payload({ revision: entry.revision })),
    rq('archive/02', payload({ revision: entry.revision }))]);
  assert.deepEqual(same.map((res) => res.status).sort(), [200, 409]);
});

test('GitHub adapter refuses public repositories and uses same-file revisions', async () => {
  let privateRepo = false;
  let file = null;
  const env = { FRONTEND_ORIGINS: origin, GITHUB_REPOSITORY: 'example/saves', GITHUB_TOKEN: 'test' };
  const handle = createHandler({ requestFetch: async (url, opts) => {
    assert.equal(opts.headers.Authorization, 'Bearer test');
    if (url === 'https://api.github.com/repos/example/saves') return Response.json({ private: privateRepo });
    if (opts.method === 'PUT') {
      const data = JSON.parse(opts.body);
      assert.equal(data.sha, file?.sha);
      file = { sha: randomUUID(), content: data.content, encoding: 'base64' };
      return Response.json({}, { status: 201 });
    }
    return file ? Response.json(file) : Response.json({}, { status: 404 });
  } });
  const put = (data) => handle(new Request('https://example.test/api/archive/06', {
    method: 'PUT', body: JSON.stringify(data)
  }), env);
  const entry = payload();
  assert.equal((await put(entry)).status, 503);
  assert.equal(file, null);
  privateRepo = true;
  assert.equal((await put(entry)).status, 201);
  assert.equal((await put(payload({ revision: entry.writeId }))).status, 200);
});

test('server grading follows the published question bank', async () => {
  const script = await readFile(new URL('../../data/choices.js', import.meta.url), 'utf8');
  const bank = JSON.parse(script.slice(script.indexOf('[')).trim().replace(/;$/, ''));
  assert.deepEqual(key, bank.map(({ id, set, answer }) => [id, set, answer]));
});

test('complete imported results fill empty ranks and preserve newer recorded rounds', async () => {
  const { rq } = fixture();
  const correct = { set: 1, answers: answers(1), roundId: randomUUID() };
  const first = payload({ backfill: [correct] });
  assert.equal((await rq('archive/26', first)).status, 201);
  assert.equal((await (await rq('leaderboard')).json()).sets[0].entries[0].correct, 50);

  const later = { set: 1, answers: { ...correct.answers }, roundId: randomUUID() };
  const id = Object.keys(later.answers)[0];
  later.answers[id] = later.answers[id] === 'A' ? 'B' : 'A';
  const retry = payload({ revision: first.writeId, completions: [later], backfill: [correct] });
  assert.equal((await rq('archive/26', retry)).status, 200);
  assert.equal((await rq('archive/26', payload({ revision: retry.writeId, backfill: [correct] }))).status, 200);
  assert.equal((await (await rq('leaderboard')).json()).sets[0].entries[0].correct, 49);
});
