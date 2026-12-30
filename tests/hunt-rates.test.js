import test from 'node:test';
import assert from 'node:assert/strict';
import { bestHunts } from '../src/hunt-rates.js';

test('calcula o ritmo recente e a média cumulativa, incluindo tempo sem ganhos', () => {
  const game = {
    N: { fases: { por_regiao: 1 }, frenesi: { maximo: 100 } },
    e: { fase: { atual: 1, maxima: 2 }, frenesi: 0, conta: { moedas_ganhas: 0 },
      contadores: { tempo_de_jogo_s: 0, fases_vencidas: 0 } },
    v: { fase: { atual: 1 }, time: {}, em_campo: ['Knight'],
      herois: { Knight: { level: 1, xp: 0, xp_do_level: 100000 } },
      ritmo: { xp: 1, moedas: 1, bags: 1, bonus_de_xp: 0, bonus_de_moedas: 0 } }
  };
  const ri = { ouvintesDeEvento: [] };
  const motor = { ritmoDaFase: () => ({ xp: 1, moedas: 1, bags: 1 }) };
  const read = () => bestHunts(game, motor, ri, game.e.contadores.tempo_de_jogo_s * 1000);
  read();
  for (let second = 1; second <= 125; second++) {
    game.e.contadores.tempo_de_jogo_s = second;
    game.v.herois.Knight.xp += second <= 10 ? 10 : 20;
    game.e.conta.moedas_ganhas += 5;
    if (second % 10 === 0) ri.ouvintesDeEvento[0]({ tipo: 'bag' }, false, game);
    const result = read();
    if (second === 10) assert.equal(result.session.average.exp, 600);
    if (second === 11) assert.equal(result.exp.instantRate, 7200 / 11);
  }
  const result = read();
  assert.equal(result.session.average.exp, 1152);
  assert.equal(result.session.average.gold, 300);
  assert.equal(result.exp.instantRate, 1200);
  for (let second = 126; second <= 185; second++) {
    game.e.contadores.tempo_de_jogo_s = second;
    read();
  }
  assert.equal(read().exp.instantRate, 0);
  assert.ok(read().session.average.exp < result.session.average.exp);
  game.e.fase.atual = game.v.fase.atual = 2;
  const reset = read();
  assert.equal(reset.session.seconds, 0);
  assert.equal(reset.session.average, null);
  assert.equal(reset.exp.instantRate, undefined);
});

test('recupera uma sessão de coleta criada antes da janela móvel', () => {
  const game = { N: { fases: { por_regiao: 1 }, frenesi: { maximo: 100 } },
    e: { fase: { atual: 1, maxima: 1 }, frenesi: 0, conta: { moedas_ganhas: 0 },
      contadores: { tempo_de_jogo_s: 0, fases_vencidas: 0 } },
    v: { fase: { atual: 1 }, time: {}, em_campo: ['Knight'],
      herois: { Knight: { level: 1, xp: 0, xp_do_level: 1000 } },
      ritmo: { xp: 1, moedas: 1, bags: 1, bonus_de_xp: 0, bonus_de_moedas: 0 } } };
  const ri = { ouvintesDeEvento: [] };
  const motor = { ritmoDaFase: () => ({ xp: 1, moedas: 1, bags: 1 }) };
  bestHunts(game, motor, ri, 1000);
  const session = globalThis.__rubiniHuntObservation.session;
  delete session.recent;
  delete session.startedAt;
  delete session.clears;
  delete session.deaths;
  game.e.contadores.tempo_de_jogo_s = 1;
  game.v.herois.Knight.xp = 10;
  const result = bestHunts(game, motor, ri, 2000);
  assert.equal(result.exp.instantRate, 600);
  assert.equal(result.session.average.exp, 600);
  const observer = globalThis.__rubiniHuntObservation;
  assert.equal(observer.listenerVersion, 2);
  const originalNow = Date.now;
  try {
    let time = 3000;
    Date.now = () => time;
    observer.listener({ tipo: 'fase_vencida', fase: 1 }, false, game);
    time = 7000;
    observer.listener({ tipo: 'fase_vencida', fase: 1 }, false, game);
    game.e.contadores.tempo_de_jogo_s = 6;
    game.e.contadores.fases_vencidas = 2;
    const afterClear = bestHunts(game, motor, ri, 7000);
    assert.equal(afterClear.session.average.clearSeconds, 4);
    assert.equal(afterClear.session.average.clearEstimated, false);
  } finally {
    Date.now = originalNow;
  }
});

