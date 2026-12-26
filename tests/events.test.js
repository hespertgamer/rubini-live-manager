import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { collectEventExpression, addEventCredit } from '../src/events.js';

function fixture(command) {
  const active = { id: 7, tipo: 'bau', resta_s: 20 };
  const game = { v: { eventos: { ativo: active } }, cmd: command };
  const frame = { src: '/jogo/jogo.html', contentWindow: { RI: { jogo: game } } };
  const context = { URL, Date, setTimeout, clearTimeout,
    window: { SITE: { estadoDaSessao: () => ({ logado: true, nick: 'Conta' }) } },
    location: { origin: 'https://rubini.live', pathname: '/jogos/', href: 'https://rubini.live/jogos/' },
    document: { querySelectorAll: () => [frame] } };
  return { active, game, context, run: nick => vm.runInNewContext(collectEventExpression(nick), context) };
}

test('coleta uma vez por evento e somente na conta conectada', async () => {
  const commands = [];
  const f = fixture(cmd => { commands.push(cmd.tipo); return { ok: true }; });
  assert.equal((await f.run('Outra')).status, 'unavailable');
  assert.equal((await f.run('Conta')).status, 'collected');
  assert.equal((await f.run('Conta')).status, 'waiting');
  f.active.id++;
  f.active.tipo = 'goblin';
  assert.equal((await f.run('Conta')).type, 'goblin');
  assert.deepEqual(commands, ['clicar_evento', 'clicar_evento']);
});

test('aguarda a resposta do jogo e não coleta evento expirado', async () => {
  let finish, calls = 0;
  const f = fixture(() => { calls++; return { pendente: true, quandoChegar: cb => { finish = cb; } }; });
  const pending = f.run('Conta');
  assert.equal((await f.run('Conta')).status, 'waiting');
  finish({ ok: true });
  assert.equal((await pending).status, 'collected');
  f.active.id++;
  f.active.resta_s = 0;
  assert.equal((await f.run('Conta')).status, 'waiting');
  assert.equal(calls, 1);
});

test('soma apenas créditos confirmados e separa duração de bônus por multiplicador', async () => {
  const f = fixture(() => ({ ok: true, eventos: [{ tipo: 'evento_pego', id: 7,
    moedas: 12, po: 4, itens: [{}, {}], dura_s: 30, luta_x: 2 }] }));
  const result = await f.run('Conta');
  let totals = addEventCredit({}, result.credit);
  totals = addEventCredit(totals, { moedas: 8, po: 1, items: 0, seconds: 10, multiplier: 2 });
  totals = addEventCredit(totals, null);
  assert.deepEqual(totals, { collected: 3, moedas: 20, po: 5, items: 2, unconfirmed: 1, boosts: { 2: 40 } });
});
