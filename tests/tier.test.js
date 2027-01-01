import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { tierExpression, tierAttemptKey, validTierSelections } from '../src/tier.js';
import { bagExpression } from '../src/bags.js';
import { gameWatcherExpression } from '../src/fury-action.js';
import { sustain } from '../src/skills.js';

test('Fury e auto tier compartilham a leitura de 50 ms e aguardam a resposta da forja', async () => {
  const f = fixture();
  const settings = { enabled: true, nickname: 'conta', selections: [{ hero: 'Knight', slot: 0 }] };
  const timers = [];
  f.context.setInterval = (callback, delay) => timers.push({ callback, delay });
  f.context.clearInterval = () => {};
  f.game.v.golpe = { pronto: true };
  f.item.pode_subir_tier = false;
  f.item.falhas_tier = 0;
  let resolve;
  f.game.cmd = command => {
    f.commands.push(command);
    if (command.tipo === 'usar_golpe') return { ok: true };
    return { pendente: true, quandoChegar: callback => { resolve = callback; } };
  };
  const sync = () => {
    return vm.runInNewContext(gameWatcherExpression(settings), f.context);
  };
  sync();
  sync();
  assert.equal(timers.length, 1);
  assert.equal(timers[0].delay, 50);
  const tick = timers[0].callback;
  assert.equal(f.commands.length, 1);
  f.item.pode_subir_tier = true;
  f.context.window.__rubiniGame.inventoryBusy = true;
  tick();
  assert.equal(f.commands.length, 1);
  f.context.window.__rubiniGame.inventoryBusy = false;
  tick();
  tick();
  assert.equal(f.commands.length, 2);
  assert.equal(f.commands[1].gasta, 21);
  resolve({ ok: true, eventos: [{ tipo: 'tier_falhou', id: 10 }] });
  await new Promise(setImmediate);
  assert.equal(sync().tierResults.length, 0);
  assert.equal(f.commands.length, 2);
  f.game.e.herois.Knight.equip[0].falhas_tier++;
  assert.equal(sync().tierResults[0].outcome, 'tier_falhou');
  assert.equal(f.commands.length, 3);
  tick();
  assert.equal(f.commands.length, 3);
  resolve({ ok: true, eventos: [{ tipo: 'tier_subiu', id: 10 }] });
  await new Promise(setImmediate);
  f.item.tier = f.game.e.herois.Knight.equip[0].tier = 3;
  f.item.pode_subir_tier = false;
  tick();
  assert.equal(f.commands.length, 3);
  settings.enabled = false;
  settings.selections = [];
  sync();
  assert.equal(f.context.window.__rubiniGame.timer, null);
});

test('repete falhas, espera os dois saldos e para sem cópia ou no tier 10', async () => {
  const f = fixture();
  const settings = { enabled: false, nickname: 'conta', selections: [{ hero: 'Knight', slot: 0 }] };
  const sync = () => {
    return vm.runInNewContext(gameWatcherExpression(settings), f.context);
  };
  f.context.setInterval = () => 1;
  f.context.clearInterval = () => {};
  const balance = f.game.e.conta = { moedas: 40, po: 10 };
  const roll = f.game.cmd;
  f.game.cmd = command => {
    balance.moedas -= 20;
    balance.po -= 5;
    f.game.e.herois.Knight.equip[0].falhas_tier++;
    return roll(command);
  };
  sync();
  const tick = async () => {
    await new Promise(setImmediate);
    return sync();
  };
  await tick();
  await tick();
  assert.match((await tick()).tierStatus, /moedas e pó/);
  assert.equal(f.commands.length, 2);
  balance.moedas = 20;
  await tick();
  assert.equal(f.commands.length, 2);
  balance.po = 5;
  await tick();
  assert.equal(f.commands.length, 3);
  balance.moedas = 20;
  balance.po = 5;
  f.game.v.bolsa.pop();
  await tick();
  assert.equal(f.commands.length, 3);
  f.game.v.bolsa.push({ id: 21 });
  f.item.tier = 10;
  assert.match((await tick()).tierStatus, /Tier 10/);
  assert.equal(f.commands.length, 3);
});

