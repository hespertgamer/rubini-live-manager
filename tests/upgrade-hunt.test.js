import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { upgradeWatcherExpression, upgradeAuxCandidates, upgradeAuxFits } from '../src/upgrade-hunt.js';
import { gameWatcherExpression } from '../src/fury-action.js';
import { sustain } from '../src/skills.js';

function fixture(slot = 0) {
  const item = (id, nome) => ({ id, nome, forca: 1500, travado: true, tier: 0, dono: 'Sorcerer', espaco: slot });
  const food = item(11, 'Wand of Defiance'), target = item(12, 'Cobra Wand');
  const strongest = { ...item(13, 'Wand of Everblazing'), travado: false, forca: 2000 };
  const equipped = [], bag = [food, strongest], commands = [];
  equipped[slot] = target;
  const equipmentView = [];
  equipmentView[slot] = { get item() { return equipped[slot]; } };
  const phase = { atual: 72, maxima: 78, auto: true };
  const guarantee = { faltam: 2, vale: true };
  const fight = { fase: 'lutando', onda: { tipo: 'comum', monstros: [] } };
  const game = {
    N: { fases: { por_regiao: 10 } },
    e: { fase: phase, luta: fight, bolsa: bag, herois: { Sorcerer: { equip: equipped } }, bags_sem_melhora: 17 },
    v: { fase: phase, bolsa: bag, em_campo: ['Sorcerer'],
      legacy: { montagens: [0, 1, 2].map(n => ({ n, pode: true, em_uso: true })) },
      herois: { Sorcerer: { equip: equipmentView } },
      bags: { fila: [{ id: 6, melhora: true, fase: 78 }], melhora_garantida: guarantee } },
    cmd(command) {
      commands.push(command);
      if (command.tipo === 'avancar_sozinho') phase.auto = command.ligado;
      if (command.tipo === 'ir_para_fase') phase.atual = command.fase;
      if (command.tipo === 'equipar') {
        const index = bag.findIndex(copy => copy.id === command.id);
        assert.equal(command.heroi, 'Sorcerer');
        assert.ok(index >= 0);
        [equipped[slot], bag[index]] = [bag[index], equipped[slot]];
      }
      return { ok: true };
    }
  };
  const ri = { jogo: game, ouvintesDeEvento: [] };
  const frame = { src: '/jogo/jogo.html', contentWindow: { RI: ri } };
  const context = {
    URL, location: { origin: 'https://rubini.live', pathname: '/jogos/', href: 'https://rubini.live/jogos/' },
    document: { querySelectorAll: () => [frame] },
    window: { SITE: { estadoDaSessao: () => ({ logado: true, nick: 'Conta' }) } },
    setInterval: () => 1, clearInterval() {}, setTimeout, clearTimeout
  };
  const settings = { nickname: 'conta', upgrade: { food: 'wand of defiance', target: 'Cobra Wand' } };
  const sync = () => ({ upgradeStatus: vm.runInNewContext(upgradeWatcherExpression(settings.upgrade, settings.nickname), context) });
  const tick = () => context.window.__rubiniUpgrade.check();
  const drop = bag => ri.ouvintesDeEvento.forEach(listener => listener({ tipo: 'bag', bag }, false, game));
  const boss = (tipo, vida) => {
    fight.onda = { tipo, fase: phase.atual, monstros: [{ tipo, vida, vida_max: 1000 }] };
  };
  return { game, food, target, strongest, phase, guarantee, commands, settings, sync, tick, drop, ri, context, boss };
}

test('salvar novamente revalida o ID da peça travada sem desativar a hunt', () => {
  const f = fixture();
  f.settings.upgrade.saveRevision = 'primeiro';
  f.sync(); f.tick(); f.tick();
  const watcher = f.context.window.__rubiniUpgrade;
  f.game.e.herois.Sorcerer.equip[0] = { ...f.food, id: 101 };
  assert.match(f.sync().upgradeStatus, /Os itens travados mudaram/);
  f.settings.upgrade.saveRevision = 'segundo';
  assert.doesNotMatch(f.sync().upgradeStatus, /Os itens travados mudaram/);
  assert.equal(f.context.window.__rubiniUpgrade, watcher);
  assert.equal(watcher.upgradeCycle.pair.foodId, 101);
});

test('volta ao farm após a bag no destino mesmo sem marcador de melhoria ou com venda automática', () => {
  for (const sold of [false, true]) {
    const f = fixture();
    f.sync(); f.tick(); f.tick();
    f.guarantee.faltam = 1;
    f.tick(); f.tick(); f.tick();
    assert.equal(f.phase.atual, 78);
    const bag = { id: 91, fase: 78, melhora: false };
    f.ri.ouvintesDeEvento.forEach(listener => listener({ tipo: 'bag', bag, destino: sold ? 'vendida' : 'fila' }, false, f.game));
    f.guarantee.faltam = 19;
    f.tick(); f.tick(); f.tick();
    assert.equal(f.phase.atual, 65);
    assert.equal(f.game.e.herois.Sorcerer.equip[0], f.food);
  }
});

test('retorna após zerar o contador mesmo quando a peça travada desaparece', () => {
  const f = fixture();
  f.sync(); f.tick(); f.tick();
  f.guarantee.faltam = 1;
  f.tick(); f.tick(); f.tick();
  assert.equal(f.phase.atual, 78);
  f.game.e.bags_sem_melhora = 0;
  f.guarantee.faltam = 19;
  const bag = f.game.e.bolsa;
  bag.splice(bag.findIndex(item => item.id === f.food.id), 1);
  f.tick();
  assert.equal(f.phase.atual, 65);
});

test('seleciona a peça mais forte que preserva a garantia e restaura o set', () => {
  const f = fixture();
  const old = { id: 20, nome: 'Elmo antigo', dono: 'Sorcerer', espaco: 1, tier: 0, forca: 1000 };
  const strong = { id: 21, nome: 'Elmo forte', dono: 'Sorcerer', espaco: 1, tier: 0, forca: 3000 };
  const fit = { id: 22, nome: 'Elmo útil', dono: 'Sorcerer', espaco: 1, tier: 0, forca: 2500 };
  const tier = { id: 23, nome: 'Elmo tier', dono: 'Sorcerer', espaco: 1, tier: 1, forca: 4000 };
  const slots = f.game.e.herois.Sorcerer.equip;
  slots[1] = old;
  f.game.v.herois.Sorcerer.equip[1] = { get item() { return slots[1]; } };
  f.game.e.bolsa.push(strong, fit, tier);
  const apply = f.game.cmd;
  f.game.cmd = command => {
    if (command.tipo !== 'equipar' || ![20, 21, 22, 23].includes(command.id)) return apply(command);
    const index = f.game.e.bolsa.findIndex(item => item.id === command.id);
    [slots[1], f.game.e.bolsa[index]] = [f.game.e.bolsa[index], slots[1]];
    f.commands.push(command);
    return { ok: true };
  };
  f.context.window.__rubiniGame = {};
  f.context.document.querySelectorAll()[0].contentWindow.MotorRubiniIdle = {
    visao: (_n, _c, state) => ({ bags: { melhora_garantida: { vale: state.herois.Sorcerer.equip[1].id === 22 } } })
  };
  // The simulator stub has no skill tree, so skill handling remains inactive.
  const candidates = upgradeAuxCandidates(f.game, { hero: 'Sorcerer', slot: 0, pair: { foodId: 11, targetId: 12 } });
  assert.deepEqual(candidates.filter(c => c.slot === 1).map(c => c.id), [21, 22]);
  assert.equal(upgradeAuxFits(f.game, f.context.document.querySelectorAll()[0].contentWindow.MotorRubiniIdle,
    candidates.find(c => c.id === 22)), true);
  assert.equal(slots[1], old);
  f.sync(); f.tick(); f.tick();
  f.guarantee.faltam = 1; f.guarantee.vale = false;
  f.tick(); f.tick(); f.tick(); f.tick();
  assert.equal(slots[1].id, 22);
  f.guarantee.vale = true;
  f.drop({ id: 90, fase: 78, melhora: true });
  f.guarantee.faltam = 19;
  f.tick(); f.tick();
  assert.equal(slots[1].id, 20);
});

