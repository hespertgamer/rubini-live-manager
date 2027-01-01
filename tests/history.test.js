import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { HistoryStore, clearHistoryExpression, HISTORY_LIMIT } from '../src/history.js';

test('associa o clear às habilidades e à montagem quando a build permanece igual', () => {
  const listeners = [];
  const game = { N: { fases: { por_regiao: 10 }, arvore: { nos: { Knight: { muralha: [], lamina: [] } } } },
    e: { herois: { Knight: { nos: { muralha: 8, lamina: 6 }, equip: [] } } },
    v: { em_campo: ['Knight'], legacy: { montagens: [{ n: 2, em_uso: true, casas: [3, 1] }] } } };
  const frame = { src: '/jogo/jogo.html', contentWindow: { RI: { jogo: game, ouvintesDeEvento: listeners } } };
  let clock = 1000;
  class Clock extends Date { static now() { return clock += 1000; } }
  let sample;
  const context = { URL, Date: Clock, Math, setTimeout: () => 1, clearTimeout() {},
    setInterval: callback => { sample = callback; return 2; }, clearInterval() {},
    window: { SITE: { estadoDaSessao: () => ({ logado: true, nick: 'Conta' }) } },
    location: { origin: 'https://rubini.live', pathname: '/jogos/', href: 'https://rubini.live/jogos/' },
    document: { querySelectorAll: () => [frame] } };
  const peek = () => vm.runInNewContext(clearHistoryExpression('peek', 'Conta'), context);
  peek();
  const emit = (tipo, fase) => listeners[0]({ tipo, fase }, false, game);
  game.e.fase = { atual: 171 };
  game.e.luta = { vida: 95, vida_max: 100 };
  game.v.golpe = { ativo_s: 1 };
  emit('fase_trocou', 171);
  sample();
  game.v.golpe.ativo_s = 0;
  game.e.luta.vida = 80;
  sample();
  emit('fase_vencida', 171);
  const entry = peek().entries.at(-1);
  const build = entry.build;
  assert.equal(entry.combat.fury.min, 0.95);
  assert.equal(entry.combat.cooldown.min, 0.8);
  assert.equal(build.legacy.montage, 2);
  assert.equal(build.skills.Knight.muralha, 8);
  assert.deepEqual(Array.from(build.legacy.tiles), [1, 3]);
  game.e.herois.Knight.nos.muralha = 7;
  emit('fase_vencida', 171);
  assert.equal(peek().entries.at(-1).build, undefined);
});

