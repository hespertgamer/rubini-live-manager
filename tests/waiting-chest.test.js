import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { waitingChestExpression } from '../src/waiting-chest.js';

function fixture(cmd) {
  const game = { v: { bau_espera: { pronto: false, falta_s: 120 } }, cmd };
  const frame = { src: '/jogo/jogo.html', contentWindow: { RI: { jogo: game } } };
  const context = { URL, Date, setTimeout, clearTimeout,
    location: { origin: 'https://rubini.live', pathname: '/jogos/', href: 'https://rubini.live/jogos/' },
    window: { SITE: { estadoDaSessao: () => ({ logado: true, nick: 'Conta' }) } },
    document: { querySelectorAll: () => [frame] } };
  return { game, run: (nick = 'Conta') => vm.runInNewContext(waitingChestExpression(nick), context) };
}

test('abre apenas o baú de espera pronto na conta correta', async () => {
  const calls = [];
  const f = fixture(command => { calls.push(command.tipo); return { ok: true }; });
  assert.equal((await f.run()).status, 'waiting');
  f.game.v.bau_espera.pronto = true;
  assert.equal((await f.run('Outra')).status, 'unavailable');
  assert.equal((await f.run()).status, 'collected');
  assert.equal((await f.run()).status, 'waiting');
  assert.deepEqual(calls, ['abrir_bau_de_espera']);
});

test('aguarda resposta assíncrona e informa recusa', async () => {
  const f = fixture(() => ({ pendente: true, quandoChegar: cb => cb({ ok: false, motivo: 'bolsa_cheia' }) }));
  f.game.v.bau_espera.pronto = true;
  const result = await f.run();
  assert.equal(result.status, 'rejected');
  assert.equal(result.reason, 'bolsa_cheia');
});

test('não repete uma solicitação incerta até o baú deixar de estar pronto', async () => {
  let calls = 0;
  const f = fixture(() => { calls++; throw new Error('sem resposta'); });
  f.game.v.bau_espera.pronto = true;
  assert.equal((await f.run()).status, 'uncertain');
  assert.equal((await f.run()).status, 'waiting');
  assert.equal(calls, 1);
  f.game.v.bau_espera.pronto = false;
  await f.run();
  f.game.v.bau_espera.pronto = true;
  assert.equal((await f.run()).status, 'uncertain');
  assert.equal(calls, 2);
});
