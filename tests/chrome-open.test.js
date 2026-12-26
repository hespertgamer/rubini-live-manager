import test from 'node:test';
import assert from 'node:assert/strict';
import { openProfile } from '../src/chrome.js';

function fixture(overrides = {}) {
  const calls = [];
  const deps = {
    endpoint: async () => null, running: async () => false,
    start: async (_p, debug) => calls.push(['start', debug]),
    wait: async () => ({ port: 1234 }), close: async () => calls.push(['close']),
    pages: async () => [], focus: async () => calls.push(['focus']),
    create: async () => calls.push(['create']), ...overrides
  };
  return { calls, run: restart => openProfile('profile', restart, deps) };
}

test('abre com monitoramento e confirma o endpoint', async () => {
  const f = fixture();
  assert.deepEqual(await f.run(false), { ok: true });
  assert.deepEqual(f.calls, [['start', true]]);
});

test('não informa sucesso quando Chrome encaminha a abertura a um perfil sem DevTools', async () => {
  const f = fixture({ wait: async () => null });
  assert.deepEqual(await f.run(false), { requiresRestart: true });
  assert.deepEqual(f.calls, [['start', true]]);
});

test('reinicia perfil normal somente após autorização', async () => {
  const f = fixture({ running: async () => true });
  assert.deepEqual(await f.run(false), { requiresRestart: true });
  assert.deepEqual(f.calls, []);
  assert.deepEqual(await f.run(true), { ok: true });
  assert.deepEqual(f.calls, [['close'], ['start', true]]);
});

test('reutiliza Chrome monitorado e cria aba quando necessário', async () => {
  const f = fixture({ endpoint: async () => ({ port: 1234 }) });
  assert.deepEqual(await f.run(false), { ok: true });
  assert.deepEqual(f.calls, [['create']]);
  const g = fixture({ endpoint: async () => ({ port: 1234 }), pages: async () => ['page'] });
  await g.run(false);
  assert.deepEqual(g.calls, [['focus']]);
});
