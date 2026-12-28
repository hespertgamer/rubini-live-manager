import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readyBossChests, chestHuntExpression } from '../src/chest-hunt.js';
import { HuntMonitor } from '../src/hunt.js';

const fixture = () => ({
  N: { fases: { por_regiao: 10 }, bau_do_boss: { ligado: true, cargas_maximas: 3, recarga_horas: 4 } },
  e: { fase: { atual: 12, maxima: 34, auto: true }, bau_do_boss: { relogio_s: 30000,
    regioes: { '1': { cargas: 0, marca_s: 20000 }, '2': { cargas: 1, marca_s: 15000 } } } },
  v: { fase: { atual: 12 } }
});

test('seleciona somente finais liberados com cargas disponíveis', () => {
  const game = fixture();
  assert.deepEqual(readyBossChests(game), [
    { episode: 3, phase: 30, charges: 3 }, { episode: 2, phase: 20, charges: 2 }
  ]);
  game.e.bau_do_boss.relogio_s = 34400;
  assert.equal(readyBossChests(game).find(c => c.episode === 1).charges, 1);
  game.N.bau_do_boss.ligado = false;
  assert.deepEqual(readyBossChests(game), []);
});

test('bloqueia avanço e revalida cargas antes de mudar a fase', async () => {
  const game = fixture(), commands = [];
  game.cmd = c => {
    commands.push(c);
    if (c.tipo === 'avancar_sozinho') game.e.fase.auto = false;
    if (c.tipo === 'ir_para_fase') game.e.fase.atual = game.v.fase.atual = c.fase;
    return { ok: true };
  };
  const frame = { src: '/jogo/jogo.html', contentWindow: { RI: { jogo: game } } };
  const context = { URL, window: { SITE: { estadoDaSessao: () => ({ logado: true, nick: 'Conta' }) } },
    location: { origin: 'https://rubini.live', pathname: '/jogos/', href: 'https://rubini.live/jogos/' },
    document: { querySelectorAll: () => [frame] } };
  const call = (action, extra = {}) => vm.runInNewContext(chestHuntExpression(action, { nickname: 'Conta', ...extra }), context);
  assert.equal((await call('move', { from: 12, phase: 40 })).ok, false);
  assert.equal((await call('move', { from: 12, phase: 30 })).ok, true);
  assert.deepEqual(commands.map(c => c.tipo), ['avancar_sozinho', 'ir_para_fase']);
  assert.equal((await call('move', { from: 30, phase: 12, restore: true })).ok, false);
});

test('hunt mantém o episódio até consumir as cargas e volta à origem ao terminar', async () => {
  let snapshot = { ok: true, current: 12, auto: false, enabled: true, perEpisode: 10,
    chests: [{ episode: 3, phase: 30, charges: 2 }, { episode: 2, phase: 20, charges: 1 }] };
  const moves = [];
  const monitor = new HuntMonitor({}, async (_page, expression) => {
    if (expression.includes(')("read"')) return snapshot;
    // Expressions include the serialized request after the bridge function.
    const match = expression.match(/\)\("(read|move)",(\{[^]*?\}),\(/);
    if (match?.[1] === 'read') return snapshot;
    const request = JSON.parse(match[2]); moves.push(request); snapshot.current = request.phase;
    return { ok: true };
  });
  const state = { identity: { nickname: 'Conta' } }, account = { huntMode: 'chests', gameNickname: 'Conta' };
  await monitor.tick('a', {}, account, state);
  assert.equal(snapshot.current, 30);
  snapshot.chests[0].charges = 1;
  await monitor.tick('a', {}, account, state);
  assert.equal(moves.length, 1);
  snapshot.chests.shift();
  await monitor.tick('a', {}, account, state);
  assert.equal(snapshot.current, 20);
  snapshot.chests = [];
  await monitor.tick('a', {}, account, state);
  assert.equal(snapshot.current, 12);
  assert.equal(moves.at(-1).restore, true);
});