test('Fury dispara enquanto a hunt aguarda a resposta da troca de equipamento', async () => {
  const f = fixture();
  f.sync();
  const apply = f.game.cmd;
  let confirm;
  f.game.cmd = command => {
    if (command.tipo !== 'equipar') return apply(command);
    return { pendente: true, quandoChegar: callback => { confirm = () => callback(apply(command)); } };
  };
  f.tick();
  f.game.v.golpe = { pronto: true };
  const settings = { enabled: true, mode: 'all', nickname: 'conta' };
  vm.runInNewContext(gameWatcherExpression(settings), f.context);
  confirm();
  await new Promise(setImmediate);
  const result = vm.runInNewContext(gameWatcherExpression(settings), f.context);
  assert.equal(result.results[0].ok, true);
  assert.deepEqual(f.commands.map(command => command.tipo), ['avancar_sozinho', 'usar_golpe', 'equipar']);
});

test('troca na última bag e repete a rota após uma melhoria nova na fase mais alta', () => {
  const f = fixture();
  f.sync();
  f.tick();
  f.tick();
  assert.match(f.sync().upgradeStatus, /7-5.*2 bags/);
  assert.equal(f.phase.atual, 65);
  assert.equal(f.game.e.herois.Sorcerer.equip[0], f.food);
  f.guarantee.faltam = 1;
  f.guarantee.vale = false;
  f.tick();
  assert.equal(f.phase.atual, 78);
  assert.equal(f.game.e.herois.Sorcerer.equip[0], f.food);
  f.tick();
  assert.equal(f.game.e.herois.Sorcerer.equip[0], f.target);
  assert.match(f.sync().upgradeStatus, /Garantia indisponível/);
  f.guarantee.vale = true;
  f.tick();
  assert.match(f.sync().upgradeStatus, /8-8.*Cobra Wand.*próxima bag/);
  assert.equal(f.game.e.herois.Sorcerer.equip[0], f.target);
  f.phase.maxima = 79;
  f.drop({ id: 7, fase: 78, comprada: true });
  f.drop({ id: 8, fase: 65, melhora: true });
  f.tick();
  assert.equal(f.phase.atual, 78);
  assert.equal(f.commands.length, 5);
  f.drop({ id: 9, fase: 78, melhora: true });
  f.tick();
  f.guarantee.faltam = 19;
  f.tick();
  assert.equal(f.phase.atual, 65);
  assert.equal(f.game.e.herois.Sorcerer.equip[0], f.food);
  f.guarantee.faltam = 1;
  f.tick();
  f.tick();
  assert.equal(f.phase.atual, 79);
  f.boss('boss', 49);
  f.tick();
  assert.equal(f.game.e.herois.Sorcerer.equip[0], f.target);
  f.settings.upgrade = null;
  f.sync();
  assert.equal(f.ri.ouvintesDeEvento.length, 0);
});

test('só usa peças travadas e aceita outro nome salvo durante a hunt', () => {
  const f = fixture();
  f.target.travado = false;
  assert.match(f.sync().upgradeStatus, /Trave o item Cobra Wand/);
  f.target.travado = true;
  f.game.v.bolsa.push({ ...f.food, id: 13 });
  assert.match(f.sync().upgradeStatus, /mais de um item travado/);
  assert.equal(f.commands.length, 0);
  f.game.v.bolsa.pop();
  f.sync();
  f.tick();
  f.tick();
  f.game.v.bolsa.push({ ...f.target, id: 14, nome: 'Wand of Defiance II' });
  f.settings.upgrade.target = 'Wand of Defiance II';
  f.guarantee.faltam = 1;
  f.sync();
  f.tick();
  f.boss('boss', 50);
  f.tick();
  assert.equal(f.game.e.herois.Sorcerer.equip[0].id, 14);
  assert.equal(f.ri.ouvintesDeEvento.length, 1);
});

test('recusa a troca se o ID do Lion Spangenhelm aponta para outro modelo no jogo', () => {
  const f = fixture(2);
  f.food.nome = f.settings.upgrade.food = 'Spangenhelm';
  f.target.nome = 'Lion Spangenhelm';
  f.settings.upgrade.target = 'lion spanhelm';
  f.food.base = 'spangenhelm';
  f.target.base = 'lion-spangenhelm';
  f.game.config = { itens: { itens: [
    { id: 'spangenhelm', nome: 'Spangenhelm' },
    { id: 'lion-spangenhelm', nome: 'Lion Spangenhelm' },
    { id: 'terra-helmet', nome: 'Terra Helmet' }
  ] } };
  f.sync();
  f.tick();
  f.tick();
  f.game.e.bolsa = f.game.v.bolsa.map(item => item.id === f.target.id ? { ...item, base: 'terra-helmet' } : item);
  f.guarantee.faltam = 1;
  assert.match(f.sync().upgradeStatus, /Identificação divergente para Lion Spangenhelm/);
  assert.equal(f.game.e.herois.Sorcerer.equip[2], f.food);
  assert.equal(f.commands.some(command => command.id === f.target.id), false);
});

test('só equipa os dois elmos informados durante todo o ciclo, mesmo com um elmo mais forte na bolsa', () => {
  const f = fixture(2);
  f.food.nome = f.settings.upgrade.food = 'Spangenhelm';
  f.target.nome = f.settings.upgrade.target = 'Lion Spangenhelm';
  f.strongest.nome = 'Outro Helmet';
  f.sync();
  f.tick();
  f.tick();
  f.guarantee.faltam = 1;
  f.tick();
  f.tick();
  for (const tipo of ['comum', 'campeao', 'boss']) {
    for (const vida of [1000, 51, 50, 1]) {
      f.boss(tipo, vida);
      f.tick();
      assert.equal(f.game.e.herois.Sorcerer.equip[2], f.target);
    }
  }
  f.drop({ id: 23, fase: 78, melhora: true });
  f.guarantee.faltam = 19;
  f.tick();
  f.tick();
  const equippedIds = f.commands.filter(command => command.tipo === 'equipar').map(command => command.id);
  assert.deepEqual(equippedIds, [f.food.id, f.target.id, f.food.id]);
});

test('recebe a melhoria durante uma onda comum e retorna ao farm sem equipar a peça mais forte', () => {
  const f = fixture();
  f.sync();
  f.tick();
  f.tick();
  f.guarantee.faltam = 1;
  f.tick();
  f.tick();
  assert.equal(f.phase.atual, 78);
  assert.equal(f.game.e.herois.Sorcerer.equip[0], f.target);
  f.boss('comum', 800);
  f.drop({ id: 9, fase: 78, melhora: true });
  f.guarantee.faltam = 19;
  f.tick();
  f.tick();
  assert.equal(f.phase.atual, 65);
  assert.equal(f.game.e.herois.Sorcerer.equip[0], f.food);
  assert.equal(f.commands.some(command => command.id === f.strongest.id), false);
});

test('usa a fase escolhida, volta ao farm e usa a última liberada ao limpar o campo', () => {
  const f = fixture();
  f.settings.upgrade.phase = '8-3';
  f.sync();
  f.tick();
  f.tick();
  assert.equal(f.phase.atual, 65);
  f.guarantee.faltam = 1;
  f.tick();
  f.tick();
  f.boss('boss', 50);
  f.tick();
  assert.match(f.sync().upgradeStatus, /8-3.*Cobra Wand/);
  assert.equal(f.phase.atual, 73);
  f.drop({ id: 7, fase: 78, melhora: true });
  f.tick();
  assert.equal(f.phase.atual, 73);
  f.drop({ id: 8, fase: 73, melhora: true });
  f.guarantee.faltam = 19;
  f.tick();
  f.tick();
  assert.equal(f.phase.atual, 65);
  delete f.settings.upgrade.phase;
  f.guarantee.faltam = 1;
  f.sync();
  f.tick();
  assert.equal(f.phase.atual, 78);
});

