import { Buffer } from 'node:buffer';
import { createPrivateKey, sign } from 'node:crypto';
import './answer-key.js';

const ACCESS_TOKEN_MARGIN_MS = 120_000;
const MAX_SAVE_BYTES = 60 * 1024;
const SLOT = /^[0-9]{2}$/;
const REVISION = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ANSWER = /^[ABCD]$/;
const PUBLIC_RANK_TTL = 15;
let appCredentials;

function error(status, code, message) {
  return Object.assign(new Error(message), { status, code });
}

function response(data, status = 200) {
  return Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
}

function jsonSize(value) {
  return new TextEncoder().encode(JSON.stringify(value)).length;
}

async function readRequest(request) {
  const reader = request.body?.getReader();
  if (!reader) throw error(400, 'invalid', '缺少请求内容。');
  const decoder = new TextDecoder();
  let size = 0;
  let text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_SAVE_BYTES + 4096) {
      await reader.cancel();
      throw error(413, 'large', '存档过大，请先导出备份。');
    }
    text += decoder.decode(value, { stream: true });
  }
  try {
    return JSON.parse(text + decoder.decode());
  } catch {
    throw error(400, 'invalid', '存档格式有误。');
  }
}

const answerSets = new Map();
for (const [id, set, answer] of globalThis.PRACTICE_ANSWER_KEY) {
  if (!answerSets.has(set)) answerSets.set(set, new Map());
  answerSets.get(set).set(id, answer);
}

function scoreCompletions(completions) {
  if (!Array.isArray(completions) || completions.length > answerSets.size) {
    throw error(400, 'invalid', '题集完成记录格式有误。');
  }
  const scored = {};
  for (const item of completions) {
    const set = item?.set;
    const expected = answerSets.get(set);
    const answers = item?.answers;
    if (!expected || scored[set] || !REVISION.test(item.roundId ?? '') ||
        !answers || Array.isArray(answers) || typeof answers !== 'object' ||
        Object.keys(answers).length !== expected.size) {
      throw error(400, 'invalid', '只可提交完整题集的成绩。');
    }
    let correct = 0;
    for (const [id, answer] of expected) {
      if (!Object.hasOwn(answers, id) || typeof answers[id] !== 'string' || !ANSWER.test(answers[id])) {
        throw error(400, 'invalid', '只可提交完整题集的成绩。');
      }
      if (answers[id] === answer) correct++;
    }
    scored[set] = { correct, total: expected.size, roundId: item.roundId };
  }
  return scored;
}

function normalizeWrite(body) {
  if (!body?.progress || typeof body.progress !== 'object' || Array.isArray(body.progress) ||
      !REVISION.test(body.writeId ?? '') ||
      !(body.revision === null || REVISION.test(body.revision ?? ''))) {
    throw error(400, 'invalid', '存档格式有误。');
  }
  if (jsonSize(body.progress) > MAX_SAVE_BYTES) throw error(413, 'large', '存档过大，请先导出备份。');
  const nickname = typeof body.nickname === 'string' ? body.nickname.trim() : '';
  if (nickname.length > 20 || /[\x00-\x1f\x7f]/.test(nickname)) {
    throw error(400, 'invalid', '昵称最多 20 个字符。');
  }
  return {
    revision: body.revision,
    writeId: body.writeId,
    progress: body.progress,
    nickname,
    scores: scoreCompletions(body.completions ?? []),
    backfill: scoreCompletions(body.backfill ?? [])
  };
}

function headers(token) {
  return {
    Authorization: 'Bearer ' + token,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'python-final-practice-cloud'
  };
}

