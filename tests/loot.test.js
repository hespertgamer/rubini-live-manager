import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { calculateLootOdds, lootExpression } from '../src/loot.js';

test('ordena regiões pela chance conjunta de raridade, herói e espaço', () => {
  const numbers = { hunts: [{}, {}], fases: { por_regiao: 10 }, equipamento: { espacos: [{}, {}] } };
  const motor = {
    chancesDeGrade: () => [[{ nome: 'comum' }, 3], [{ nome: 'raro' }, 1]],
    escolheItemDoCatalogo: (_n, _c, p) => ({ id: p.regiao === 1
      ? (p.dono === 'A' && p.espaco === 0 && p.raridade === 'comum' ? 'target' : 'other')
      : (p.raridade === 'raro' ? 'target' : 'other') })
  };
  const rows = calculateLootOdds(motor, numbers, {}, ['A', 'B'], 0, 'target', 10);
  assert.equal(rows[0].region, 2);
  assert.equal(rows[0].probability, 0.25);
  assert.equal(rows[0].unlocked, false);
  assert.equal(rows[1].probability, 0.1875);
});

test('busca catálogo somente na conta conectada', () => {
  const game = { config: { itens: { itens: [{ id: 'boots', nome: 'Boots', grade: 'comum', espaco: 'bota' }] } },
    v: { em_campo: ['A'] }, N: { hunts: [] } };
  const frame = { src: '/jogo/jogo.html', contentWindow: { RI: { jogo: game },
    MotorRubiniIdle: { chancesDeGrade() {}, escolheItemDoCatalogo() {} } } };
  const context = { URL, window: { SITE: { estadoDaSessao: () => ({ logado: true, nick: 'Conta' }) } },
    location: { origin: 'https://rubini.live', pathname: '/jogos/', href: 'https://rubini.live/jogos/' },
    document: { querySelectorAll: () => [frame] } };
  const search = nick => vm.runInNewContext(lootExpression(nick, { query: 'boots' }), context);
  assert.equal(search('Conta').items[0].id, 'boots');
  assert.equal(search('Outra').ok, false);
  game.config.itens.itens.push({ id: 'soulbastion', nome: 'Soulbastion', grade: 'dourado' });
  game.config.itens.grades = [{ id: 'dourado', nome_en: 'Legendary', cor: '#F6D27A' }, { id: 'comum', nome_en: 'Common' }];
  game.N.equipamento = { raridades: [{ nome: 'comum' }, { nome: 'dourado' }] };
  game.v.em_campo = [];
  const grades = nick => vm.runInNewContext(lootExpression(nick, { grades: true }), context);
  assert.deepEqual(Array.from(grades('Conta').grades, row => row.id), ['comum', 'dourado']);
  assert.equal(grades('Conta').grades[1].color, '#F6D27A');
  assert.equal(vm.runInNewContext(lootExpression('Conta', { query: 'Soulbastion' }), context).items[0].grade, 'Legendary');
  assert.equal(grades('Outra').ok, false);
});
