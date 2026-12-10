import assert from 'node:assert/strict';
import test from 'node:test';
import { deployCommit } from './deploy-render-production.mjs';

const sha = 'a'.repeat(40);
const config = {
  RENDER_API_KEY: 'synthetic',
  RENDER_SERVICE_ID: 'srv-test',
  GITHUB_SHA: sha,
};
const json = (body, status = 200) => Response.json(body, { status });

test('requests the exact SHA once and follows the returned ID until it is live', async () => {
  const calls = [];
  const responses = [json({ id: 'dep-test' }, 202), json({ status: 'queued' }), json({
    status: 'live', commit: { id: sha },
  })];
  const id = await deployCommit(config, {
    request: async (url, options) => { calls.push([url, options]); return responses.shift(); },
    wait: async () => {},
  });
  assert.equal(id, 'dep-test');
  assert.equal(calls.length, 3);
  assert.equal(calls[0][1].method, 'POST');
  assert.deepEqual(JSON.parse(calls[0][1].body), { commitId: sha });
  assert.match(calls[1][0], /\/srv-test\/deploys\/dep-test$/);
  assert.equal(calls[2][0], calls[1][0]);
});

test('rejects a successful HTTP response with a non-JSON body without polling', async () => {
  await assert.rejects(deployCommit(config, {
    request: async () => new Response('accepted', { status: 202 }),
  }), /respuesta que no es JSON/);
});

test('rejects a queued response without a deploy ID', async () => {
  await assert.rejects(deployCommit(config, {
    request: async () => json({}, 202),
  }), /ID de despliegue verificable/);
});

test('rejects a live deploy whose SHA differs from the requested SHA', async () => {
  const responses = [json({ id: 'dep-test' }, 201), json({ status: 'live', commit: { id: 'b'.repeat(40) } })];
  await assert.rejects(deployCommit(config, { request: async () => responses.shift() }), /SHA Live.*difiere/);
});

test('fails on a terminal deployment failure', async () => {
  const responses = [json({ id: 'dep-test' }, 201), json({ status: 'update_failed' })];
  await assert.rejects(deployCommit(config, { request: async () => responses.shift() }), /update_failed/);
});

test('reports an HTTP failure without printing the response body', async () => {
  await assert.rejects(deployCommit(config, {
    request: async () => new Response('server response body', { status: 401 }),
  }), /^Error: Render devolvió HTTP 401 al solicitar el despliegue\.$/);
});
