import test from 'node:test';
import assert from 'node:assert/strict';
import { upgradePower } from '../src/upgrade-power.js';

test('calcula o máximo e a referência da garantia apenas com raridades disponíveis', () => {
  const N = { equipamento: { variacao_da_forca: 0.15, raridades: [
    { chance_na_bag: 1, forca: 10, regiao_minima: 1 },
    { chance_na_bag: 1, forca: 20, regiao_minima: 4 },
    { chance_na_bag: 0, forca: 100, regiao_minima: 1 },
    { chance_na_bag: 1, forca: 200, regiao_minima: 1, escondida: true }
  ] } };
  const motor = { regiaoDaFase: (_n, phase) => [phase], forcaDoItem: (_n, _phase, grade) => grade.forca };
  assert.deepEqual(upgradePower(N, motor, 1), { maximum: 11.5, guarantee: 8.5 });
  assert.deepEqual(upgradePower(N, motor, 4), { maximum: 23, guarantee: 17 });
  assert.equal(upgradePower(N, motor, 0), null);
});