test('usa a mesma peça travada nas duas fases sem reequipá-la', () => {
  const f = fixture(2);
  f.settings.upgrade = { food: 'cobra wand', target: 'Cobra Wand', farmPhase: '8-1', phase: '8-8' };
  f.sync();
  f.tick();
  assert.equal(f.phase.atual, 71);
  f.guarantee.faltam = 1;
  f.tick();
  f.tick();
  assert.equal(f.phase.atual, 78);
  f.drop({ id: 23, fase: 78, melhora: true });
  f.guarantee.faltam = 19;
  f.tick();
  assert.equal(f.phase.atual, 71);
  assert.equal(f.game.e.herois.Sorcerer.equip[2], f.target);
  assert.equal(f.commands.some(command => command.tipo === 'equipar'), false);
});

test('alterna dois anéis travados pelo nome informado', () => {
  const f = fixture(2);
  f.food.nome = 'Crystal Ring';
  f.settings.upgrade = { food: 'crystal ring', target: 'Crystal Ring' };
  f.target.nome = f.settings.upgrade.target = 'Life Ring';
  const equipped = f.game.e.herois.Sorcerer.equip;
  f.food.travado = false;
  assert.match(f.sync().upgradeStatus, /Trave o item/);
  assert.equal(f.commands.length, 0);
  f.food.travado = true;
  f.sync();
  f.tick();
  f.tick();
  assert.equal(equipped[2], f.food);
  f.guarantee.faltam = 1;
  f.tick();
  f.tick();
  f.boss('campeao', 49);
  f.tick();
  assert.equal(equipped[2], f.target);
  f.food.travado = false;
  assert.match(f.sync().upgradeStatus, /Trave o item/);
  assert.equal(f.commands.length, 5);
});

test('valida a família e a compatibilidade com o personagem antes de trocar', () => {
  const f = fixture();
  f.food.espaco = 1;
  assert.match(f.sync().upgradeStatus, /mesma família/);
  f.food.espaco = 0;
  f.food.dono = 'Knight';
  assert.match(f.sync().upgradeStatus, /mesmo personagem/);
  assert.equal(f.commands.length, 0);
  f.food.quem_pode_usar = ['Knight', 'Sorcerer'];
  f.sync();
  f.tick();
  assert.equal(f.game.e.herois.Sorcerer.equip[0], f.food);
  assert.equal(f.commands.at(-1).heroi, 'Sorcerer');
});

test('fase bloqueada ou fora do episódio não dispara troca de equipamento nem de fase', () => {
  const f = fixture();
  f.settings.upgrade.phase = '8-9';
  assert.match(f.sync().upgradeStatus, /bloqueada/);
  f.settings.upgrade.phase = '7-11';
  assert.match(f.sync().upgradeStatus, /10 fases/);
  f.settings.upgrade.phase = '8-3';
  f.settings.upgrade.farmPhase = '9-1';
  assert.match(f.sync().upgradeStatus, /9-1.*bloqueada/);
  assert.equal(f.commands.length, 0);
});

test('farma e retorna à fase de bags escolhida, mesmo quando a 7-5 está bloqueada', () => {
  const f = fixture();
  f.phase.maxima = 63;
  f.phase.atual = 62;
  f.settings.upgrade.farmPhase = '5-4';
  f.sync();
  f.tick();
  f.tick();
  assert.equal(f.phase.atual, 44);
  assert.match(f.sync().upgradeStatus, /5-4.*Wand of Defiance/);
  f.guarantee.faltam = 1;
  f.tick();
  f.tick();
  assert.equal(f.phase.atual, 63);
  f.boss('boss', 50);
  f.tick();
  assert.match(f.sync().upgradeStatus, /7-3.*Cobra Wand/);
  f.drop({ id: 10, fase: 63, melhora: true });
  f.guarantee.faltam = 19;
  f.tick();
  f.tick();
  assert.equal(f.phase.atual, 44);
  assert.equal(f.game.e.herois.Sorcerer.equip[0], f.food);
  f.phase.maxima = 78;
  delete f.settings.upgrade.farmPhase;
  f.sync();
  assert.equal(f.phase.atual, 65);
});

test('confere a garantia com o alvo na fase de destino, mesmo se ela sumir na fase de farm', () => {
  const f = fixture(3);
  f.settings.upgrade.farmPhase = '7-8';
  f.settings.upgrade.phase = '11-4';
  f.phase.maxima = 112;
  f.sync();
  f.tick();
  f.tick();
  f.guarantee.faltam = 1;
  f.tick();
  f.guarantee.vale = false;
  f.tick();
  assert.equal(f.phase.atual, 104);
  assert.equal(f.game.e.herois.Sorcerer.equip[3], f.target);
  f.guarantee.vale = true;
  assert.match(f.sync().upgradeStatus, /11-4.*Cobra Wand.*próxima bag/);
});

test('mantém o alvo no destino quando a garantia está temporariamente indisponível', () => {
  const f = fixture();
  f.sync();
  f.tick();
  f.tick();
  f.guarantee.faltam = 1;
  f.guarantee.vale = false;
  f.tick();
  assert.equal(f.phase.atual, 78);
  f.tick();
  assert.equal(f.game.e.herois.Sorcerer.equip[0], f.target);
  f.tick();
  assert.match(f.sync().upgradeStatus, /Garantia indisponível/);
  f.guarantee.vale = true;
  assert.match(f.sync().upgradeStatus, /próxima bag/);
  f.drop({ id: 12, fase: 78, melhora: true });
  f.guarantee.faltam = 19;
  f.tick();
  f.tick();
  assert.equal(f.phase.atual, 65);
  assert.equal(f.game.e.herois.Sorcerer.equip[0], f.food);
});

test('aguarda a confirmação do equipamento antes de mudar de fase e reconhece a melhoria pelo contador', async () => {
  const f = fixture();
  f.sync();
  f.tick();
  f.tick();
  const apply = f.game.cmd;
  let confirm;
  f.game.cmd = command => {
    if (command.tipo !== 'equipar' || command.id !== f.target.id) return apply(command);
    return { pendente: true, quandoChegar: callback => { confirm = () => callback(apply(command)); } };
  };
  f.guarantee.faltam = 1;
  f.tick();
  f.tick();
  assert.equal(f.commands.length, 4);
  assert.equal(f.phase.atual, 78);
  assert.equal(f.game.e.herois.Sorcerer.equip[0], f.food);
  confirm();
  await Promise.resolve();
  f.tick();
  assert.equal(f.game.e.herois.Sorcerer.equip[0], f.target);
  assert.equal(f.phase.atual, 78);
  f.game.e.bags_sem_melhora = 0;
  f.guarantee.faltam = 19;
  f.tick();
  assert.equal(f.game.e.herois.Sorcerer.equip[0], f.food);
});

test('ignora cópias destravadas de mesmo nome e equipa somente os IDs travados', () => {
  const f = fixture();
  const equipped = f.game.e.herois.Sorcerer.equip;
  const unlocked = { ...f.food, id: 99, travado: false };
  f.game.e.bolsa.push(f.target);
  equipped[0] = unlocked;
  f.game.e.bolsa.push({ ...f.target, id: 100, travado: false });
  f.sync();
  f.tick();
  f.tick();
  assert.equal(equipped[0].id, f.food.id);
  f.guarantee.faltam = 1;
  f.tick();
  f.tick();
  f.tick();
  assert.equal(equipped[0].id, f.target.id);
  assert.ok(f.commands.filter(c => c.tipo === 'equipar').every(c => [f.food.id, f.target.id].includes(c.id)));
});

