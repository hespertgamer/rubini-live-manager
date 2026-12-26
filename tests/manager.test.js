import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { AccountStore } from '../src/accounts.js';
import { isGamePage, parseChromeProcess } from '../src/chrome.js';
import { furyExpression } from '../src/fury.js';
import { activateFuryExpression } from '../src/fury-action.js';
import { identityExpression } from '../src/telemetry.js';
import { nextBagStep, bagExpression } from '../src/bags.js';
import { RecoveryMonitor, RECOVERY_INTERVAL_MS } from '../src/recovery.js';

test('cadastro persiste contas e preferências', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'rubini-test-'));
  try {
    const store = await new AccountStore(directory).load();
    const account = await store.create('Teste');
    await store.update(account.id, { furyEnabled: false, displayName: 'Renomeada' });
    await store.update(account.id, { bagThreshold: 35 });
    await store.update(account.id, { inventoryMode: 'sell' });
    assert.equal(store.get(account.id).bagsEnabled, true);
    await assert.rejects(store.update(account.id, { inventoryMode: 'both' }));
    await assert.rejects(store.update(account.id, { bagThreshold: 0 }));
    const restored = await new AccountStore(directory).load();
    assert.equal(restored.get(account.id).displayName, 'Renomeada');
    assert.equal(restored.get(account.id).furyEnabled, false);
    assert.equal(restored.get(account.id).bagThreshold, 35);
    assert.equal(restored.get(account.id).inventoryMode, 'sell');
    await restored.update(account.id, { inventoryMode: 'dismantle' });
    assert.equal(restored.get(account.id).inventoryMode, 'dismantle');
    await restored.remove(account.id);
    assert.equal((await new AccountStore(directory).load()).accounts.length, 0);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('tentativa antiga só pode ser reavaliada uma vez', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'rubini-tier-recheck-'));
  try {
    const store = await new AccountStore(directory).load();
    const account = await store.create('Teste');
    assert.equal(await store.recordTierAttempt(account.id, 'copy'), true);
    assert.equal(await store.recordTierAttempt(account.id, 'copy'), false);
    assert.equal(await store.recordTierAttempt(account.id, 'copy', true), true);
    const restored = await new AccountStore(directory).load();
    assert.equal(await restored.recordTierAttempt(account.id, 'copy', true), false);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('reconhece somente a página do jogo', () => {
  assert.equal(isGamePage('https://rubini.live/jogos/?jogar=1'), true);
  assert.equal(isGamePage('https://rubini.live.evil.test/jogos/'), false);
  assert.equal(isGamePage('https://rubini.live/login'), false);
});

test('aciona somente Fury visível e habilitado na origem correta', () => {
  let clicks = 0;
  const button = (text, disabled = false) => ({ innerText: text, disabled,
    classList: { contains: name => name === 'pronto' && text.trim() === 'Fury' },
    matches: () => false, getAttribute: () => null, getBoundingClientRect: () => ({ width: 10, height: 10 }),
    getClientRects: () => [1], click: () => clicks++ });
  const candidates = [button('Fury', true), button('Fury rewards'), button(' Fury ')];
  const context = { location: { origin: 'https://rubini.live', pathname: '/jogos/' },
    document: { querySelectorAll: (selector) => selector === 'iframe' ? [] : candidates },
    getComputedStyle: () => ({ display: 'block', visibility: 'visible', pointerEvents: 'auto' }) };
  assert.equal(vm.runInNewContext(furyExpression, context), true);
  assert.equal(clicks, 1);
  context.location.origin = 'https://example.com';
  assert.equal(vm.runInNewContext(furyExpression, context), false);
  assert.equal(clicks, 1);
});

test('Fury usa o comando do HUD apenas quando pronto e aguarda a resposta', async () => {
  const commands = [];
  const game = { v: { golpe: { pronto: true, ativo_s: 0 } }, cmd(command) {
    commands.push(command.tipo);
    return { pendente: true, quandoChegar: callback => callback({ ok: true }) };
  } };
  const frame = { src: '/jogo/jogo.html', contentWindow: { RI: { jogo: game } } };
  const context = { URL, setTimeout, clearTimeout, location: { origin: 'https://rubini.live', pathname: '/jogos/',
    href: 'https://rubini.live/jogos/' }, document: { querySelectorAll: () => [frame] } };
  assert.equal((await vm.runInNewContext(activateFuryExpression, context)).ok, true);
  game.v.golpe.pronto = false;
  assert.equal((await vm.runInNewContext(activateFuryExpression, context)).ok, false);
  assert.deepEqual(commands, ['usar_golpe']);
});

test('identifica a conta e apenas os heróis nos espaços ativos', () => {
  const game = { e: { elenco: ['Knight', 'Druid', 'Paladin'] },
    v: { espacos: 2, herois: { Knight: { level: 42 }, Druid: { level: 31 }, Paladin: { level: 99 } } } };
  const context = { URL, location: { origin: 'https://rubini.live', pathname: '/jogos/', href: 'https://rubini.live/jogos/' },
    window: { SITE: { estadoDaSessao: () => ({ logado: true, nick: 'ContaTeste' }) } },
    document: { querySelectorAll: () => [{ src: '/jogo/jogo.html', contentWindow: { RI: { jogo: game } } }] } };
  const result = JSON.parse(JSON.stringify(vm.runInNewContext(identityExpression, context)));
  assert.deepEqual(result, { connected: true, nickname: 'ContaTeste', tierCatalog: [], characters: [
    { name: 'Knight', level: 42 }, { name: 'Druid', level: 31 }] });
  context.window.SITE.estadoDaSessao = () => ({ logado: false, nick: 'Antiga' });
  assert.equal(vm.runInNewContext(identityExpression, context).connected, false);
});

test('identifica perfil e porta apenas no processo principal do Chrome', () => {
  assert.deepEqual(parseChromeProcess('chrome.exe --user-data-dir="C:\\Users\\Nome Teste\\perfil" --remote-debugging-port=12345'),
    { profile: 'C:\\Users\\Nome Teste\\perfil', port: 12345 });
  assert.equal(parseChromeProcess('chrome.exe --type=renderer --user-data-dir=C:\\perfil'), null);
  assert.deepEqual(parseChromeProcess('chrome.exe "--user-data-dir=C:\\perfil teste"'),
    { profile: 'C:\\perfil teste', port: null });
});

test('importa sessões por perfil e nickname sem duplicar ou recriar removidas', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'rubini-import-'));
  try {
    const store = await new AccountStore(directory).load();
    const managed = await store.create('Conta 1');
    const managedProfile = store.profile(managed);
    assert.equal((await store.importSession(managedProfile, 'Alice')).id, managed.id);
    const external = path.join(directory, 'perfil-existente');
    const imported = await store.importSession(external, 'Bob');
    assert.equal(imported.source, 'discovered');
    assert.equal((await store.importSession(external, 'bob')).id, imported.id);
    assert.notEqual((await store.importSession(external, 'Carol')).id, imported.id);
    await store.remove(imported.id);
    const restored = await new AccountStore(directory).load();
    assert.equal(await restored.importSession(external, 'Bob'), null);
    assert.equal(restored.accounts.length, 2);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('bags aguardam 20 e priorizam equipar antes do desmanche', () => {
  const inventory = { ok: true, busy: false, count: 19, recommended: 0, eligible: 4 };
  assert.equal(nextBagStep({ phase: 'idle' }, inventory).action, 'wait');
  inventory.count = 20;
  assert.equal(nextBagStep({ phase: 'idle' }, inventory).action, 'open');
  assert.equal(nextBagStep({ phase: 'idle' }, inventory, 35).action, 'wait');
  inventory.count = 35;
  assert.equal(nextBagStep({ phase: 'idle' }, inventory, 35).action, 'open');
  inventory.recommended = 2;
  assert.equal(nextBagStep({ phase: 'equip' }, inventory).action, 'equip');
  assert.equal(nextBagStep({ phase: 'dismantle' }, inventory).phase, 'equip');
  inventory.recommended = 0;
  assert.equal(nextBagStep({ phase: 'equip' }, inventory).action, 'equip');
  assert.equal(nextBagStep({ phase: 'equip', equipmentVerified: true }, inventory).phase, 'dismantle');
  assert.equal(nextBagStep({ phase: 'dismantle' }, inventory).phase, 'equip');
  assert.equal(nextBagStep({ phase: 'dismantle', equipmentVerified: true }, inventory).action, 'dismantle');
  inventory.eligible = 0; inventory.count = 3;
  assert.equal(nextBagStep({ phase: 'dismantle', equipmentVerified: true }, inventory).action, 'open');
  inventory.count = 0;
  assert.equal(nextBagStep({ phase: 'dismantle', equipmentVerified: true }, inventory).phase, 'idle');
  inventory.busy = true;
  assert.equal(nextBagStep({ phase: 'dismantle' }, inventory).action, 'wait');
});

test('inventário preserva itens bloqueados, únicos e recomendados', async () => {
  const game = { v: { bags: { fila: Array(20).fill({}) }, bolsa: [
    { id: 1 }, { id: 2, travado: true }, { id: 3, unico: true },
    { id: 4, melhor_que_o_vestido: true, melhor_para_o_dono: false }, { id: 5, escondida: true }
  ] }, e: {} };
  const ri = { jogo: game, item: { recomenda() {}, tiraOLote() {} }, ouvintesDeComando: [] };
  const frame = { src: '/jogo/jogo.html', contentWindow: { RI: ri,
    MotorRubiniIdle: { trocasRecomendadas: () => ({ trocas: [] }) } },
    contentDocument: { querySelector: () => null } };
  const context = { URL, location: { origin: 'https://rubini.live', pathname: '/jogos/',
    href: 'https://rubini.live/jogos/' }, document: { querySelectorAll: () => [frame] } };
  const result = JSON.parse(JSON.stringify(await vm.runInNewContext(bagExpression('inspect'), context)));
  assert.equal(result.count, 20);
  assert.equal(result.eligible, 1);
  assert.equal(result.recommended, 1);
  assert.equal((await vm.runInNewContext(bagExpression('dismantle'), context)).ok, false);
});

test('animação é pulada antes de verificar equipamentos', () => {
  const cycle = { phase: 'animation' };
  assert.equal(nextBagStep(cycle, { ok: true, canSkip: true, busy: true }).action, 'skip');
  assert.equal(nextBagStep(cycle, { ok: true, opening: true }).action, 'wait');
  assert.equal(nextBagStep(cycle, { ok: true, opening: false, busy: false }).phase, 'equip');
});

test('sem bags, verifica equipamentos ao atingir metade da capacidade', () => {
  const cycle = { phase: 'idle' };
  const inventory = { ok: true, count: 0, items: 43, capacity: 88, eligible: 20, recommended: 0 };
  assert.equal(nextBagStep(cycle, inventory).action, 'wait');
  inventory.items = 44;
  assert.equal(nextBagStep(cycle, inventory).phase, 'equip');
  inventory.recommended = 2;
  assert.equal(nextBagStep(cycle, inventory).phase, 'equip');
  assert.equal(nextBagStep({ phase: 'dismantle', equipmentVerified: true }, inventory).phase, 'equip');
  inventory.capacity = null;
  assert.equal(nextBagStep(cycle, inventory).action, 'wait');
  inventory.capacity = 88; inventory.eligible = 0; inventory.recommended = 0;
  assert.equal(nextBagStep(cycle, inventory).action, 'wait');
});

test('venda e desmanche são mutuamente exclusivos no planejamento', () => {
  const cycle = { phase: 'dismantle', equipmentVerified: true };
  const inventory = { ok: true, count: 0, eligible: 5, recommended: 0 };
  assert.equal(nextBagStep(cycle, inventory, 20, 'sell').action, 'sell');
  assert.equal(nextBagStep(cycle, inventory, 20, 'dismantle').action, 'dismantle');
  assert.equal(nextBagStep(cycle, inventory, 20, 'off').action, 'wait');
});

test('pula a animação e guarda quando não há recomendação', async () => {
  const clicks = [];
  const game = { v: { bags: { fila: [] }, bolsa: [] }, e: {} };
  const doc = { querySelector: key => {
    if (key === '[data-k="abrir-pular"]') return { click: () => clicks.push('skip') };
    if (key === '[data-k="v10-guardar"]') return { click: () => clicks.push('keep') };
    return null;
  } };
  const ri = { jogo: game, ouvintesDeComando: [], item: { recomenda: () => false, tiraOLote() {} } };
  const frame = { src: '/jogo/jogo.html', contentDocument: doc, contentWindow: { RI: ri,
    MotorRubiniIdle: { trocasRecomendadas: () => ({ trocas: [] }) } } };
  const context = { URL, setTimeout, clearTimeout, location: { origin: 'https://rubini.live', pathname: '/jogos/',
    href: 'https://rubini.live/jogos/' }, document: { querySelectorAll: () => [frame] } };
  assert.equal((await vm.runInNewContext(bagExpression('skip'), context)).ok, true);
  assert.equal((await vm.runInNewContext(bagExpression('equip'), context)).equipmentVerified, true);
  assert.deepEqual(clicks, ['skip', 'keep']);
});

test('confirma somente as operações de equipamento e desmanche iniciadas', async () => {
  const items = [{ id: 1, marca: 'a' }];
  const game = { v: { bags: { fila: Array(23).fill({}) }, bolsa: items }, e: {} };
  const listeners = [];
  let dialog = null, recommended = 1, clicks = [];
  const emit = tipo => [...listeners].forEach(fn => fn({ tipo }, { ok: true }, game));
  const dialogButton = { textContent: 'Yes, dismantle', click() {
    clicks.push(dialog);
    if (dialog.includes('troca-sim')) { dialog = null; recommended = 0; emit('vestir_recomendado'); }
    else { dialog = null; emit('desmanchar_lista'); }
  } };
  const doc = { querySelector: selector => {
    if (selector === '.certeza-fundo') return dialog;
    if (selector === '.certeza-fundo[role="alertdialog"]') return dialog?.includes('certeza-sim')
      ? { querySelector: key => key === '#certeza-titulo' ? { textContent: 'Dismantle 1 item?' } : dialogButton } : null;
    if (selector === '[data-k="abrir-todas"]') return { click() { clicks.push('abrir-todas'); emit('abrir_bag'); } };
    if (selector === '[data-k="v10-vestir"]' && recommended) return { click() { clicks.push('v10-vestir'); dialog = '[data-k="troca-sim"]'; } };
    if (!dialog || !selector.includes(dialog)) return null;
    return { click() {
      clicks.push(dialog);
      if (dialog.includes('troca-sim')) { dialog = null; recommended = 0; emit('vestir_recomendado'); }
      else { dialog = null; emit('desmanchar_lista'); }
    } };
  } };
  const ri = { jogo: game, ouvintesDeComando: listeners, item: {
    recomenda() { dialog = '[data-k="troca-sim"]'; return true; },
    tiraOLote() { dialog = '[data-k="certeza-sim"]'; }
  } };
  const frame = { src: '/jogo/jogo.html', contentDocument: doc, contentWindow: { RI: ri,
    MotorRubiniIdle: { trocasRecomendadas: () => ({ trocas: Array(recommended).fill({}) }),
      previaDaSelecao: () => ({ ok: true, ids: [1] }) } } };
  const context = { URL, setTimeout, clearTimeout, location: { origin: 'https://rubini.live', pathname: '/jogos/',
    href: 'https://rubini.live/jogos/' }, document: { querySelectorAll: () => [frame] } };
  for (const action of ['open', 'equip', 'dismantle'])
    assert.equal((await vm.runInNewContext(bagExpression(action), context)).ok, true);
  assert.deepEqual(clicks, ['abrir-todas', 'v10-vestir', '[data-k="troca-sim"]', '[data-k="certeza-sim"]']);
  assert.equal(listeners.length, 0);
});

test('reconhece desmanche simples pendente e ignora confirmação de venda', async () => {
  const game = { v: { bags: { fila: [] }, bolsa: [] }, e: {} };
  const listeners = [];
  let title = 'Dismantle 21 items? They won\'t come back.', clicks = 0;
  const button = { textContent: 'Yes', click() {
    clicks++;
    [...listeners].forEach(fn => fn({ tipo: 'desmanchar_lista' }, { ok: true }, game));
  } };
  const dialog = { querySelector: key => key === '#certeza-titulo' ? { textContent: title } : button };
  const doc = { querySelector: key => key.startsWith('.certeza-fundo') ? dialog : null };
  const ri = { jogo: game, ouvintesDeComando: listeners, t: () => 'Yes, dismantle',
    item: { recomenda() {}, tiraOLote() {} } };
  const frame = { src: '/jogo/jogo.html', contentDocument: doc, contentWindow: { RI: ri,
    MotorRubiniIdle: { trocasRecomendadas: () => ({ trocas: [] }) } } };
  const context = { URL, setTimeout, clearTimeout, location: { origin: 'https://rubini.live', pathname: '/jogos/',
    href: 'https://rubini.live/jogos/' }, document: { querySelectorAll: () => [frame] } };
  let inventory = await vm.runInNewContext(bagExpression('inspect'), context);
  assert.equal(inventory.pendingDismantle, true);
  assert.equal(nextBagStep({ phase: 'idle' }, inventory).action, 'wait');
  assert.equal((await vm.runInNewContext(bagExpression('dismantle'), context)).ok, false);
  title = 'Sell 21 items?';
  inventory = await vm.runInNewContext(bagExpression('inspect'), context);
  assert.equal(inventory.pendingDismantle, false);
  assert.equal((await vm.runInNewContext(bagExpression('confirm-dismantle'), context)).ok, false);
  assert.equal(clicks, 0);
});

test('venda usa a prévia e o comando de venda e confirma somente o título correspondente', async () => {
  const game = { v: { bags: { fila: [] }, bolsa: [{ id: 1, marca: 'a' }] }, e: {} };
  const listeners = [];
  let dialog = false, selling, previewMode;
  const button = { click() {
    dialog = false;
    [...listeners].forEach(fn => fn({ tipo: 'vender_lista' }, { ok: true }, game));
  } };
  const doc = { querySelector: key => {
    if (key === '.certeza-fundo') return dialog ? {} : null;
    if (key === '.certeza-fundo[role="alertdialog"]' && dialog)
      return { querySelector: k => k === '#certeza-titulo' ? { textContent: 'Sell 1 item?' } : button };
    return null;
  } };
  const ri = { jogo: game, ouvintesDeComando: listeners, item: { recomenda() {},
    tiraOLote(_game, _items, dismantle) { selling = !dismantle; dialog = true; } } };
  const frame = { src: '/jogo/jogo.html', contentDocument: doc, contentWindow: { RI: ri,
    MotorRubiniIdle: { trocasRecomendadas: () => ({ trocas: [] }),
      previaDaSelecao: (_n, _c, _e, selection) => { previewMode = selection.como; return { ok: true, ids: [1] }; } } } };
  const context = { URL, setTimeout, clearTimeout, location: { origin: 'https://rubini.live', pathname: '/jogos/',
    href: 'https://rubini.live/jogos/' }, document: { querySelectorAll: () => [frame] } };
  assert.equal((await vm.runInNewContext(bagExpression('sell'), context)).ok, true);
  assert.equal(selling, true);
  assert.equal(previewMode, 'vender');
  assert.equal(listeners.length, 0);
});

test('reconexão aguarda cinco minutos, repete e para quando o jogo volta', async () => {
  let now = 0, maintenance = 'Manutenção';
  const commands = [];
  const page = { socket: 'page-1', url: 'https://rubini.live/jogos/?jogar=1' };
  const recovery = new RecoveryMonitor({
    now: () => now, targets: async () => ({ recoveryPages: [page] }),
    read: async () => maintenance, command: async (...args) => commands.push(args)
  });
  assert.match(await recovery.check('a', 'profile'), /Manutenção/);
  now = RECOVERY_INTERVAL_MS - 1;
  await recovery.check('a', 'profile');
  assert.equal(commands.length, 0);
  now += 15000;
  await recovery.check('a', 'profile');
  assert.equal(commands[0][1], 'Page.reload');
  now += RECOVERY_INTERVAL_MS;
  await recovery.check('a', 'profile');
  assert.equal(commands.length, 2);
  maintenance = null; now += 15000;
  assert.equal(await recovery.check('a', 'profile'), null);
  now += RECOVERY_INTERVAL_MS;
  await recovery.check('a', 'profile');
  assert.equal(commands.length, 2);
});

test('retoma a rota do jogo após redirecionamento de manutenção', async () => {
  let now = 0, reason = 'Manutenção';
  const commands = [];
  const recovery = new RecoveryMonitor({
    now: () => now, targets: async () => ({ recoveryPages: [{ socket: 'p', url: 'https://rubini.live/manutencao' }] }),
    read: async () => reason, command: async (...args) => commands.push(args)
  });
  await recovery.check('a', 'profile');
  reason = null; now = RECOVERY_INTERVAL_MS;
  await recovery.check('a', 'profile');
  assert.equal(commands[0][1], 'Page.navigate');
  assert.match(commands[0][2].url, /rubini\.live\/jogos/);
});