test('recusa por saldo aguarda reposição e resposta incerta não gera gasto repetido', async () => {
  const f = fixture();
  f.context.setInterval = () => 1;
  f.game.e.conta = { moedas: 20, po: 5 };
  f.game.cmd = command => {
    f.commands.push(command);
    return f.commands.length === 1 ? { ok: false, motivo: 'sem_po' } : { ok: true };
  };
  const sync = () => {
    return vm.runInNewContext(gameWatcherExpression({
      nickname: 'conta', selections: [{ hero: 'Knight', slot: 0 }]
    }), f.context);
  };
  sync();
  sync();
  await new Promise(setImmediate);
  assert.match(sync().tierStatus, /Aguardando pó/);
  assert.equal(f.commands.length, 1);
  f.game.e.conta.po++;
  sync();
  await new Promise(setImmediate);
  sync();
  assert.equal(f.commands.length, 2);
});

function fixture() {
  const item = { id: 10, tier: 2, pode_subir_tier: true, proximo_tier: { tier: 3 },
    custo_do_tier: { po: 5, moedas: 20 }, chance_do_tier: 0.5 };
  const commands = [];
  const game = { N: { equipamento: { espacos: [{ nome: 'capacete' }] } },
    e: { fase: { atual: 10, maxima: 10 }, herois: { Knight: { equip: [{ id: 10, tier: 2, falhas_tier: 0 }] } } },
    v: { fase: { atual: 10 }, em_campo: Object.keys(sustain), herois: { Knight: { equip: [{ item }] } }, bolsa: [{ id: 20 }, { id: 21 }],
      bags: { fila: [] } },
    cmd(command) { commands.push(command); return { ok: true, eventos: [{ tipo: 'tier_falhou', id: 10 }] }; } };
  const motor = { gastosDoTier: () => [{ id: 20, marcado: true }, { id: 21, marcado: false }],
    trocasRecomendadas: () => ({ trocas: [] }) };
  for (const [hero, nos] of Object.entries(sustain)) {
    game.e.herois[hero] ??= { equip: [] };
    game.e.herois[hero].nos = { ...nos };
  }
  const listeners = [];
  const frame = { src: '/jogo/jogo.html', contentWindow: { RI: { jogo: game, ouvintesDeEvento: listeners,
    item: { tiraOLote() {}, recomenda() {} }, ouvintesDeComando: [] }, MotorRubiniIdle: motor },
    contentDocument: { querySelector: () => null } };
  const context = { URL, Date, setTimeout, clearTimeout,
    window: { SITE: { estadoDaSessao: () => ({ logado: true, nick: 'Conta' }) } },
    location: { origin: 'https://rubini.live', pathname: '/jogos/', href: 'https://rubini.live/jogos/' },
    document: { querySelectorAll: () => [frame] } };
  return { game, item, commands, context };
}

test('auto tier forja em qualquer fase sem Sustain, Hunt ou evento de vitória', () => {
  for (const clearPhase of ['latest', 'won']) {
    const f = fixture();
    f.context.setInterval = () => 1;
    f.game.e.fase.atual = f.game.v.fase.atual = 3;
    f.game.e.herois.Knight.nos = { dano: 1 };
    f.game.e.conta = { moedas: 20, po: 5 };
    delete f.context.document.querySelectorAll()[0].contentWindow.RI.ouvintesDeEvento;
    const sync = () => vm.runInNewContext(gameWatcherExpression({
      nickname: 'conta', clearPhase, selections: [{ hero: 'Knight', slot: 0 }]
    }), f.context);
    assert.match(sync().tierStatus, /Forjando/);
    assert.deepEqual(f.commands.map(c => c.tipo), ['subir_tier']);
  }
});

test('auto tier retoma assim que chega uma cópia compatível', () => {
  const f = fixture();
  f.context.setInterval = () => 1;
  const sync = () => vm.runInNewContext(gameWatcherExpression({
    nickname: 'conta', clearPhase: 'won', selections: [{ hero: 'Knight', slot: 0 }]
  }), f.context);
  f.game.e.conta = { moedas: 20, po: 5 };
  const copy = f.game.v.bolsa.pop();
  sync();
  assert.equal(f.commands.length, 0);
  f.game.v.bolsa.push(copy);
  sync();
  assert.equal(f.commands.length, 1);
});

