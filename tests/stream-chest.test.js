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
  return { game, chest, listeners, frame, run: nick => vm.runInNewContext(streamChestExpression(nick), context) };
}

test('coleta pelo botão real do HUD mesmo com participação.bau nulo', async () => {
  const f = fixture(() => { throw new Error('Não deve usar o comando de outro baú.'); });
  f.game.v.participacao.bau = null;
  let clicks = 0;
  const button = {
    title: 'Stream chest: click to grab it. Gone in 0:39.',
    matches: () => true,
    getBoundingClientRect: () => ({ width: 100, height: 30 }),
    click() {
      clicks++;
    }
  };
  f.frame.contentDocument = {
    querySelectorAll: () => [button],
    querySelector: selector => clicks && selector.endsWith('.abriu') ? { textContent: '75 points' } : null
  };
  assert.equal((await f.run('Conta')).points, 75);
  assert.equal((await f.run('Conta')).status, 'waiting');
  assert.equal(clicks, 1);
  assert.equal(f.listeners.length, 0);
});

test('ignora outra conta e botões de outros baús', async () => {
  const f = fixture(() => { throw new Error('Comando indevido.'); });
  let clicks = 0;
  const button = { title: 'Open the Champion Chest', matches: () => false, click: () => clicks++,
    getBoundingClientRect: () => ({ width: 100, height: 30 }) };
  f.frame.contentDocument = { querySelectorAll: () => [button] };
  assert.equal((await f.run('Outra')).status, 'unavailable');
  assert.equal((await f.run('Conta')).status, 'waiting');
  assert.equal(clicks, 0);
});

test('ignora botão oculto ou desabilitado', async () => {
  const f = fixture(() => {});
  const button = { title: 'Stream chest: click to grab it.', disabled: true,
    matches: () => true,
    click: () => { throw new Error('Clique indevido.'); },
    getBoundingClientRect: () => ({ width: 0, height: 30 }) };
  f.frame.contentDocument = { querySelectorAll: () => [button] };
  assert.equal((await f.run('Conta')).status, 'waiting');
  button.disabled = false;
  assert.equal((await f.run('Conta')).status, 'waiting');
});
