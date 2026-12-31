import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { isBossOrRaidFight, furyActionExpression, gameWatcherExpression } from '../src/fury-action.js';

test('Raid clica uma vez por chamada e só confirma a participação informada pelo jogo', () => {
  let clicks = 0;
  const button = {
    hidden: true, getAttribute: () => 'false', getClientRects: () => [{}],
    click: () => { clicks++; }
  };
  const raid = { aberta: { id: 15, fase: 'entrada', entrou: false } };
  const game = { v: { raid }, cmd() {} };
  const frame = { src: '/jogo/jogo.html', contentWindow: { RI: { jogo: game } },
    contentDocument: { querySelector: selector => selector.includes('raid-entrar') ? button : null } };
  const context = {
    URL, location: { origin: 'https://rubini.live', pathname: '/jogos/', href: 'https://rubini.live/jogos/' },
    document: { querySelectorAll: () => [frame] },
    window: { SITE: { estadoDaSessao: () => ({ logado: true, nick: 'conta' }) } },
    setInterval: () => 1, clearInterval() {}
  };
  const sync = (raidEnabled = true) => vm.runInNewContext(
    gameWatcherExpression({ raidEnabled, nickname: 'conta' }), context);
  sync();
  button.hidden = false;
  sync(false);
  assert.equal(clicks, 0);
  sync();
  assert.equal(sync().raidResults.length, 0);
  assert.equal(clicks, 1);
  const entries = [];
  context.window.__rubiniClearHistory = { game, recordAction: (...args) => {
    entries.push(args);
    return true;
  } };
  raid.aberta = { id: 15, fase: 'luta', entrou: true };
  const confirmed = sync().raidResults[0];
  assert.equal(confirmed.confirmed, true);
  assert.equal(confirmed.logged, true);
  assert.equal(sync().raidResults.length, 0);
  assert.equal(entries.length, 1);
  assert.equal(entries[0][0], 'raid');
  assert.equal(entries[0][1], 'confirmada');
  assert.equal(entries[0][2].raid, 15);
  raid.aberta = { id: 16, fase: 'entrada', entrou: false };
  sync();
  assert.equal(clicks, 2);
  raid.aberta = null;
  assert.equal(sync().raidResults[0].confirmed, false);
  assert.equal(entries.length, 2);
  assert.equal(entries[1][1], 'sem confirmação');
});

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