test('valida seleções únicas e identifica cada tentativa', () => {
  assert.equal(validTierSelections([{ hero: 'Knight', slot: 0 }]), true);
  assert.equal(validTierSelections([{ hero: 'Knight', slot: 0 }, { hero: 'Knight', slot: 0 }]), false);
  assert.equal(validTierSelections([{ hero: 'Knight', slot: -1 }]), false);
  assert.notEqual(tierAttemptKey({ hero: 'Knight', slot: 0, id: 10, tier: 2, gasta: 21 }),
    tierAttemptKey({ hero: 'Knight', slot: 0, id: 10, tier: 2, gasta: 22 }));
});

test('forja usa apenas espaço selecionado e cópia não marcada', async () => {
  const f = fixture(), selections = [{ hero: 'Knight', slot: 0 }];
  const inspection = await vm.runInNewContext(tierExpression('inspect', 'Conta', selections), f.context);
  assert.equal(inspection.candidates.length, 1);
  const candidate = inspection.candidates[0];
  assert.equal(candidate.gasta, 21);
  assert.equal((await vm.runInNewContext(tierExpression('attempt', 'Outra', selections, candidate), f.context)).ok, false);
  f.item.tier = 3;
  assert.equal((await vm.runInNewContext(tierExpression('attempt', 'Conta', selections, candidate), f.context)).ok, false);
  f.item.tier = 2;
  const result = await vm.runInNewContext(tierExpression('attempt', 'Conta', selections, candidate), f.context);
  assert.equal(result.outcome, 'tier_falhou');
  assert.equal(f.commands.length, 1);
  assert.equal(f.commands[0].tipo, 'subir_tier');
  assert.equal(f.commands[0].gasta, 21);
});

test('a forja aceita modelos e raridades reservados nas duas listas e revalida o poder', async () => {
  const f = fixture();
  const selections = [{ hero: 'Knight', slot: 0 }];
  f.game.config = { itens: { itens: [{ id: 'helmet', nome: 'Elmo', grade: 'dourado' }] } };
  f.game.v.bolsa[1] = { id: 21, base: 'helmet', raridade: 'epico', tier: 0, forca: 120 };
  f.game.e.bolsa = structuredClone(f.game.v.bolsa);
  const inspect = () => vm.runInNewContext(tierExpression('inspect', 'Conta', selections), f.context);
  const candidate = (await inspect()).candidates[0];
  const watcher = f.context.window.__rubiniGame = {};
  watcher.inventoryRules = { sell: { deny: [{ id: 'helmet', name: 'Elmo' }] } };
  watcher.inventoryRules.dismantle = { deny: [{ id: 'helmet', name: 'Elmo' }] };
  assert.equal((await inspect()).diagnostics[0].reason, 'Cópia disponível');
  assert.equal((await vm.runInNewContext(tierExpression('attempt', 'Conta', selections, candidate), f.context)).submitted, true);
  watcher.inventoryRules = { dismantle: { deny: [{ grade: 'epico' }] } };
  assert.equal((await inspect()).candidates.length, 1);
  watcher.bagPowerLimit = 120;
  f.game.e.bolsa[1].forca = 121;
  assert.equal((await inspect()).candidates.length, 0);
  assert.equal((await vm.runInNewContext(tierExpression('attempt', 'Conta', selections, candidate), f.context)).submitted, false);
  assert.equal(f.commands.length, 1);
});

test('a forja automática usa a cópia reservada para evitar venda', async () => {
  const f = fixture();
  f.context.setInterval = () => 1;
  f.game.config = { itens: { itens: [{ id: 'helmet', nome: 'Elmo' }, { id: 'other', nome: 'Outro' }] } };
  f.game.v.bolsa = [{ id: 21, base: 'helmet', tier: 0 }, { id: 22, base: 'other', tier: 0 }];
  f.game.e.bolsa = structuredClone(f.game.v.bolsa);
  f.context.document.querySelectorAll()[0].contentWindow.MotorRubiniIdle.gastosDoTier =
    () => [{ id: 21, marcado: false }, { id: 22, marcado: false }];
  const selections = [{ hero: 'Knight', slot: 0 }];
  const rule = { allow: [], deny: [{ id: 'helmet', name: 'Elmo' }], tier10: false };
  const inspection = await vm.runInNewContext(bagExpression('inspect', selections, rule), f.context);
  assert.equal(inspection.eligible, 1);
  const sync = () => vm.runInNewContext(gameWatcherExpression({ nickname: 'conta', selections,
    inventoryRules: { sell: rule, dismantle: rule }
  }), f.context);
  sync();
  sync();
  assert.deepEqual(f.commands.map(c => c.gasta), [21]);
});