test('interrompe a troca se a trava for removida antes do comando', () => {
  const f = fixture();
  f.sync();
  f.tick();
  f.tick();
  f.guarantee.faltam = 1;
  f.tick();
  f.target.travado = false;
  f.tick();
  assert.equal(f.commands.some(c => c.tipo === 'equipar' && c.id === f.target.id), false);
  assert.match(f.sync().upgradeStatus, /Trave o item/);
});

test('ignora peças com tier mesmo travadas, tanto na bolsa quanto equipadas', () => {
  const f = fixture(5);
  f.game.e.bolsa.push({ ...f.target, id: 90, tier: 3 });
  f.sync();
  f.tick();
  f.tick();
  f.guarantee.faltam = 1;
  f.tick();
  f.tick();
  f.tick();
  assert.equal(f.game.e.herois.Sorcerer.equip[5].id, f.target.id);
  assert.equal(f.commands.some(c => c.tipo === 'equipar' && c.id === 90), false);
  const g = fixture(5);
  g.target.tier = 3;
  assert.match(g.sync().upgradeStatus, /Cobra Wand sem tier/);
  assert.equal(g.commands.length, 0);
});

test('cancela a troca se a peça adquirir tier durante o ciclo', () => {
  const f = fixture();
  f.sync();
  f.tick();
  f.tick();
  f.guarantee.faltam = 1;
  f.tick();
  f.target.tier = 1;
  f.tick();
  assert.equal(f.commands.some(c => c.tipo === 'equipar' && c.id === f.target.id), false);
  assert.match(f.sync().upgradeStatus, /sem tier/);
});

test('farm por gold reavalia a cada minuto e prioriza a última fase liberada na melhoria', () => {
  const f = fixture();
  let clock = 1000, best = 67;
  f.context.Date = { now: () => clock };
  f.settings.upgrade.farmPhase = 'gold';
  f.settings.upgrade.phase = 'latest';
  f.game.N.frenesi = { maximo: 100 };
  f.game.e.frenesi = 0;
  f.game.v.time = {};
  f.game.v.ritmo = { moedas: 10, bonus_de_moedas: 0.5 };
  f.context.document.querySelectorAll()[0].contentWindow.MotorRubiniIdle = {
    ritmoDaFase: (_n, _time, phase) => ({ moedas: phase === best ? 100 : 1 })
  };
  f.sync();
  f.tick();
  f.tick();
  assert.equal(f.phase.atual, 67);
  best = 71;
  clock += 59999;
  f.sync();
  assert.equal(f.phase.atual, 67);
  clock++;
  f.tick();
  assert.equal(f.phase.atual, 71);
  f.phase.maxima = 82;
  f.guarantee.faltam = 1;
  f.tick();
  f.tick();
  assert.equal(f.phase.atual, 82);
  assert.equal(f.game.e.herois.Sorcerer.equip[0], f.target);
  best = 73;
  clock += 60000;
  f.sync();
  assert.equal(f.phase.atual, 82);
  f.drop({ id: 23, fase: 82, melhora: true });
  f.guarantee.faltam = 19;
  f.tick();
  f.tick();
  assert.equal(f.phase.atual, 73);
  assert.equal(f.game.e.herois.Sorcerer.equip[0], f.food);
  const cycle = f.context.window.__rubiniUpgrade.upgradeCycle;
  // A stale return destination must not send the character back to the old gold phase.
  cycle.returning = true;
  cycle.returnPhase = 71;
  cycle.returnSince = clock - 10000;
  for (let n = 0; n < 10; n++) f.tick();
  assert.equal(f.phase.atual, 73);
  assert.equal(cycle.returnPhase, 73);
});

test('a melhoria distribui habilidades de farm, defesa e farm sem trocar a formação', async () => {
  const f = fixture();
  f.settings.upgrade.farmPhase = 'gold';
  f.settings.upgrade.phase = 'latest';
  const hero = f.game.e.herois.Sorcerer;
  const nodes = { dano: [{ nome: 'Dano' }], defesa: [{ nome: 'Defesa' }] };
  hero.nos = { dano: 0, defesa: 1 };
  f.game.v.herois.Sorcerer.pontos = 1;
  Object.assign(f.game.N, {
    arvore: { nos: { Sorcerer: nodes }, teto_de_velocidade: 7 },
    frenesi: { maximo: 100, multiplicador_cheia: 2 },
    ondas: { andar_entre_ondas_s: 1 }, heroi: { cura_fora_da_luta_por_s: 0 }
  });
  f.game.e.frenesi = 0;
  f.game.e.elenco = ['Sorcerer'];
  f.game.v.ritmo = { moedas: 1, bonus_de_moedas: 0 };
  const stats = nos => ({
    dano: 100 + nos.dano * 50, velocidade: 1, dano_com_frenesi: 0, vida: 100,
    passa: 1 - nos.defesa * 0.2, cura: 0, cura_fora: 1, andar: 1, moedas: 0
  });
  f.game.v.time = stats(hero.nos);
  f.context.document.querySelectorAll()[0].contentWindow.MotorRubiniIdle = {
    visao: (_n, _config, state) => ({ herois: { Sorcerer: { stats: stats(state.herois.Sorcerer.nos) } } }),
    timeDe: (_n, state) => stats(state.herois.Sorcerer.nos),
    juntaOTime: (_n, sheets) => sheets[0],
    ritmoDaFase: (_n, time, phase) => ({
      moedas: phase === (time.dano > 100 ? 73 : 72) ? 100 : 1,
      segundos_por_fase: 10, ondas: 2, fases: 1
    })
  };
  const command = f.game.cmd;
  f.game.cmd = function (step) {
    if (!['refazer_arvore', 'gastar_ponto'].includes(step.tipo)) return command.call(this, step);
    f.commands.push(step);
    if (step.tipo === 'refazer_arvore') hero.nos.dano = hero.nos.defesa = 0;
    else hero.nos[step.ramo]++;
    f.game.v.time = stats(hero.nos);
    return { ok: true };
  };
  const settle = async () => {
    for (let n = 0; n < 10 && f.context.window.__rubiniUpgrade.upgradeCycle.skillBusy; n++)
      await new Promise(setImmediate);
  };
  f.sync();
  f.tick();
  f.tick();
  f.tick();
  await settle();
  assert.equal(hero.nos.dano, 1);
  f.tick();
  assert.equal(f.phase.atual, 73);
  f.guarantee.faltam = 1;
  f.tick();
  f.tick();
  f.tick();
  await settle();
  assert.equal(hero.nos.defesa, 1);
  f.drop({ id: 42, fase: 78, melhora: true });
  f.guarantee.faltam = 19;
  f.tick();
  f.tick();
  f.tick();
  await settle();
  assert.equal(hero.nos.dano, 1);
  assert.equal(f.phase.atual, 78);
  f.tick();
  assert.equal(f.phase.atual, 73);
  assert.deepEqual(f.commands.filter(c => c.tipo === 'ir_para_fase').map(c => c.fase), [73, 78, 73]);
  assert.deepEqual(f.commands.filter(c => c.tipo === 'gastar_ponto').map(c => c.ramo), ['dano', 'defesa', 'dano']);
  assert.equal(f.commands.some(c => c.tipo === 'trocar_heroi'), false);
});