async function githubToken(env, requestFetch) {
  if (env.GITHUB_TOKEN) return env.GITHUB_TOKEN;
  if (!env.GITHUB_APP_ID || !env.GITHUB_APP_INSTALLATION_ID || !env.GITHUB_APP_PRIVATE_KEY) {
    throw error(503, 'unavailable', '同步服务尚未配置 GitHub 授权。');
  }
  if (appCredentials?.expiresAt > Date.now() + ACCESS_TOKEN_MARGIN_MS) return appCredentials.token;
  const now = Math.floor(Date.now() / 1000);
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const input = encode({ alg: 'RS256', typ: 'JWT' }) + '.' +
    encode({ iat: now - 60, exp: now + 8 * 60, iss: env.GITHUB_APP_ID });
  const privateKey = createPrivateKey(env.GITHUB_APP_PRIVATE_KEY.replace(/\\n/g, '\n'));
  const jwt = input + '.' + sign('RSA-SHA256', Buffer.from(input), privateKey).toString('base64url');
  const result = await requestFetch(
    'https://api.github.com/app/installations/' + env.GITHUB_APP_INSTALLATION_ID + '/access_tokens',
    { method: 'POST', headers: { ...headers(jwt), 'Content-Type': 'application/json' },
      body: JSON.stringify({ repositories: [env.GITHUB_REPOSITORY.split('/')[1]], permissions: { contents: 'write' } }) }
  );
  if (!result.ok) throw error(503, 'unavailable', '暂时无法连接存档仓库。');
  const data = await result.json();
  appCredentials = { token: data.token, expiresAt: Date.parse(data.expires_at) };
  return appCredentials.token;
}

function makeStore(env, requestFetch) {
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(env.GITHUB_REPOSITORY ?? '')) {
    throw error(503, 'unavailable', '同步服务尚未配置存档仓库。');
  }
  const repoUrl = 'https://api.github.com/repos/' + env.GITHUB_REPOSITORY;
  const branch = env.GITHUB_BRANCH || 'main';

  return {
    async checkPrivate() {
      const token = await githubToken(env, requestFetch);
      const result = await requestFetch(repoUrl, { headers: headers(token) });
      if (!result.ok || (await result.json()).private !== true) {
        throw error(503, 'unavailable', '同步服务只允许使用私有存档仓库。');
      }
    },

    async read(shard) {
      const token = await githubToken(env, requestFetch);
      const result = await requestFetch(repoUrl + '/contents/archives/' + shard + '.json?ref=' + encodeURIComponent(branch),
        { headers: headers(token) });
      if (result.status === 404) return { sha: null, slots: {} };
      if (!result.ok) throw error(503, 'unavailable', '暂时无法读取存档。');
      const data = await result.json();
      if (data.encoding !== 'base64') throw error(503, 'unavailable', '暂时无法读取存档。');
      return { sha: data.sha, slots: JSON.parse(Buffer.from(data.content, 'base64').toString('utf8')) };
    },

    async write(shard, slots, sha) {
      const token = await githubToken(env, requestFetch);
      const content = Buffer.from(JSON.stringify(slots)).toString('base64');
      const result = await requestFetch(repoUrl + '/contents/archives/' + shard + '.json', {
        method: 'PUT',
        headers: { ...headers(token), 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: 'Update practice archives ' + shard, content, branch, ...(sha ? { sha } : {}) })
      });
      if (result.status === 409 || result.status === 422) return false;
      if (!result.ok) throw error(503, 'unavailable', '暂时无法写入存档。');
      return true;
    }
  };
}

function publicBoard(shards) {
  return [...answerSets.keys()].map((set) => {
    const entries = shards.flatMap(({ slots }) => Object.entries(slots).flatMap(([slot, entry]) => {
      const score = entry.scores?.[set];
      if (!score) return [];
      return [{ nickname: entry.nickname || '存档 ' + slot, correct: score.correct, total: score.total }];
    })).sort((a, b) => b.correct - a.correct || a.nickname.localeCompare(b.nickname, 'zh-CN'));
    let rank = 0;
    return { set, entries: entries.map((item, index) => {
      if (!index || item.correct !== entries[index - 1].correct) rank = index + 1;
      return { rank, ...item };
    }) };
  });
}

function publicArchive(entry) {
  return { revision: entry.revision, updatedAt: entry.updatedAt, nickname: entry.nickname, progress: entry.progress };
}