test('a lista de proteção impede a limpeza de uma cópia reservada para o Auto tier', async () => {
  const { context, game, item } = fixture();
  const helmet = { id: 'helmet', name: 'Capacete' };
  game.config = { itens: { itens: [{ id: helmet.id, nome: helmet.name }] } };
  item.nome = helmet.name;
  game.v.bolsa = [{ id: 21, nome: helmet.name, melhor_que_o_vestido: true }];
  game.v.bolsa.forEach(copy => { copy.tier = 0; });
  game.e.bolsa = game.v.bolsa.map(copy => ({ ...copy }));
  const selections = [{ hero: 'Knight', slot: 0 }];
  const rules = { allow: [], deny: [], tier10: false };
  const inspect = rule => vm.runInNewContext(bagExpression('inspect', selections, rule), context);
  assert.equal((await inspect(rules)).eligible, 1);
  assert.equal((await inspect({ ...rules, deny: [helmet] })).eligible, 0);
});

test('venda e desmanche aplicam suas listas à inspeção e ao lote de cópias', async () => {
  const { context, game, item } = fixture();
  const helmet = { id: 'helmet', name: 'Capacete' };
  const boots = { id: 'boots', name: 'Botas' };
  game.config = { itens: { itens: [helmet, boots].map(({ id, name }) => ({ id, nome: name })) } };
  item.nome = helmet.name;
  game.v.bolsa = [
    { id: 20, nome: helmet.name }, { id: 21, nome: helmet.name, travado: true },
    { id: 22, nome: boots.name }, { id: 23, nome: helmet.name, unico: true },
    { id: 24, nome: helmet.name, escondida: true }, { id: 25, nome: 'Desconhecido' }
  ];
  game.v.bolsa.forEach(copy => { copy.tier = 0; });
  game.e.bolsa = game.v.bolsa.map(copy => ({ ...copy }));
  const { MotorRubiniIdle: motor } = context.document.querySelectorAll()[0].contentWindow;
  const batches = [];
  motor.previaDaSelecao = (_n, _config, _e, { ids }) => ({ ok: true, ids });
  game.cmd = ({ ids }) => {
    batches.push(Array.from(ids));
    return { ok: true };
  };
  const sell = { allow: [helmet], deny: [boots], tier10: false };
  const dismantle = { allow: [], deny: [helmet], tier10: true };
  const run = (action, rules, selections = []) =>
    vm.runInNewContext(bagExpression(action, selections, rules), context);
  assert.equal((await run('inspect', sell)).eligible, 2);
  assert.equal((await run('sell', sell)).ok, true);
  item.tier = 10;
  assert.equal((await run('dismantle', dismantle)).ok, true);
  assert.deepEqual(batches, [[20, 24], [22]]);

  game.config.itens.itens[0].grade = 'Legendary';
  game.config.itens.itens[1].grade = 'legendary';
  const grade = { grade: 'legendary' };
  const sellGrade = { allow: [grade], deny: [boots], tier10: false };
  assert.equal((await run('inspect', sellGrade)).eligible, 2);
  assert.equal((await run('sell', sellGrade)).ok, true);
  assert.deepEqual(batches.at(-1), [20, 24]);
  const protectGrade = { allow: [helmet], deny: [grade], tier10: true };
  assert.equal((await run('inspect', protectGrade)).eligible, 0);
  assert.equal((await run('dismantle', protectGrade)).skipped, true);

  const tierRule = { ...sell, allow: [], tier10: true };
  const selections = [{ hero: 'Knight', slot: 0 }];
  assert.equal((await run('inspect', tierRule, selections)).eligible, 2);
  game.v.herois.Mage = { equip: [{ item: { id: 11, nome: helmet.name, tier: 9 } }] };
  game.e.herois.Mage = { equip: [{ id: 11 }] };
  assert.equal((await run('inspect', tierRule, selections)).eligible, 2);
  assert.equal((await run('inspect', sell, [{ hero: 'Mage', slot: 0 }])).eligible, 2);
  motor.previaDaSelecao = () => ({ ok: true, ids: [21] });
  assert.equal((await run('sell', sell)).ok, false);
  assert.equal(batches.length, 3);
});