test('duas bags do boss consomem a melhoria no farm antes da atualização do contador', () => {
  const f = fixture();
  f.settings.upgrade.farmPhase = '8-6';
  f.phase.maxima = 131;
  f.game.N.bag = { melhora_garantida_depois_de: 18 };
  f.sync();
  f.tick();
  f.tick();
  assert.equal(f.phase.atual, 76);
  const commands = f.commands.length;
  f.boss('boss', 0);
  f.drop({ id: 41926, fase: 76, melhora: false });
  f.game.e.bags_sem_melhora = 18;
  f.tick();
  assert.equal(f.phase.atual, 76);
  f.drop({ id: 41927, fase: 76, melhora: true });
  f.tick();
  f.game.e.bags_sem_melhora = 18;
  f.tick();
  assert.match(f.sync().upgradeStatus, /Melhoria recebida no farm/);
  assert.equal(f.phase.atual, 76);
  assert.equal(f.commands.length, commands);
  assert.equal(f.game.e.herois.Sorcerer.equip[0], f.food);
  f.game.e.bags_sem_melhora = 0;
  f.tick();
  f.game.e.bags_sem_melhora = 17;
  f.tick();
  assert.equal(f.phase.atual, 76);
  f.game.e.bags_sem_melhora = 18;
  f.drop({ id: 41945, fase: 76, melhora: false });
  f.tick();
  f.tick();
  assert.equal(f.phase.atual, 131);
  f.tick();
  assert.equal(f.game.e.herois.Sorcerer.equip[0], f.target);
});

test('usa o contador interno mesmo sem indicador e ignora o valor desatualizado da bolsa', () => {
  const f = fixture();
  f.game.N.bag = { melhora_garantida_depois_de: 18 };
  f.game.e.bags_sem_melhora = 10;
  delete f.game.v.bags.melhora_garantida;
  f.sync();
  f.tick();
  f.tick();
  assert.match(f.sync().upgradeStatus, /Faltam 9 bags/);
  f.game.v.bags.melhora_garantida = { faltam: 1, vale: false };
  f.tick();
  assert.equal(f.phase.atual, 65);
  f.game.e.bags_sem_melhora = 18;
  f.game.v.bags.melhora_garantida.faltam = 9;
  f.tick();
  assert.equal(f.phase.atual, 78);
  f.tick();
  assert.equal(f.game.e.herois.Sorcerer.equip[0], f.target);
  delete f.game.v.bags.melhora_garantida;
  f.game.e.bags_sem_melhora = 0;
  f.tick();
  f.tick();
  assert.equal(f.phase.atual, 65);
  assert.match(f.sync().upgradeStatus, /Faltam 19 bags/);
});

test('o contador acompanha o limite do jogo e não conta a fila de bags abertas ou em fase fácil', () => {
  const f = fixture();
  f.game.N.bag = { melhora_garantida_depois_de: 12 };
  f.game.e.bags_sem_melhora = 7;
  f.game.v.bags.melhora_garantida = { vale: false, fase_facil: true };
  f.sync();
  f.tick();
  f.tick();
  assert.match(f.sync().upgradeStatus, /Faltam 6 bags/);
  f.game.v.bags.fila.push({ id: 7, fase: 65, fase_facil: true });
  f.drop({ id: 7, fase: 65, fase_facil: true });
  assert.match(f.sync().upgradeStatus, /Faltam 6 bags/);
  f.game.v.bags.fila.length = 0;
  assert.match(f.sync().upgradeStatus, /Faltam 6 bags/);
  f.game.e.bags_sem_melhora = 8;
  assert.match(f.sync().upgradeStatus, /Faltam 5 bags/);
});

function farmFixture(mode) {
  const f = fixture();
  f.settings.upgrade = { farmMode: mode };
  f.phase.auto = false;
  f.phase.maxima = 138;
  f.phase.atual = 77;
  const { N, e, v } = f.game;
  const branches = {
    Knight: ['muralha', 'lamina', 'furia'], Druid: ['cura', 'companheiro', 'terra'],
    Sorcerer: ['gelo', 'energia', 'fogo']
  };
  Object.assign(N, {
    bag: { melhora_garantida_depois_de: 18 }, equipamento: { espacos: [{}] },
    arvore: { nos: {}, teto_de_velocidade: 7 }, frenesi: { maximo: 100, multiplicador_cheia: 2 },
    ondas: { andar_entre_ondas_s: 1 }, heroi: { cura_fora_da_luta_por_s: 0 }
  });
  e.frenesi = 0;
  e.elenco = v.em_campo = Object.keys(branches);
  for (const [name, [a, b, c]] of Object.entries(branches)) {
    N.arvore.nos[name] = { [a]: Array(8).fill({}), [b]: Array(6).fill({}), [c]: [{}] };
    e.herois[name] ??= { equip: [] };
    e.herois[name].nos = { [a]: 7, [b]: 6, [c]: 1 };
    v.herois[name] ??= { equip: [] };
    v.herois[name].pontos = 14;
  }
  const stats = dano => ({ dano, velocidade: 1, dano_com_frenesi: 0, vida: 100,
    passa: 1, cura: 0, cura_fora: 1, andar: 1, moedas: 0 });
  v.ritmo = { bonus_de_moedas: 0 };
  v.time = stats(100);
  f.guarantee.vale = false;
  v.bags.fila.push({ id: 41, fase: 138, melhora: true });
  const frame = f.context.document.querySelectorAll()[0];
  frame.contentWindow.MotorRubiniIdle = {
    ritmoDaFase: () => ({ segundos_por_fase: 10, ondas: 2, fases: 1 }),
    timeDe: () => stats(100),
    juntaOTime: (_n, sheets) => stats(sheets.reduce((sum, sheet) => sum + sheet.dano, 0)),
    visao: (_n, _config, state) => ({ herois: Object.fromEntries(Object.entries(branches).map(([hero, names]) =>
      [hero, { stats: stats(100 + state.herois[hero].nos[names[2]]) }])) })
  };
  const command = f.game.cmd;
  f.game.cmd = function (step) {
    if (!['refazer_arvore', 'gastar_ponto'].includes(step.tipo)) return command.call(this, step);
    f.commands.push(step);
    const tree = e.herois[step.vocacao].nos;
    if (step.tipo === 'refazer_arvore') {
      for (const key of Object.keys(tree)) tree[key] = 0;
    } else tree[step.ramo]++;
    return { ok: true };
  };
  f.event = event => f.ri.ouvintesDeEvento.forEach(listener => listener(event, false, f.game));
  f.settle = async () => {
    for (let n = 0; n < 30 && f.context.window.__rubiniUpgrade.upgradeCycle.skillBusy; n++)
      await new Promise(resolve => setTimeout(resolve, 1));
    f.tick();
  };
  return f;
}