test('histórico persiste, deduplica, filtra e conta clears por fase', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'rubini-history-'));
  try {
    const id = 'abc-123', store = new HistoryStore(dir);
    const clears = [1, 2, 3].map((n, i) => ({ id: 'clear-' + n, type: 'clear', phase: i ? 2 : 1,
      episode: 1, stage: i ? 2 : 1,
      at: '2026-01-01T00:00:00Z' }));
    await Promise.all([store.add(id, clears), store.add(id, clears), store.action(id, 'fury')]);
    const reopened = new HistoryStore(dir);
    const result = await reopened.list(id, { type: 'clear', phase: 2 });
    assert.equal(result.total, 2);
    assert.deepEqual(result.clearsByPhase, { 1: 1, 2: 2 });
    assert.deepEqual(result.phasePositions[2], { episode: 1, stage: 2 });
    assert.equal((await reopened.list(id, { type: 'action' })).entries[0].action, 'fury');
    await assert.rejects(reopened.list('../escape'));
    await store.add(id, Array.from({ length: HISTORY_LIMIT }, (_, i) => ({ id: 'bulk-' + i, type: 'action' })));
    assert.ok((await store.list(id)).total <= HISTORY_LIMIT);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('observa clears e só remove registros após confirmação', () => {
  const listeners = [], game = { N: { fases: { por_regiao: 10 } } };
  const frame = { src: '/jogo/jogo.html', contentWindow: { RI: { jogo: game, ouvintesDeEvento: listeners } } };
  const context = { URL, Date, Math, setTimeout: () => 1, clearTimeout() {},
    window: { SITE: { estadoDaSessao: () => ({ logado: true, nick: 'Conta' }) } },
    location: { origin: 'https://rubini.live', pathname: '/jogos/', href: 'https://rubini.live/jogos/' },
    document: { querySelectorAll: () => [frame] } };
  const notices = [];
  context.notifyHistory = payload => notices.push(payload);
  const run = (action, nick = 'Conta', ack = null) => vm.runInNewContext(
    clearHistoryExpression(action, nick, ack, 'notifyHistory'), context);
  run('peek');
  for (const listener of listeners) listener({ tipo: 'fase_vencida', fase: 14, primeira_vez: true }, false, game);
  const batch = run('peek');
  assert.deepEqual(notices, ['history']);
  assert.equal(batch.entries[0].episode, 2);
  assert.equal(batch.entries[0].stage, 4);
  assert.equal(run('peek', 'Outra'), null);
  run('ack', 'Conta', { session: 'wrong', seq: 1 });
  assert.equal(run('peek').entries.length, 1);
  run('ack', 'Conta', { session: batch.session, seq: 1 });
  assert.equal(run('peek').entries.length, 0);
  assert.deepEqual(notices, ['history']);
  game.N.bag = { melhora_garantida_depois_de: 18 };
  game.e = { bags_sem_melhora: 19 };
  listeners[0]({ tipo: 'bag', bag: { id: 20, fase: 116 } }, false, game);
  game.e.bags_sem_melhora = 0;
  listeners[0]({ tipo: 'bag', bag: { id: 21, fase: 117, melhora: true } }, false, game);
  const drops = run('peek').entries;
  assert.equal(drops[0].status, 'sem melhoria garantida');
  assert.equal(drops[1].status, 'melhoria confirmada');
  assert.equal(drops[1].details.bagId, 21);
});

test('registra os itens da bag garantida na fila ou quando ela é aberta', () => {
  const listeners = [], game = {
    N: { fases: { por_regiao: 10 }, bag: { melhora_garantida_depois_de: 18 } },
    config: { itens: { itens: [{ id: 'blister', nome: 'Enchanted Blister Ring' }, { id: 'blue', nome: 'Ring of Blue Plasma' }] } },
    e: { bags_sem_melhora: 0, bags: [{ id: 1, itens: [{ base: 'blister', forca: 4500, slots: 2 }] }] }
  };
  const frame = { src: '/jogo/jogo.html', contentWindow: { RI: { jogo: game, ouvintesDeEvento: listeners } } };
  const context = { URL, Date, Math, setTimeout: () => 1, clearTimeout() {},
    window: { SITE: { estadoDaSessao: () => ({ logado: true, nick: 'Conta' }) } },
    location: { origin: 'https://rubini.live', pathname: '/jogos/', href: 'https://rubini.live/jogos/' },
    document: { querySelectorAll: () => [frame] } };
  const peek = () => vm.runInNewContext(clearHistoryExpression('peek', 'Conta'), context);
  peek();
  const emit = event => listeners[0](event, false, game);
  emit({ tipo: 'bag', bag: { id: 1, fase: 117, melhora: true } });
  assert.deepEqual({ ...peek().entries[0].details.items[0] },
    { name: 'Enchanted Blister Ring', power: 4500, slots: 2 });
  emit({ tipo: 'bag', destino: 'aberta_sozinha', bag: { id: 2, fase: 118, melhora: true } });
  emit({ tipo: 'bag_aberta', bag: { id: 2 }, itens: [{ base: 'blue' }] });
  assert.deepEqual(Array.from(peek().entries[1].details.items), ['Ring of Blue Plasma']);
  emit({ tipo: 'bag', bag: { id: 3, fase: 119, melhora: true } });
  const sent = peek();
  emit({ tipo: 'bag_aberta', bag: { id: 3 }, itens: [{ base: 'blister', forca: 5000, slots: 1 }] });
  assert.deepEqual({ ...peek().entries.at(-1).details.items[0] },
    { name: 'Enchanted Blister Ring', power: 5000, slots: 1 });
  assert.equal(peek().entries.at(-1).action, 'bags_reveal');
  assert.equal(peek().entries.at(-1).details.bagId, 3);
  vm.runInNewContext(clearHistoryExpression('ack', 'Conta', { session: sent.session, seq: sent.entries.at(-1).seq }), context);
  assert.equal(peek().entries.length, 1);
  assert.equal(peek().entries[0].action, 'bags_reveal');
});

test('registra Lucky Stone uma vez por bag, inclusive quando a pedra só aparece na abertura', () => {
  const listeners = [];
  const game = {
    N: { fases: { por_regiao: 10 } },
    config: { itens: { itens: [{ id: 'gem', nome_en: 'Lucky Stone' }] } },
    e: { bags: [{ id: 1, itens: [{ base: 'gem' }] }] }
  };
  const frame = { src: '/jogo/jogo.html', contentWindow: { RI: { jogo: game, ouvintesDeEvento: listeners } } };
  const context = { URL, Date, Math, setTimeout: () => 1, clearTimeout() {},
    window: { SITE: { estadoDaSessao: () => ({ logado: true, nick: 'Conta' }) } },
    location: { origin: 'https://rubini.live', pathname: '/jogos/', href: 'https://rubini.live/jogos/' },
    document: { querySelectorAll: () => [frame] } };
  const peek = () => vm.runInNewContext(clearHistoryExpression('peek', 'Conta'), context);
  peek();
  const emit = event => listeners[0](event, false, game);
  emit({ tipo: 'bag', bag: { id: 1, fase: 12 } });
  emit({ tipo: 'bag_aberta', bag: { id: 1 }, itens: [{ nome: 'Lucky Stone' }] });
  emit({ tipo: 'bag', bag: { id: 2, fase: 13 } });
  emit({ tipo: 'bag_aberta', bag: { id: 2 }, itens: [{ base: 'lucky_stone' }, { nome: 'Lucky Stone' }] });
  emit({ tipo: 'bag', bag: { id: 3, itens: [{ nome: 'Lucky Stone Fragment' }] } });
  const drops = peek().entries;
  assert.deepEqual(Array.from(drops, drop => drop.action), ['lucky_stone_drop', 'lucky_stone_drop']);
  assert.deepEqual(Array.from(drops, drop => drop.details.phase), [12, 13]);
});

test('mede a fase desde a troca e a repetição desde o clear anterior', () => {
  let clock = 1000;
  class ClockDate extends Date {
    static now() { return clock; }
    constructor(...args) { super(...(args.length ? args : [clock])); }
  }
  const listeners = [], game = { N: { fases: { por_regiao: 10 } } };
  const frame = { src: '/jogo/jogo.html', contentWindow: { RI: { jogo: game, ouvintesDeEvento: listeners } } };
  const context = { URL, Date: ClockDate, Math, setTimeout: () => 1, clearTimeout() {},
    window: { SITE: { estadoDaSessao: () => ({ logado: true, nick: 'Conta' }) } },
    location: { origin: 'https://rubini.live', pathname: '/jogos/', href: 'https://rubini.live/jogos/' },
    document: { querySelectorAll: () => [frame] } };
  const peek = () => vm.runInNewContext(clearHistoryExpression('peek', 'Conta'), context);
  peek();
  const emit = (tipo, fase) => listeners[0]({ tipo, fase }, false, game);
  emit('fase_vencida', 2);
  emit('fase_trocou', 3);
  clock = 4500; emit('fase_vencida', 3);
  clock = 7000; emit('fase_vencida', 3);
  assert.deepEqual(Array.from(peek().entries, e => e.durationSeconds), [null, 3.5, 2.5]);
});

test('substitui observador antigo sem perder clears pendentes ou duplicar listeners', () => {
  let clock = 1000;
  class ClockDate extends Date {
    static now() { return clock; }
    constructor(...args) { super(...(args.length ? args : [clock])); }
  }
  const listeners = [], game = { N: { fases: { por_regiao: 10 } } };
  const oldListener = () => {};
  listeners.push(oldListener);
  const pending = { id: 'old:1', seq: 1, type: 'clear', phase: 59 };
  const frame = { src: '/jogo/jogo.html', contentWindow: { RI: { jogo: game, ouvintesDeEvento: listeners } } };
  const context = { URL, Date: ClockDate, Math, setTimeout: () => 1, clearTimeout() {},
    __rubiniClearHistory: { game, listeners, listener: oldListener, entries: [pending], seq: 1, session: 'old' },
    window: { SITE: { estadoDaSessao: () => ({ logado: true, nick: 'Conta' }) } },
    location: { origin: 'https://rubini.live', pathname: '/jogos/', href: 'https://rubini.live/jogos/' },
    document: { querySelectorAll: () => [frame] } };
  const peek = () => vm.runInNewContext(clearHistoryExpression('peek', 'Conta'), context);
  assert.equal(peek().entries[0].id, 'old:1');
  assert.equal(listeners.length, 1);
  listeners[0]({ tipo: 'fase_vencida', fase: 59 }, false, game);
  clock = 66000;
  listeners[0]({ tipo: 'fase_vencida', fase: 59 }, false, game);
  assert.equal(peek().entries.at(-1).durationSeconds, 65);
  assert.equal(peek().entries.at(-1).seq, 3);
  assert.equal(listeners.length, 1);
});