async function writeArchive(store, slot, body) {
  const next = normalizeWrite(body);
  const shard = slot[0];
  await store.checkPrivate();
  for (let attempt = 0; attempt < 3; attempt++) {
    const { sha, slots } = await store.read(shard);
    const prior = slots[slot];
    if (prior?.revision === next.writeId) return response(publicArchive(prior));
    if ((prior?.revision ?? null) !== next.revision) {
      return response({ code: 'conflict', message: '云端存档已更新。', archive: prior ? publicArchive(prior) : null }, 409);
    }
    const scores = { ...prior?.scores };
    for (const [set, score] of Object.entries(next.scores)) {
      if (!scores[set] || scores[set].roundId !== score.roundId) scores[set] = score;
    }
    for (const [set, score] of Object.entries(next.backfill)) {
      if (!scores[set]) scores[set] = score;
    }
    const archive = {
      revision: next.writeId, updatedAt: new Date().toISOString(), progress: next.progress,
      nickname: next.nickname, scores
    };
    slots[slot] = archive;
    if (await store.write(shard, slots, sha)) return response(publicArchive(archive), prior ? 200 : 201);
  }
  throw error(503, 'busy', '存档正忙，请稍后重试。');
}

export function createHandler({ storage = makeStore, requestFetch = fetch } = {}) {
  return async function handle(request, env, ctx) {
    const origin = request.headers.get('Origin');
    const allowed = (env.FRONTEND_ORIGINS || '').split(',').map((value) => value.trim());
    if (origin && !allowed.includes(origin)) return response({ code: 'origin', message: '此来源无法访问同步服务。' }, 403);
    const cors = origin ? {
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Headers': 'Content-Type',
      'Access-Control-Allow-Methods': 'GET,PUT,OPTIONS',
      Vary: 'Origin'
    } : {};
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    const url = new URL(request.url);
    let result;
    try {
      const route = url.pathname.match(/^\/api\/archive\/([^/]+)$/);
      if (url.pathname === '/api/leaderboard' && request.method === 'GET') {
        const cache = globalThis.caches?.default;
        const cacheRequest = new Request(url.origin + '/api/leaderboard');
        result = await cache?.match(cacheRequest);
        if (!result) {
          const store = storage(env, requestFetch);
          await store.checkPrivate();
          const shards = await Promise.all(Array.from({ length: 10 }, (_, i) => store.read(String(i))));
          result = Response.json({ sets: publicBoard(shards) }, {
            headers: { 'Cache-Control': 'public, max-age=' + PUBLIC_RANK_TTL }
          });
          if (cache && ctx) ctx.waitUntil(cache.put(cacheRequest, result.clone()));
        }
      } else if (route && SLOT.test(route[1]) && (request.method === 'GET' || request.method === 'PUT')) {
        const store = storage(env, requestFetch);
        const slot = route[1];
        if (request.method === 'GET') {
          await store.checkPrivate();
          const { slots } = await store.read(slot[0]);
          result = slots[slot] ? response(publicArchive(slots[slot])) : response({ code: 'empty' }, 404);
        } else {
          const ip = request.headers.get('CF-Connecting-IP');
          if (env.ARCHIVE_WRITE_LIMITER && ip &&
              !(await env.ARCHIVE_WRITE_LIMITER.limit({ key: ip + ':' + slot })).success) {
            throw error(429, 'busy', '同步请求较多，请稍后再试。');
          }
          result = await writeArchive(store, slot, await readRequest(request));
        }
      } else {
        result = response({ code: 'route', message: '地址不存在。' }, 404);
      }
    } catch (err) {
      result = response({ code: err.code || 'unavailable', message: err.status ? err.message : '同步服务暂时不可用。' }, err.status || 503);
    }
    const out = new Response(result.body, result);
    for (const [key, value] of Object.entries(cors)) out.headers.set(key, value);
    return out;
  };
}

export default { fetch: createHandler() };