test('farm puro usa Hunt Dano, aguarda todas as bênçãos e renova quatro horas após vitória com Sustain', async () => {
  for (const mode of ['exp', 'gold']) {
    const f = farmFixture(mode);
    const { e, v } = f.game;
    const blessings = [['owl', 'xp'], ['clover', 'sorte']];
    Object.assign(f.settings.upgrade, { prepareFarm: true, renewBlessings: true, clearPhase: 'won', blessings });
    e.conta = { moedas: 1000 };
    e.bencaos = { xp: 0, sorte: 0, po: 1 };
    v.bencaos = { aberta: true, dura_s: 3600, teto_s: 14400,
      lista: ['xp', 'sorte', 'po'].map(id => ({ id, pode: true, resta_s: e.bencaos[id], preco: 100 })) };
    const montages = v.legacy.montagens;
    montages.forEach(m => { m.em_uso = m.n === 2; });
    const cmd = f.game.cmd;
    f.game.cmd = function (step) {
      if (step.tipo === 'usar_montagem') {
        montages.forEach(m => { m.em_uso = m.n === step.n; });
        return { ok: true, eventos: [{ tipo: 'montagem_em_uso', n: step.n }] };
      }
      if (step.tipo !== 'comprar_bencao') return cmd.call(this, step);
      f.commands.push(step);
      e.conta.moedas -= 100;
      v.bencaos.lista.find(item => item.id === step.id).resta_s = e.bencaos[step.id] += 3600;
      return { ok: true };
    };
    const combat = () => vm.runInNewContext(gameWatcherExpression({
        nickname: 'conta', blessings, renewBlessings: true, farmOnly: true, clearPhase: 'won'
    }), f.context);
    const advance = async () => {
      for (let n = 0; n < 20; n++) {
        f.tick();
        combat();
        await new Promise(setImmediate);
      }
    };
    f.sync();
    await advance();
    const farmMontage = mode === 'exp' ? 0 : 1;
    assert.equal(montages[farmMontage].em_uso, true);
    assert.equal(f.phase.atual, 77);
    assert.equal(e.herois.Knight.nos.furia, 1);
    e.bencaos.po = v.bencaos.lista[2].resta_s = 0;
    await advance();
    assert.equal(f.phase.atual, 137);
    assert.equal(montages[2].em_uso, true);
    assert.equal(e.herois.Knight.nos.furia, 0);
    assert.equal(e.conta.moedas, 1000);
    f.event({ tipo: 'fase_vencida', fase: 137 });
    await advance();
    assert.deepEqual(e.bencaos, { xp: 14400, sorte: 14400, po: 0 });
    assert.equal(e.conta.moedas, 200);
    assert.equal(f.phase.atual, 77);
    assert.equal(montages[farmMontage].em_uso, true);
    assert.equal(e.herois.Knight.nos.furia, 1);
  }
});

test('XP e Gold usam Sustain na fase máxima e restauram Hunt Dano antes de voltar', async () => {
  for (const mode of ['gold', 'exp']) {
    const f = farmFixture(mode);
    f.sync();
    assert.equal(f.commands.length, 0);
    f.game.e.bags_sem_melhora = 18;
    f.drop({ id: 42, fase: 77 });
    f.tick();
    assert.equal(f.phase.atual, 77);
    assert.equal(f.sync().upgradeStatus.active, true);
    await f.settle();
    assert.equal(f.phase.atual, 138);
    assert.equal(f.game.e.herois.Knight.nos.muralha, 8);
    f.tick();
    f.event({ tipo: 'fase_vencida', fase: 137 });
    f.drop({ id: 44, fase: 138, melhora: true });
    f.game.e.bags_sem_melhora = 1;
    f.tick();
    assert.equal(f.phase.atual, 138);
    f.tick();
    await f.settle();
    assert.equal(f.phase.atual, 77);
    assert.equal(f.game.e.herois.Knight.nos.furia, 1);
    assert.equal(f.sync().upgradeStatus.active, false);
    const moves = f.commands.filter(c => c.tipo === 'ir_para_fase');
    assert.deepEqual(moves.map(c => c.fase), [138, 77]);
    assert.equal(f.commands.at(-1).fase, 77);
    assert.equal(f.commands.some(c => c.tipo === 'equipar'), false);
  }
});

test('a opção de fase vencida usa a anterior à máxima, exceto quando o mapa está concluído', async () => {
  for (const completed of [false, true]) {
    const f = farmFixture('exp');
    f.settings.upgrade.clearPhase = 'won';
    f.phase.venceu_a_ultima = completed;
    f.game.e.bags_sem_melhora = 18;
    f.sync();
    await f.settle();
    assert.equal(f.phase.atual, completed ? 138 : 137);
  }
});

test('trocar a fase durante a busca mantém Sustain e muda apenas de fase', async () => {
  for (const [from, to, first, next] of [['latest', 'won', 138, 137], ['won', 'latest', 137, 138]]) {
    const f = farmFixture('exp');
    f.settings.upgrade.clearPhase = from;
    f.game.e.bags_sem_melhora = 18;
    f.sync();
    await f.settle();
    f.tick();
    assert.equal(f.phase.atual, first);
    const before = f.commands.length;
    f.settings.upgrade.clearPhase = to;
    f.sync();
    f.tick();
    await f.settle();
    assert.equal(f.phase.atual, next);
    assert.deepEqual(structuredClone(f.commands.slice(before)), [{ tipo: 'ir_para_fase', fase: next }]);
    f.drop({ id: 50, fase: next, melhora: true });
    f.game.e.bags_sem_melhora = 0;
    f.event({ tipo: 'fase_vencida', fase: next });
    f.tick();
    f.tick();
    await f.settle();
    assert.equal(f.phase.atual, 77);
  }
});

test('o farm usa o contador acima do limite e reconhece a melhoria natural após um clear', async () => {
  const f = farmFixture('gold');
  delete f.game.v.bags.melhora_garantida;
  f.game.e.bags_sem_melhora = 2369;
  f.sync();
  await f.settle();
  assert.equal(f.phase.atual, 138);
  f.tick();
  f.event({ tipo: 'fase_vencida', fase: 138 });
  f.game.e.bags_sem_melhora = 0;
  f.drop({ id: 45, fase: 138 });
  f.tick();
  f.tick();
  await f.settle();
  assert.equal(f.phase.atual, 77);
});

test('sem árvore disponível ou com fila cheia, mantém o farm sem enviar comandos', () => {
  const f = farmFixture('exp');
  f.game.e.bags_sem_melhora = 18;
  f.game.v.bags.cheia = true;
  assert.match(f.sync().upgradeStatus.status, /Fila cheia/);
  f.game.v.bags.cheia = false;
  delete f.game.N.arvore;
  const result = f.sync().upgradeStatus;
  assert.equal(result.active, false);
  assert.match(result.status, /habilidades/);
  assert.equal(f.commands.length, 0);
});

test('após a bag volta sem clear quando nenhuma bênção ou forja está disponível', async () => {
  for (const tierEnabled of [false, true]) {
    const f = farmFixture('gold');
    const { e, v } = f.game;
    e.conta = { moedas: 1000, po: 100 };
    e.bencaos = { xp: 13000 };
    v.bencaos = { aberta: true, dura_s: 3600, teto_s: 14400,
      lista: [{ id: 'xp', pode: true, resta_s: 13000, preco: 200 }] };
    if (tierEnabled) f.context.document.querySelectorAll()[0].contentWindow.MotorRubiniIdle.gastosDoTier = () => [];
    const combat = () => vm.runInNewContext(gameWatcherExpression({ nickname: 'conta',
      blessings: [['owl', 'xp']], selections: tierEnabled ? [{ hero: 'Sorcerer', slot: 0 }] : [] }), f.context);
    f.sync();
    combat();
    e.bags_sem_melhora = 18;
    f.tick();
    await f.settle();
    f.tick();
    f.drop({ id: 51, fase: 138, melhora: true });
    e.bags_sem_melhora = 0;
    f.tick();
    await f.settle();
    await f.settle();
    assert.equal(f.phase.atual, 77);
    assert.equal(e.herois.Knight.nos.furia, 1);
    assert.equal(f.commands.some(c => ['comprar_bencao', 'subir_tier'].includes(c.tipo)), false);
  }
});

test('aguarda clear quando uma bênção selecionada ainda pode ser comprada', async () => {
  const f = farmFixture('exp');
  const { e, v } = f.game;
  e.conta = { moedas: 1000 };
  e.bencaos = { xp: 0 };
  v.bencaos = { aberta: true, dura_s: 3600, teto_s: 14400,
    lista: [{ id: 'xp', pode: true, resta_s: 0, preco: 200 }] };
  f.sync();
  vm.runInNewContext(gameWatcherExpression({ nickname: 'conta', blessings: [['owl', 'xp']] }), f.context);
  e.bags_sem_melhora = 18;
  f.tick();
  await f.settle();
  f.tick();
  f.drop({ id: 52, fase: 138, melhora: true });
  e.bags_sem_melhora = 0;
  f.tick();
  assert.equal(f.phase.atual, 138);
  assert.match(f.context.window.__rubiniUpgrade.upgradeStatus, /Aguardando clear/);
});

