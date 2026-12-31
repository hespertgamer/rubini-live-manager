import test from 'node:test';
import assert from 'node:assert/strict';
import { BackgroundSessions } from '../src/background-session.js';

class FakeSocket extends EventTarget {
  static instances = [];
  constructor(address) { super(); this.address = address; this.sent = []; FakeSocket.instances.push(this); }
  send(data) { this.sent.push(JSON.parse(data)); }
  close() { this.closed = true; }
  open() { this.dispatchEvent(new Event('open')); }
  reply(data) { this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(data) })); }
}

test('mantém uma sessão por página sem ativar a aba', async () => {
  const sessions = new BackgroundSessions(FakeSocket);
  const address = 'ws://127.0.0.1:9222/devtools/page/abc';
  const ready = sessions.ensure(address);
  assert.equal(sessions.ensure(address), ready);
  const socket = FakeSocket.instances.at(-1);
  socket.open();
  assert.deepEqual(socket.sent.map(command => command.method), [
    'Page.setWebLifecycleState', 'Emulation.setFocusEmulationEnabled'
  ]);
  socket.reply({ id: 2, result: {} });
  assert.equal(await ready, true);
  sessions.release(address);
  assert.equal(socket.closed, true);
  assert.equal(sessions.sessions.size, 0);
});

test('recusa destinos externos e permite reconectar após falha', async () => {
  const sessions = new BackgroundSessions(FakeSocket);
  assert.equal(await sessions.ensure('ws://example.com/devtools/page/abc'), false);
  const address = 'ws://127.0.0.1:9222/devtools/page/def';
  const ready = sessions.ensure(address);
  const socket = FakeSocket.instances.at(-1);
  socket.open();
  socket.reply({ id: 2, error: { message: 'unsupported' } });
  assert.equal(await ready, false);
  assert.equal(sessions.sessions.size, 0);
  const retry = sessions.ensure(address);
  const next = FakeSocket.instances.at(-1);
  next.open(); next.reply({ id: 2, result: {} });
  assert.equal(await retry, true);
  sessions.close();
});

test('reutiliza a conexão para avisos do histórico e consultas simultâneas', async () => {
  const sessions = new BackgroundSessions(FakeSocket);
  const address = 'ws://127.0.0.1:9222/devtools/page/history';
  const ready = sessions.ensure(address);
  const socket = FakeSocket.instances.at(-1);
  socket.open();
  socket.reply({ id: 2, result: {} });
  await ready;
  let notifications = 0;
  const subscription = sessions.observeHistory(address, () => notifications++);
  await Promise.resolve();
  assert.equal(socket.sent.at(-1).method, 'Runtime.enable');
  socket.reply({ id: socket.sent.at(-1).id, result: {} });
  await new Promise(setImmediate);
  const binding = socket.sent.at(-1);
  assert.equal(binding.method, 'Runtime.addBinding');
  socket.reply({ id: binding.id, result: {} });
  const name = await subscription;
  socket.reply({ method: 'Runtime.bindingCalled', params: { name: 'other', payload: 'history' } });
  socket.reply({ method: 'Runtime.bindingCalled', params: { name, payload: 'history' } });
  assert.equal(notifications, 1);
  const first = sessions.evaluate(address, 'first');
  const second = sessions.evaluate(address, 'second');
  await Promise.resolve();
  const [a, b] = socket.sent.slice(-2);
  socket.reply({ id: b.id, result: { result: { value: 2 } } });
  socket.reply({ id: a.id, result: { result: { value: 1 } } });
  assert.deepEqual(await Promise.all([first, second]), [1, 2]);
  sessions.close();
});
