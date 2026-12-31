import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { legacyMontageFor, montageExpression, switchLegacyMontage } from '../src/legacy-montage.js';

test('associa builds e modalidades às montagens', () => {
  assert.equal(legacyMontageFor(null, 'exp'), 0);
  assert.equal(legacyMontageFor(null, 'gold'), 1);
  for (const build of ['sustain', 'boss-damage', 'boss-defense'])
    assert.equal(legacyMontageFor(build, 'exp'), 2);
  assert.equal(legacyMontageFor('hunt-damage', 'gold'), 1);
  assert.equal(legacyMontageFor('hunt-damage', 'upgrade'), 2);
  assert.equal(legacyMontageFor(null, 'bag'), null);
});

test('troca apenas montagens disponíveis e confirma a resposta do jogo', async () => {
  const montagens = [0, 1, 2].map(n => ({ n, pode: n !== 2, em_uso: n === 0 }));
  const calls = [];
  const game = { v: { legacy: { montagens } }, cmd(command) {
    calls.push(command);
    montagens.forEach(item => { item.em_uso = item.n === command.n; });
    return { ok: true, eventos: [{ tipo: 'montagem_em_uso', n: command.n }] };
  } };
  assert.equal((await switchLegacyMontage(game, 2, [], () => true)).ok, false);
  assert.equal(calls.length, 0);
  assert.equal((await switchLegacyMontage(game, 2, [2], () => true)).ok, true);
  assert.equal((await switchLegacyMontage(game, 2, [2], () => true)).ok, true);
  assert.equal(calls.length, 1);
  const frame = { src: '/jogo/jogo.html', contentWindow: { RI: { jogo: game } } };
  const context = { URL, setTimeout, clearTimeout, location: { origin: 'https://rubini.live',
    pathname: '/jogos/', href: 'https://rubini.live/jogos/' },
    window: { SITE: { estadoDaSessao: () => ({ nick: 'Conta', logado: true }) } },
    document: { querySelectorAll: () => [frame] } };
  assert.equal((await vm.runInNewContext(montageExpression('Conta', 1, []), context)).ok, true);
  assert.equal((await vm.runInNewContext(montageExpression('Outra', 0, []), context)).ok, false);
});