test('venda e desmanche excluem qualquer tier positivo e peças com tier não confirmado', async () => {
  const { game, context } = fixture();
  const { MotorRubiniIdle: motor } = context.document.querySelectorAll()[0].contentWindow;
  game.v.bolsa = Array.from({ length: 11 }, (_, tier) => ({ id: 100 + tier, tier, raridade: 'epico' }));
  game.v.bolsa.push({ id: 111, tier: 0 }, { id: 112 }, { id: 113, tier: 0 });
  game.e.bolsa = game.v.bolsa.map(item => ({ ...item }));
  game.e.bolsa[11].tier = 1;
  game.e.bolsa[13].tier = undefined;
  const sent = [];
  motor.previaDaSelecao = (_n, _c, _state, { ids }) => ({ ok: true, ids });
  game.cmd = ({ ids }) => {
    sent.push(Array.from(ids));
    return { ok: true };
  };
  const run = action => vm.runInNewContext(bagExpression(action, [], { allow: [], deny: [], tier10: true }), context);
  assert.equal((await run('inspect')).eligible, 1);
  for (const action of ['sell', 'dismantle']) assert.equal((await run(action)).ok, true);
  assert.deepEqual(sent, [[100], [100]]);
  motor.previaDaSelecao = (_n, _c, _state, { ids }) => {
    game.e.bolsa[0].tier = 2;
    return { ok: true, ids };
  };
  assert.equal((await run('sell')).skipped, true);
  assert.equal((await run('dismantle')).skipped, true);
  assert.equal(sent.length, 2);
});

test('protege o rank escolhido e os superiores usando a raridade real da cópia', async () => {
  const { context, game, item } = fixture();
  game.config = { itens: { itens: [
    { id: 'soulbastion', nome: 'Soulbastion', grade: 'dourado' },
    { id: 'sword', nome: 'Espada', grade: 'epico' }
  ] } };
  item.base = 'soulbastion';
  game.v.bolsa = [
    { id: 20, base: 'soulbastion', raridade: 'dourado' },
    { id: 21, base: 'sword', raridade: 'sanguine' },
    { id: 22, base: 'sword', raridade: 'grand_sanguine' },
    { id: 23, base: 'sword', raridade: 'epico' },
    { id: 24, base: 'sword', raridade: 'desconhecida' }
  ];
  game.v.bolsa.forEach(copy => { copy.tier = 0; });
  game.e.bolsa = game.v.bolsa.map(copy => ({ ...copy }));
  const inspect = async deny => (await vm.runInNewContext(bagExpression('inspect', [], {
    allow: [{ id: 'soulbastion', name: 'Soulbastion' }], deny, tier10: true
  }), context)).eligible;
  assert.equal(await inspect([{ grade: 'dourado' }]), 1);
  assert.equal(await inspect([{ grade: 'legendary' }]), 1);
  assert.equal(await inspect([{ grade: 'sanguine' }, { grade: 'epico' }]), 0);
  assert.equal(await inspect([{ grade: 'grand_sanguine' }]), 3);
});

test('explica ausência de cópia e não registra envio quando a peça muda', async () => {
  const f = fixture(), selections = [{ hero: 'Knight', slot: 0 }];
  const inspect = await vm.runInNewContext(tierExpression('inspect', 'Conta', selections), f.context);
  assert.equal(inspect.diagnostics[0].reason, 'Cópia disponível');
  f.item.pode_subir_tier = false;
  const blocked = await vm.runInNewContext(tierExpression('inspect', 'Conta', selections), f.context);
  assert.equal(blocked.diagnostics[0].reason, 'Jogo não habilitou o próximo tier');
  const attempt = await vm.runInNewContext(tierExpression('attempt', 'Conta', selections, inspect.candidates[0]), f.context);
  assert.equal(attempt.submitted, false);
  assert.equal(f.commands.length, 0);
});

