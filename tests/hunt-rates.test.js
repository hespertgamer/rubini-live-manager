import test from 'node:test';
import assert from 'node:assert/strict';
import { bestHunts } from '../src/hunt-rates.js';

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
  assert.equal(result.safe, true);
  assert.equal(ri.ouvintesDeEvento.length, 1);
  for (const mode of ['exp', 'gold', 'bag']) {
    assert.ok(result[mode].top.every(item => item.phase < 133));
  }
  event('caiu');
  game.e.contadores.tempo_de_jogo_s += 10;
  assert.equal(read(70).safe, false);
  game.v.frenesi.multiplicador = 1;
  assert.equal(read(80).seconds, 0);
  assert.equal(read(80).heroes, undefined);
});