test('aplica o limite de presentes de boss e campeão à parte correspondente do rendimento', () => {
  const game = {
    N: { fases: { por_regiao: 10 }, frenesi: { maximo: 100, multiplicador_cheia: 2 },
      bencao_do_painel: { teto_x: 6 }, ondas: { hordas: { campeao: {
        parte_da_xp_do_boss: 0.25, parte_das_moedas_do_boss: 0.25
      } } } },
    e: { fase: { atual: 1, maxima: 2 }, frenesi: 0, presentes: [{ tipos: { velocidade: 4, xp: 3, moedas: 2 } }],
      contadores: { presente: { passou_s: 1, sem_nada_s: 4 } } },
    v: { fase: { atual: 1 }, time: {}, frenesi: { ligado: true, do_presente: true, multiplicador: 4 },
      ritmo: { xp: 150, moedas: 150, bags: 1, bruto: {
        xp: 100, moedas: 100, fases: 1, parte_das_ondas_xp: 0.7, parte_das_ondas_moedas: 0.7
      } } }
  };
  const motor = { ritmoDaFase: (_n, _t, _phase, frenzy) => {
    assert.equal(frenzy, 3);
    return { xp: 100, moedas: 100, bags: 1, fases: 1, parte_das_ondas_xp: 0.4, parte_das_ondas_moedas: 0.4 };
  } };
  const result = bestHunts(game, motor);
  assert.ok(Math.abs(result.exp.currentRate - 210) < 1e-9);
  assert.ok(Math.abs(result.gold.currentRate - 170) < 1e-9);
  assert.ok(Math.abs(result.exp.rate - 270) < 1e-9);
  assert.ok(Math.abs(result.gold.rate - 190) < 1e-9);
  assert.equal(result.bag.rate, 1);
});

test('projeta o ciclo da Fúria com Berserk em todas as fases', () => {
  const game = {
    N: { fases: { por_regiao: 1 }, frenesi: { maximo: 100, multiplicador_cheia: 2 },
      arvore: { teto_de_velocidade: 3 } },
    e: { fase: { atual: 1, maxima: 2 }, frenesi: 100 },
    v: { fase: { atual: 1 }, time: { dano: 100, velocidade: 2, dano_com_frenesi: 0.2 },
      frenesi: { fracao: 1, multiplicador: 2, ligado: true },
      golpe: { dura_s: 10, espera_total_s: 40, ativo_s: 0, espera_s: 4, x: 2 },
      ritmo: { xp: 150, moedas: 80, bags: 1, bruto: { xp: 100, moedas: 40 } } }
  };
  const motor = { ritmoDaFase(_n, _team, phase, frenzy, fury) {
    assert.equal(frenzy, 1);
    if (fury === 1) {
      assert.equal(phase, 1);
      return { xp: 200, moedas: 75, bags: 3 };
    }
    assert.equal(fury, 0.25);
    return { xp: 120 * phase, moedas: 50 * phase, bags: 2 * phase };
  } };
  const result = bestHunts(game, motor);
  assert.deepEqual(result.fury, { duration: 10, cooldown: 30 });
  assert.equal(result.dps, 450);
  assert.deepEqual([result.exp, result.gold, result.bag].map(m => [m.currentRate, m.rate]),
    [[180, 360], [100, 200], [2, 4]]);
  assert.equal(result.exp.combinedRate, undefined);

  game.v.golpe.ativo_s = 8;
  const ri = { campeao: { berserk: () => ({ ligado: true, estreito: '2x 59:00', minimo: '59:00' }) } };
  const overlap = bestHunts(game, motor, ri);
  assert.equal(overlap.berserkRemaining, '59:00');
  assert.equal(overlap.fury.remaining, 8);
  assert.equal(overlap.fury.dps, 720);
  assert.equal(overlap.dps, result.dps);
  assert.deepEqual([overlap.exp, overlap.gold, overlap.bag].map(m => m.combinedRate), [300, 150, 3]);
  assert.deepEqual(overlap.exp.top, result.exp.top);

  game.v.golpe.ativo_s = 0;
  assert.equal(bestHunts(game, motor, ri).exp.combinedRate, undefined);
});

test('limita o power a 33% acima do grupo e seleciona um resultado por episódio', () => {
  const game = {
    N: { fases: { por_regiao: 2 }, frenesi: { maximo: 10 } },
    e: { fase: { atual: 1, maxima: 6 }, frenesi: 5 },
    v: { fase: { atual: 1 }, grupo: { forca: 100 }, time: {},
      ritmo: { xp: 1, moedas: 1, bags: 1, bonus_de_xp: 0, bonus_de_moedas: 0 } }
  };
  const motor = {
    forcaRecomendada: (_n, _t, phase) => phase === 6 ? 134 : 133,
    ritmoDaFase: (_n, _t, phase) => ({ xp: phase, moedas: phase, bags: phase, vence: true })
  };
  const result = bestHunts(game, motor);
  for (const mode of ['exp', 'gold', 'bag']) {
    assert.deepEqual(result[mode].top.map(item => item.phase), [5, 4, 2]);
  }
});