test('reserva os gastos para o clear com Sustain e espera a forja antes de restaurar Hunt Dano', async () => {
  const f = farmFixture('gold');
  const { e, v } = f.game;
  e.conta = { moedas: 1000, po: 100 };
  e.bencaos = { xp: 10800, sorte: 10800, po: 10800 };
  v.bencaos = { aberta: true, dura_s: 3600, teto_s: 14400,
    lista: ['xp', 'sorte', 'po'].map(id => ({ id, pode: true, resta_s: 10800, preco: 200 })) };
  Object.assign(f.target, { pode_subir_tier: true, proximo_tier: { tier: 1 }, custo_do_tier: { moedas: 100, po: 5 } });
  f.context.document.querySelectorAll()[0].contentWindow.MotorRubiniIdle.gastosDoTier = () => [{ id: 13, marcado: false }];
  const combat = () => vm.runInNewContext(gameWatcherExpression({
    nickname: 'conta', blessings: [['owl', 'xp'], ['clover', 'sorte'], ['mill', 'po']],
    selections: [{ hero: 'Sorcerer', slot: 0 }]
  }), f.context);
  let finish;
  const command = f.game.cmd;
  f.game.cmd = function (step) {
    if (step.tipo === 'comprar_bencao') {
      f.commands.push(step);
      const blessing = v.bencaos.lista.find(item => item.id === step.id);
      e.conta.moedas -= blessing.preco;
      blessing.resta_s = e.bencaos[step.id] += 3600;
      return { ok: true };
    }
    if (step.tipo === 'subir_tier') {
      f.commands.push(step);
      return { pendente: true, quandoChegar: callback => { finish = callback; } };
    }
    return command.call(this, step);
  };
  f.sync();
  combat();
  assert.equal(f.commands.length, 0);
  e.bags_sem_melhora = 18;
  f.tick();
  await f.settle();
  f.tick();
  assert.equal(f.commands.at(-1).tipo, 'ir_para_fase');
  f.event({ tipo: 'fase_vencida', fase: 138 });
  const purchases = [];
  for (let n = 0; n < 12; n++) {
    f.tick();
    purchases.push(...combat().purchases);
    await new Promise(setImmediate);
  }
  assert.deepEqual(f.commands.slice(-4).map(c => c.id), ['xp', 'sorte', 'po', f.target.id]);
  assert.equal(f.commands.at(-1).tipo, 'subir_tier');
  assert.equal(f.phase.atual, 138);
  assert.equal(e.herois.Knight.nos.muralha, 8);
  assert.deepEqual(purchases.map(p => p.key), ['owl', 'clover', 'mill']);
  f.drop({ id: 47, fase: 138, melhora: true });
  e.bags_sem_melhora = 0;
  f.target.tier = 1;
  f.target.pode_subir_tier = false;
  finish({ ok: true, eventos: [{ tipo: 'tier_subiu', id: f.target.id }] });
  await new Promise(setImmediate);
  assert.equal(combat().tierResults[0].outcome, 'tier_subiu');
  f.tick();
  f.tick();
  await f.settle();
  assert.equal(f.phase.atual, 77);
  assert.equal(e.herois.Knight.nos.furia, 1);
});

test('com Hunt desligada, compra somente após clear manual na fase máxima com Sustain e sem bag', async () => {
  const f = farmFixture('gold');
  const { e, v } = f.game;
  const settings = { nickname: 'conta', blessings: [['owl', 'xp'], ['clover', 'sorte'], ['mill', 'po']] };
  const combat = () => vm.runInNewContext(gameWatcherExpression(settings), f.context);
  e.conta = { moedas: 900000 };
  e.bencaos = { xp: 10800, sorte: 10800, po: 10800 };
  v.bencaos = { aberta: true, dura_s: 3600, teto_s: 14400,
    lista: ['xp', 'sorte', 'po'].map(id => ({ id, pode: true, resta_s: 10800, preco: 200 })) };
  f.game.cmd = step => {
    f.commands.push(step);
    v.bencaos.lista.find(item => item.id === step.id).resta_s = e.bencaos[step.id] += 3600;
    return { ok: true };
  };
  combat();
  f.phase.atual = 138;
  f.event({ tipo: 'fase_vencida', fase: 138 });
  combat();
  for (const [hero, nos] of Object.entries(sustain)) e.herois[hero].nos = { ...nos };
  f.phase.atual = 137;
  f.event({ tipo: 'fase_vencida', fase: 137 });
  combat();
  f.phase.atual = 138;
  combat();
  assert.equal(f.commands.length, 0);
  f.phase.maxima = 139;
  f.event({ tipo: 'fase_vencida', fase: 138, primeira_vez: true });
  for (let n = 0; n < 8; n++) {
    combat();
    await new Promise(setImmediate);
  }
  assert.deepEqual(f.commands.map(c => c.id), ['xp', 'sorte', 'po']);
  assert.equal(f.phase.atual, 138);
  assert.equal(f.context.window.__rubiniUpgrade, undefined);
});

test('uma derrota na fase mais alta restaura Hunt Dano sem gastar', async () => {
  const f = farmFixture('exp');
  f.settings.upgrade.owlEnabled = true;
  f.game.e.bags_sem_melhora = 18;
  f.sync();
  await f.settle();
  f.tick();
  f.event({ tipo: 'caiu', fase: 138 });
  f.tick();
  f.tick();
  await f.settle();
  assert.equal(f.phase.atual, 77);
  assert.equal(f.game.e.herois.Knight.nos.furia, 1);
  assert.equal(f.commands.some(c => c.tipo === 'comprar_bencao'), false);
  assert.equal(f.sync().upgradeStatus.active, false);
});

test('farm puro não compra bênção em clear alheio à renovação', async () => {
  const f = farmFixture('exp');
  const { e, v } = f.game;
  const blessings = [['owl', 'xp']];
  e.conta = { moedas: 1000 };
  e.bencaos = { xp: 10800, sorte: 0, po: 0 };
  v.bencaos = { aberta: true, dura_s: 3600, teto_s: 14400,
    lista: ['xp', 'sorte', 'po'].map(id => ({ id, pode: true, resta_s: e.bencaos[id], preco: 100 })) };
  const combat = () => vm.runInNewContext(gameWatcherExpression({
    nickname: 'conta', blessings, farmOnly: true, renewBlessings: false, clearPhase: 'won'
  }), f.context);
  combat();
  f.phase.atual = 138;
  f.game.e.herois.Knight.nos = { muralha: 8, lamina: 6, furia: 0 };
  f.event({ tipo: 'fase_vencida', fase: 138 });
  for (let i = 0; i < 5; i++) { combat(); await new Promise(setImmediate); }
  assert.equal(f.commands.some(c => c.tipo === 'comprar_bencao'), false);
});

test('renovação aguarda os três timers e cancela a saída se um voltar a ficar ativo', async () => {
  const f = farmFixture('exp');
  const { e, v } = f.game;
  const blessings = [['owl', 'xp']];
  Object.assign(f.settings.upgrade, { prepareFarm: true, renewBlessings: true, clearPhase: 'won', blessings });
  e.conta = { moedas: 1000 };
  e.bencaos = { xp: 0, sorte: 1, po: 0 };
  v.bencaos = { aberta: true, dura_s: 3600, teto_s: 14400,
    lista: ['xp', 'sorte', 'po'].map(id => ({ id, pode: true, resta_s: e.bencaos[id], preco: 100 })) };
  f.sync();
  for (let i = 0; i < 15; i++) { f.tick(); await new Promise(setImmediate); }
  assert.equal(f.commands.some(c => c.tipo === 'ir_para_fase'), false);
  e.bencaos.sorte = v.bencaos.lista[1].resta_s = 0;
  f.tick();
  e.bencaos.po = v.bencaos.lista[2].resta_s = 10;
  for (let i = 0; i < 15; i++) { f.tick(); await new Promise(setImmediate); }
  assert.equal(f.commands.some(c => c.tipo === 'ir_para_fase' && c.fase === 137), false);
  assert.equal(f.commands.some(c => c.tipo === 'comprar_bencao'), false);
  assert.equal(f.phase.atual, 77);
});

