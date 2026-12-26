import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { streamChestExpression } from '../src/stream-chest.js';

function fixture(command) {
  const chest = { resta_s: 120 }, listeners = [];
  const game = { v: { participacao: { bau: chest } }, cmd: command };
  const frame = { src: '/jogo/jogo.html', contentWindow: { RI: { jogo: game, ouvintesDeEvento: listeners } } };
  const context = { URL, Date, setTimeout, clearTimeout,
    window: { SITE: { estadoDaSessao: () => ({ logado: true, nick: 'Conta' }) } },
    location: { origin: 'https://rubini.live', pathname: '/jogos/', href: 'https://rubini.live/jogos/' },
    document: { querySelectorAll: () => [frame] } };
  return { game, chest, listeners, run: nick => vm.runInNewContext(streamChestExpression(nick), context) };
}

test('coleta o Stream Chest pelo comando do jogo e evita duplicação', async () => {
  const commands = [];
  const f = fixture(command => {
    commands.push(command.tipo);
    return { ok: true, eventos: [{ tipo: 'bau_pego', pontos: 100 }] };
  });
  assert.equal((await f.run('Outra')).status, 'unavailable');
  assert.equal((await f.run('Conta')).points, 100);
  assert.equal((await f.run('Conta')).status, 'waiting');
  f.game.v.participacao.bau = null;
  assert.equal((await f.run('Conta')).status, 'waiting');
  f.game.v.participacao.bau = { resta_s: 120 };
  assert.equal((await f.run('Conta')).status, 'collected');
  assert.deepEqual(commands, ['pegar_bau', 'pegar_bau']);
  assert.equal(f.listeners.length, 0);
});

test('não coleta baú de teste e aguarda resposta pendente', async () => {
  let finish, calls = 0;
  const f = fixture(() => { calls++; return { pendente: true, quandoChegar: cb => { finish = cb; } }; });
  f.chest.de_teste = true;
  assert.equal((await f.run('Conta')).status, 'waiting');
  f.chest.de_teste = false;
  const pending = f.run('Conta');
  assert.equal((await f.run('Conta')).status, 'waiting');
  finish({ ok: true, eventos: [{ tipo: 'bau_pego', pontos: 50 }] });
  assert.equal((await pending).points, 50);
  assert.equal(calls, 1);
});