test('protege a peça da hunt antes de o ciclo reservar o espaço do personagem', async () => {
  const f = fixture();
  f.item.nome = 'Two Handed Sword';
  f.item.travado = true;
  f.item.tier = 0;
  f.context.window.__rubiniUpgrade = { upgrade: { food: f.item.nome, target: f.item.nome } };
  const expression = tierExpression('inspect', 'Conta', [{ hero: 'Knight', slot: 0 }]);
  const result = await vm.runInNewContext(expression, f.context);
  assert.equal(result.candidates.length, 0);
  assert.match(result.diagnostics[0].reason, /reservada/);
});

test('protege por poder na venda e no desmanche, inclusive quando a bolsa está desatualizada', async () => {
  const { game, context } = fixture();
  const { MotorRubiniIdle: motor } = context.document.querySelectorAll()[0].contentWindow;
  game.v.bolsa = [4499, 4500, 4501, 100, undefined].map((forca, id) => ({ id, forca, tier: 0, slots: 1 }));
  game.e.bolsa = game.v.bolsa.map(item => ({ ...item }));
  game.e.bolsa[3].forca = 5000;
  motor.previaDaSelecao = (_n, _c, _state, { ids }) => ({ ok: true, ids });
  const batches = [];
  game.cmd = ({ ids }) => {
    batches.push(Array.from(ids));
    return { ok: true };
  };
  const run = (action, limit) => vm.runInNewContext(bagExpression(action, [], null, null, limit), context);
  const counts = await run('inspect', 4500);
  assert.equal(counts.eligible, 2);
  assert.equal(counts.powerProtected, 2);
  assert.equal((await run('inspect', null)).powerProtected, 0);
  for (const action of ['sell', 'dismantle']) assert.equal((await run(action, 4500)).ok, true);
  assert.deepEqual(batches, [[0, 1], [0, 1]]);
  assert.equal((await run('inspect', 0)).eligible, 0);
  assert.equal((await run('inspect', null)).eligible, 5);
  assert.equal((await run('inspect')).eligible, 5);
});

test('protege 3 slots e só libera a cópia de 2 slots quando há outra superior do mesmo modelo', async () => {
  const { game, context } = fixture();
  const { MotorRubiniIdle: motor } = context.document.querySelectorAll()[0].contentWindow;
  const copy = (id, forca, slots = 2, raridade = 'epico', base = 'falcon-greaves') =>
    ({ id, forca, slots, raridade, base, tier: 0 });
  const load = items => {
    game.v.bolsa = items;
    game.e.bolsa = items.map(item => ({ ...item }));
  };
  const batches = [];
  motor.previaDaSelecao = (_n, _c, _state, { ids }) => ({ ok: true, ids });
  game.cmd = ({ ids }) => {
    batches.push(Array.from(ids));
    return { ok: true };
  };
  const run = action => vm.runInNewContext(bagExpression(action), context);
  const first = copy(1, 10);
  const other = copy(2, 30, 2, 'epico', 'falcon-coif');
  const slots = ['epico', 'dourado', 'sanguine', 'grand_sanguine'].map((grade, index) =>
    copy(index + 3, 40, 3, grade));
  load([first, other, ...slots]);
  assert.equal((await run('inspect')).eligible, 0);
  motor.gastosDoTier = () => game.v.bolsa.map(item => ({ id: item.id, marcado: false }));
  const forge = () => vm.runInNewContext(tierExpression('inspect', 'Conta', [{ hero: 'Knight', slot: 0 }]), context);
  assert.equal((await forge()).candidates.length, 0);
  assert.equal((await run('sell')).skipped, true);
  load([first, other, ...slots, copy(7, 10)]);
  assert.equal((await run('dismantle')).skipped, true);
  const better = copy(8, 11);
  load([first, other, ...slots, better, copy(9, 3, 3, 'raro'), copy(10, 30, 1)]);
  assert.deepEqual(Array.from((await forge()).candidates, item => item.gasta), [1, 9, 10]);
  for (const action of ['sell', 'dismantle']) assert.equal((await run(action)).ok, true);
  assert.deepEqual(batches, [[9, 10, 1], [9, 10, 1]]);
  load([better, copy(11, 12, 2, 'dourado'), copy(12, 20, 2, 'sanguine')]);
  assert.equal((await run('sell')).ok, true);
  assert.deepEqual(batches.at(-1), [8, 11]);
  game.e.bolsa[2].slots = 3;
  assert.equal((await run('inspect')).eligible, 1);
  game.e.bolsa[1].forca = 1;
  assert.equal((await run('inspect')).eligible, 0);
});