test('classifica três fases por rendimento e prioriza a atual nos empates', () => {
  const game = { N: { fases: { por_regiao: 1 }, frenesi: { maximo: 10 } },
    e: { fase: { atual: 4, maxima: 5 }, frenesi: 5 },
    v: { fase: { atual: 4 }, time: {}, ritmo: { xp: 20, moedas: 30, bags: 2,
      bonus_de_xp: 1, bonus_de_moedas: 0 } } };
  const rates = [null, [15, 40, 1], [20, 10, 4], [5, 20, 3], [], [10, 50, 0]];
  const result = bestHunts(game, { ritmoDaFase: (_n, _t, phase) => {
    const [xp, moedas, bags] = rates[phase];
    return { xp, moedas, bags };
  } });
  assert.deepEqual(result.exp.top.map(x => x.phase), [2, 1, 4]);
  assert.deepEqual(result.gold.top.map(x => x.phase), [5, 1, 4]);
  assert.deepEqual(result.bag.top.map(x => x.phase), [2, 3, 4]);
  assert.equal(result.bag.phase, 2);
  assert.equal(result.exp.rate, 40);
});

test('mede a XP por herói na virada de nível e exclui fases com risco de derrota', () => {
  const game = {
    N: { fases: { por_regiao: 10 }, frenesi: { maximo: 100 } },
    e: { fase: { atual: 117, maxima: 134 }, frenesi: 100, conta: { moedas_ganhas: 0 },
      contadores: { tempo_de_jogo_s: 0, fases_vencidas: 0 } },
    v: { fase: { atual: 117 }, mapa: [{ fases: [{ numero: 117, vencida: true }] }],
      grupo: { forca: 281000 }, frenesi: { multiplicador: 2 }, time: {}, em_campo: ['Druid', 'Knight'],
      herois: { Druid: { level: 134, xp: 900, xp_do_level: 1000 }, Knight: { level: 150, xp: 0 } },
      ritmo: { xp: 100, moedas: 10, bags: 1, bonus_de_xp: 0, bonus_de_moedas: 0, vence: true } }
  };
  const motor = {
    ritmoDaFase: (_n, _t, phase) => ({ xp: 500, moedas: 20, bags: 3, vence: phase !== 133 }),
    forcaRecomendada: (_n, _t, phase) => phase === 117 ? 303000 : phase === 134 ? 584000 : 250000
  };
  const ri = { ouvintesDeEvento: [] };
  game.e.medida = { moedas: 0, ultimo: {} };
  const read = seconds => bestHunts(game, motor, ri, seconds * 1000);
  const initialRanking = read(0).exp.top.map(item => [item.phase, item.rate]);
  const event = tipo => ri.ouvintesDeEvento[0]({ tipo }, false, game);
  for (let i = 1; i <= 6; i++) {
    game.e.contadores.tempo_de_jogo_s += 10;
    game.e.conta.moedas_ganhas += 5000;
    game.e.medida.moedas += 50;
    if (i === 4) {
      game.e.medida.ultimo.moedas = game.e.medida.moedas;
      game.e.medida.moedas = 0;
    }
    game.v.herois.Druid.level = 135;
    game.v.herois.Druid.xp = i * 200 - 100;
    game.v.herois.Knight.xp += 150;
    if (i % 3 === 0) {
      game.e.contadores.fases_vencidas++;
      event('bag');
    }
    read(i * 10);
  }
  const result = read(60);
  assert.deepEqual(result.exp.top.map(item => [item.phase, item.rate]), initialRanking);
  assert.equal(result.heroes.Druid, 1200);
  assert.equal(result.exp.currentRate, 900);
  assert.equal(result.gold.currentRate, 300);
  assert.equal(result.bag.currentRate, 2);
  game.v.golpe = { dura_s: 13, espera_total_s: 82, x: 2 };
  const projected = read(60);
  assert.equal(projected.gold.currentRate, 20);
  assert.equal(projected.gold.measuredRate, 300);
  assert.equal(projected.exp.measuredRate, 900);
  assert.equal(projected.bag.measuredRate, 2);
  assert.equal(result.safe, true);
  assert.equal(ri.ouvintesDeEvento.length, 1);
  for (const mode of ['exp', 'gold', 'bag']) {
    assert.ok(result[mode].top.every(item => item.phase < 133));
  }
  event('caiu');
  game.e.contadores.tempo_de_jogo_s += 10;
  assert.equal(read(70).safe, false);
  game.v.frenesi.multiplicador = 1;
  assert.equal(read(80).seconds, 70);
  assert.equal(read(80).heroes, undefined);
});
