import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { upgradeWatcherExpression } from '../src/upgrade-hunt.js';
import { gameWatcherExpression } from '../src/fury-action.js';

function fixture(slot = 0) {
  const item = (id, nome) => ({ id, nome, forca: 1500, travado: true, dono: 'Sorcerer', espaco: slot });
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
  assert.equal(f.commands.length, 3);
  assert.equal(f.phase.atual, 65);
  f.guarantee.vale = true;
  f.tick();
  assert.equal(f.game.e.herois.Sorcerer.equip[0], f.target);
  assert.equal(f.phase.atual, 65);
  f.tick();
  assert.match(f.sync().upgradeStatus, /8-8.*Cobra Wand.*próxima bag/);
  assert.equal(f.game.e.herois.Sorcerer.equip[0], f.target);
  f.phase.maxima = 79;
  f.drop({ id: 7, fase: 78 });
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

test('exige nomes diferentes e alterna dois anéis travados pelo nome informado', () => {
  const f = fixture(2);
  f.food.nome = f.target.nome = 'Crystal Ring';
  f.settings.upgrade = { food: 'crystal ring', target: 'Crystal Ring' };
  assert.match(f.sync().upgradeStatus, /dois nomes diferentes/);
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

test('restaura o food e interrompe as trocas quando o alvo retira a garantia', () => {
  const f = fixture();
  f.sync();
  f.tick();
  f.tick();
  f.guarantee.faltam = 1;
  f.tick();
  f.tick();
  f.boss('boss', 50);
  f.tick();
  f.guarantee.vale = false;
  f.tick();
  f.guarantee.vale = true;
  assert.match(f.sync().upgradeStatus, /Garantia indisponível com Cobra Wand/);
  assert.equal(f.game.e.herois.Sorcerer.equip[0], f.food);
  assert.equal(f.commands.length, 6);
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
  assert.equal(f.commands.length, 3);
  assert.equal(f.phase.atual, 65);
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