test('bênção ativada durante o clear impede a compra e devolve ao farm', async () => {
  const f = farmFixture('gold');
  const { e, v } = f.game;
  const blessings = [['owl', 'xp']];
  Object.assign(f.settings.upgrade, { prepareFarm: true, renewBlessings: true, clearPhase: 'won', blessings });
  e.conta = { moedas: 1000 };
  e.bencaos = { xp: 0, sorte: 0, po: 0 };
  v.bencaos = { aberta: true, dura_s: 3600, teto_s: 14400,
    lista: ['xp', 'sorte', 'po'].map(id => ({ id, pode: true, resta_s: 0, preco: 100 })) };
  const combat = () => vm.runInNewContext(gameWatcherExpression({
    nickname: 'conta', blessings, renewBlessings: true, farmOnly: true, clearPhase: 'won'
  }), f.context);
  f.sync();
  for (let i = 0; i < 20; i++) { f.tick(); combat(); await new Promise(setImmediate); }
  assert.equal(f.phase.atual, 137);
  e.bencaos.sorte = v.bencaos.lista[1].resta_s = 120;
  f.event({ tipo: 'fase_vencida', fase: 137 });
  for (let i = 0; i < 20; i++) { f.tick(); combat(); await new Promise(setImmediate); }
  assert.equal(f.commands.some(c => c.tipo === 'comprar_bencao'), false);
  assert.equal(f.phase.atual, 77);
  assert.equal(e.conta.moedas, 1000);
});

test('volta ao farm após o clear mesmo sem confirmação da compra', async () => {
  for (const stalled of [false, true]) {
    const f = farmFixture('exp');
    const { e, v } = f.game;
    Object.assign(f.settings.upgrade, { prepareFarm: true, renewBlessings: true,
      clearPhase: 'won', blessings: [['owl', 'xp']] });
    e.conta = { moedas: 1000 };
    e.bencaos = { xp: 0, sorte: 0, po: 0 };
    v.bencaos = { aberta: true, dura_s: 3600, teto_s: 14400,
      lista: ['xp', 'sorte', 'po'].map(id => ({ id, pode: true, resta_s: 0, preco: 100 })) };
    f.sync();
    for (let i = 0; i < 20; i++) { f.tick(); await new Promise(setImmediate); }
    assert.equal(f.phase.atual, 137);
    f.event({ tipo: 'fase_vencida', fase: 137 });
    const cycle = f.context.window.__rubiniUpgrade.upgradeCycle;
    assert.equal(cycle.cleared, true);
    cycle.clearedAt = Date.now() - 31000;
    if (stalled) f.context.window.__rubiniGame = { confirmation: { game: f.game },
      spending: { renewal: cycle.renewal } };
    for (let i = 0; i < 20; i++) { f.tick(); await new Promise(setImmediate); }
    assert.equal(f.phase.atual, 77);
    assert.equal(f.commands.some(c => c.tipo === 'comprar_bencao'), false);
    assert.equal(cycle.renewal, null);
  }
});

test('falha no comando de retorno é recuperada sem reativar a hunt', async () => {
  const f = farmFixture('gold');
  const { e, v } = f.game;
  Object.assign(f.settings.upgrade, { prepareFarm: true, renewBlessings: true,
    clearPhase: 'won', blessings: [['owl', 'xp']] });
  e.conta = { moedas: 1000 };
  e.bencaos = { xp: 0, sorte: 0, po: 0 };
  v.bencaos = { aberta: true, dura_s: 3600, teto_s: 14400,
    lista: ['xp', 'sorte', 'po'].map(id => ({ id, pode: true, resta_s: 0, preco: 100 })) };
  f.sync();
  for (let i = 0; i < 20; i++) { f.tick(); await new Promise(setImmediate); }
  assert.equal(f.phase.atual, 137);
  f.event({ tipo: 'fase_vencida', fase: 137 });
  const cycle = f.context.window.__rubiniUpgrade.upgradeCycle;
  cycle.renewal.done = true;
  const command = f.game.cmd;
  let refused = false;
  f.game.cmd = step => {
    if (step.tipo === 'ir_para_fase' && step.fase === 77 && !refused) {
      refused = true;
      return { ok: false, motivo: 'Tente novamente' };
    }
    return command.call(f.game, step);
  };
  for (let i = 0; i < 20; i++) { f.tick(); await new Promise(setImmediate); }
  assert.equal(refused, true);
  assert.equal(cycle.error, undefined);
  cycle.returnRetryAt = 0;
  for (let i = 0; i < 20; i++) { f.tick(); await new Promise(setImmediate); }
  assert.equal(f.phase.atual, 77);
  assert.equal(e.herois.Knight.nos.furia, 1);
});

test('XP compra quatro vezes na última fase vencida e só depois retorna ao mapa original', async () => {
  const f = farmFixture('exp');
  const { e, v } = f.game;
  const blessings = [['owl', 'xp']];
  Object.assign(f.settings.upgrade, { prepareFarm: true, renewBlessings: true, clearPhase: 'won', blessings });
  e.conta = { moedas: 1000 };
  e.bencaos = { xp: 1, sorte: 0, po: 0 };
  v.bencaos = { aberta: true, dura_s: 3600, teto_s: 14400,
    lista: ['xp', 'sorte', 'po'].map(id => ({ id, pode: true, resta_s: e.bencaos[id], preco: 100 })) };
  const montages = v.legacy.montagens;
  montages.forEach(m => { m.em_uso = m.n === 0; });
  const command = f.game.cmd;
  const purchases = [];
  f.game.cmd = step => {
    if (step.tipo === 'usar_montagem') {
      montages.forEach(m => { m.em_uso = m.n === step.n; });
      return { ok: true, eventos: [{ tipo: 'montagem_em_uso', n: step.n }] };
    }
    if (step.tipo === 'comprar_bencao') {
      purchases.push({ phase: f.phase.atual, sustain: e.herois.Knight.nos.muralha === 8,
        montage: montages.find(m => m.em_uso)?.n });
      e.conta.moedas -= 100;
      v.bencaos.lista.find(item => item.id === step.id).resta_s = e.bencaos[step.id] += 3600;
      return { ok: true };
    }
    return command.call(f.game, step);
  };
  const combat = () => vm.runInNewContext(gameWatcherExpression({
    nickname: 'conta', blessings, renewBlessings: true, farmOnly: true, clearPhase: 'won'
  }), f.context);
  const advance = async () => {
    for (let i = 0; i < 25; i++) { f.tick(); combat(); await new Promise(setImmediate); }
  };
  f.sync();
  await advance();
  assert.equal(f.phase.atual, 77);
  assert.equal(purchases.length, 0);
  e.bencaos.xp = v.bencaos.lista[0].resta_s = 0;
  await advance();
  assert.equal(f.phase.atual, 137);
  assert.equal(purchases.length, 0);
  f.event({ tipo: 'fase_vencida', fase: 137, primeira_vez: false });
  await advance();
  assert.deepEqual(purchases, Array.from({ length: 4 }, () => ({ phase: 137, sustain: true, montage: 2 })));
  assert.equal(e.bencaos.xp, 14400);
  assert.equal(e.conta.moedas, 600);
  assert.equal(f.phase.atual, 77);
  assert.equal(montages[0].em_uso, true);
  assert.equal(e.herois.Knight.nos.furia, 1);
});
