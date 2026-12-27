import test from 'node:test';
import assert from 'node:assert/strict';
import { discoverChromeProfiles, openLoginProfile, openProfile, parseChromeProcess } from '../src/chrome.js';

test('reconhece um novo perfil Chrome com espaços, acentos e porta dinâmica', () => {
  const profile = 'C:\\Usuários\\João Silva\\Rubini';
  assert.deepEqual(parseChromeProcess(`chrome.exe --user-data-dir "${profile}" --remote-debugging-port=0`),
    { profile, port: 0 });
});

test('descobre apenas perfis explícitos com porta de depuração ou arquivo de conexão', async () => {
  const processes = async () => [
    { parsed: null },
    { parsed: { profile: 'comum', port: null } },
    { parsed: { profile: 'dinamico', port: 0 } },
    { parsed: { profile: 'arquivo', port: null } },
    { parsed: { profile: 'dinamico', port: 0 } }
  ];
  const readPort = async profile => profile === 'arquivo' ? { port: 1234 } : null;
  const result = await discoverChromeProfiles({ processes, readPort });
  assert.deepEqual(result.profiles, ['dinamico', 'arquivo']);
});

function fixture(overrides = {}) {
  const calls = [];
  const deps = {
    endpoint: async () => null, running: async () => false,
    start: async (profile, debug) => calls.push(['start', debug]),
    wait: async () => ({ port: 1234 }), close: async () => calls.push(['close']),
    pages: async () => [], focus: async () => calls.push(['focus']),
    create: async () => calls.push(['create']), ...overrides
  };
  return { calls, run: restart => openProfile('profile', restart, deps),
    login: restart => openLoginProfile('profile', restart, deps) };
}

test('login manual pede autorização antes de reabrir o perfil sem depuração', async () => {
  const f = fixture({ endpoint: async () => ({ port: 1234 }) });
  assert.deepEqual(await f.login(false), { requiresRestart: true });
  assert.deepEqual(f.calls, []);
  assert.deepEqual(await f.login(true), { ok: true });
  assert.deepEqual(f.calls, [['close'], ['start', false]]);
});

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
