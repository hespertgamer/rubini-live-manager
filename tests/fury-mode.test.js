import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { isBossOrRaidFight, furyActionExpression } from '../src/fury-action.js';

test('Fury restrito exige boss em luta ou raid com participação ativa', () => {
  assert.equal(isBossOrRaidFight({ e: { luta: { fase: 'lutando', onda: { tipo: 'boss' } } } }), true);
  assert.equal(isBossOrRaidFight({ e: { luta: { fase: 'andando', onda: { tipo: 'boss' } } } }), false);
  assert.equal(isBossOrRaidFight({ e: { raid: { aberta: { fase: 'luta', entrou: true } } } }), true);
  assert.equal(isBossOrRaidFight({ e: { raid: { aberta: { fase: 'luta', entrou: false } } } }), false);
  assert.equal(isBossOrRaidFight({}), false);
});

test('modo restrito não gasta Fury em combate comum', async () => {
  let calls = 0;
  const game = { e: { luta: { fase: 'lutando', onda: { tipo: 'comum' } } },
    v: { golpe: { pronto: true } }, cmd: () => { calls++; return { ok: true }; } };
  const frame = { src: '/jogo/jogo.html', contentWindow: { RI: { jogo: game } } };
  const context = { URL, location: { origin: 'https://rubini.live', pathname: '/jogos/',
    href: 'https://rubini.live/jogos/' }, document: { querySelectorAll: () => [frame] } };
  const restricted = () => vm.runInNewContext(furyActionExpression('boss_raid'), context);
  assert.equal((await restricted()).ok, false);
  assert.equal(calls, 0);
  game.e.luta.onda.tipo = 'boss';
  assert.equal((await restricted()).ok, true);
  assert.equal(calls, 1);
  game.e.luta.onda.tipo = 'comum';
  assert.equal((await vm.runInNewContext(furyActionExpression('all'), context)).ok, true);
  assert.equal(calls, 2);
});
