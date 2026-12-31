import test from 'node:test';
import assert from 'node:assert/strict';
import '../public/forge-catalog.js';
import '../public/forge.js';

const catalog = globalThis.RubiniForgeCatalog;
const forge = globalThis.RubiniForge;

test('busca por nome ou ID e mantém a raridade na seleção', () => {
  const matches = forge.search(catalog, 'sword');
  assert.ok(matches.length > 0);
  assert.ok(matches.every(item => item[0].includes('sword') || item[1].toLowerCase().includes('sword')));
  assert.deepEqual(forge.search(catalog, 's'), []);
  assert.ok(catalog.items.every(item => Number.isSafeInteger(catalog.maxByGrade[item[3]])));
});

test('aceita poder inteiro, decimal e abreviações', () => {
  assert.equal(forge.parsePower('1.250'), 1250);
  assert.equal(forge.parsePower('1,25k'), 1250);
  assert.equal(forge.parsePower('2.5M'), 2500000);
  assert.equal(forge.parsePower('1.234,5'), 1234.5);
  for (const value of ['', '-2', '0', 'abc', '1,2,3']) assert.equal(forge.parsePower(value), null);
});

test('usa o poder base para projetar tiers sem crescimento composto', () => {
  const sword = ['sword', 'Sword', 'arma', 'comum'];
  const result = forge.simulate(catalog, sword, 1300, 5, 10);
  assert.equal(result.base, 1000);
  assert.equal(result.power, 1600);
  assert.equal(result.difference, 300);
  assert.equal(result.effect.name, 'Heavy Blow');
  assert.equal(result.effect.chance, 0.05);
  assert.equal(forge.simulate(catalog, sword, 1000, 0, 11), null);
  assert.equal(forge.simulate(catalog, sword, 1000, -1, 1), null);
  assert.equal(forge.simulate(catalog, ['ring', 'Ring', 'anel', 'comum'], 1000, 0, 1).effect, null);
});

test('projeta Falcon Rod sem exigir uma classe', () => {
  const result = forge.simulate(catalog, ['falcon-rod', 'Falcon Rod', 'arma', 'epico'], 5820, 0, 10);
  assert.equal(result.power, 9312);
});
