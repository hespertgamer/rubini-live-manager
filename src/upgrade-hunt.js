import { furyFrame } from './fury-action.js';

export function itemName(value) {
  return typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
}

export function upgradeSettings(value) {
  const food = itemName(value?.food);
  const target = itemName(value?.target);
  if (!food || !target || food.length > 120 || target.length > 120)
    throw new Error('Informe o nome dos dois itens, com até 120 caracteres cada.');
  if (food.toLowerCase() === target.toLowerCase())
    throw new Error('Informe dois nomes diferentes de itens da mesma família.');
  const settings = { food, target };
  for (const key of ['farmPhase', 'phase']) {
    const phase = value[key] ?? '';
    if (typeof phase !== 'string' || (phase.trim() && !/^[1-9]\d{0,5}-[1-9]\d{0,5}$/.test(phase.trim())))
      throw new Error('Informe a fase no formato episódio-fase, como 8-3, ou deixe o campo vazio.');
    if (phase.trim()) settings[key] = phase.trim();
  }
  return settings;
}

function phaseNumber(label, per, maximum) {
  const [episode, stage] = label.split('-').map(Number);
  const number = (episode - 1) * per + stage;
  if (stage > per) return { error: 'Fase ' + label + ' inválida. Cada episódio tem ' + per + ' fases.' };
  if (number > maximum) return { error: 'A fase ' + label + ' ainda está bloqueada. Escolha uma fase liberada.' };
  return { number };
}

// The game keeps the copy ID when an item moves between the bag and equipment.
export function lockedItems(view) {
  const items = Array.isArray(view?.bolsa) ? view.bolsa.filter(item => item?.travado === true) : [];
  if (!Array.isArray(view?.em_campo)) return items;
  for (const hero of view.em_campo) {
    for (const slot of view.herois?.[hero]?.equip || []) {
      if (slot?.item?.travado === true) items.push(slot.item);
    }
  }
  return items;
}

function resolvePair(game, cycle) {
  const { e, v } = game;
  const settings = cycle.settings;
  if (settings.food.toLowerCase() === settings.target.toLowerCase())
    return { error: 'Informe dois nomes diferentes de itens da mesma família.' };
  const items = lockedItems(v);
  const find = name => items.filter(item => itemName(item.nome).toLowerCase() === name.toLowerCase());
  const foods = find(settings.food), targets = find(settings.target);
  if (!foods.length && !targets.length)
    return { error: 'Trave os dois itens no jogo. ' + settings.food + ' e ' + settings.target + '.' };
  if (!foods.length || !targets.length)
    return { error: 'Trave o item ' + (!foods.length ? settings.food : settings.target) + ' na bolsa ou no personagem.' };
  if (foods.length > 1 || targets.length > 1)
    return { error: 'Há mais de um item travado com o nome ' + (foods.length > 1 ? settings.food : settings.target) +
      '. Deixe travado apenas o item que deseja usar com esse nome.' };
  const food = foods[0], target = targets[0], slot = food.espaco;
  if (cycle.pair && (food.id !== cycle.pair.foodId || target.id !== cycle.pair.targetId))
    return { error: 'Os itens travados mudaram. Confira os nomes e reative a hunt.' };
  if (food.id === target.id || !Number.isSafeInteger(slot) || slot < 0 || slot !== target.espaco)
    return { error: 'Os itens devem ser da mesma família. Escolha duas armas, dois elmos ou duas peças do mesmo espaço.' };
  const heroes = v.em_campo.filter(hero => [food, target].every(item =>
    item.dono === hero || item.quem_pode_usar?.includes(hero)));
  const wearing = heroes.find(hero => {
    const id = v.herois?.[hero]?.equip?.[slot]?.item?.id;
    return id === food.id || id === target.id;
  });
  const hero = cycle.pair?.hero || wearing || heroes.find(h => h === target.dono) || heroes.find(h => h === food.dono);
  if (!heroes.includes(hero))
    return { error: 'Os dois itens precisam ser compatíveis com o mesmo personagem em campo.' };
  const equipped = e.herois?.[hero]?.equip?.[slot];
  if (equipped?.id !== v.herois?.[hero]?.equip?.[slot]?.item?.id)
    return { error: 'Aguardando atualização do equipamento.' };
  for (const item of [food, target]) {
    const raw = equipped?.id === item.id ? equipped : e.bolsa.find(copy => copy?.id === item.id);
    if (item.id == null || raw?.travado !== true || raw.dono !== item.dono || raw.espaco !== slot)
      return { error: 'Aguardando confirmação da trava de ' + item.nome + '.' };
  }
  cycle.pair = { foodId: food.id, targetId: target.id, hero };
  return { food, target, hero, slot, equipped: equipped?.id };
}

function strongestItem(game, pair) {
  const { hero, slot, target } = pair;
  const equipment = game.e.herois[hero].equip;
  const current = game.v.herois[hero].equip[slot]?.item;
  let best = current?.id === target.id ? null : current;
  for (const item of game.v.bolsa) {
    if (!item || item.id === target.id || item.espaco !== slot ||
        (item.dono !== hero && !item.quem_pode_usar?.includes(hero))) continue;
    // Equipping a unique item can displace another unique in a different slot.
    if (item.unico && equipment.some((other, index) => index !== slot && other?.unico)) continue;
    if (!best || item.forca > best.forca) best = item;
  }
  if (best?.id === pair.equipped) return best;
  const raw = game.e.bolsa.find(item => item?.id === best?.id);
  if (raw && raw.espaco === slot && raw.dono === best.dono) return best;
  return null;
}

function finishingBoss(fight, phase) {
  const wave = fight?.onda;
  if (fight?.fase !== 'lutando' || (wave?.tipo !== 'campeao' && wave?.tipo !== 'boss') ||
      (wave.fase != null && wave.fase !== phase) || !Array.isArray(wave.monstros)) return false;
  const living = wave.monstros.filter(monster => monster?.tipo === wave.tipo && monster.vida > 0);
  return living.length > 0 && living.every(monster => Number.isFinite(monster.vida_max) &&
    monster.vida_max > 0 && monster.vida <= monster.vida_max * 0.05);
}

function stopUpgrade(watcher) {
  const cycle = watcher.upgradeCycle;
  if (cycle?.listener) {
    const index = cycle.listeners.indexOf(cycle.listener);
    if (index >= 0) cycle.listeners.splice(index, 1);
  }
  watcher.upgradeCycle = null;
}

function startUpgrade(watcher, game, ri) {
  stopUpgrade(watcher);
  const cycle = watcher.upgradeCycle = { game, settings: watcher.upgrade, listeners: ri.ouvintesDeEvento };
  if (Array.isArray(cycle.listeners)) {
    cycle.listener = (event, remote, current) => {
      if (remote || current !== game || event?.tipo !== 'bag' || !cycle.collecting ||
          event.bag?.fase !== cycle.phase) return;
      if (event.destino === 'vendida') cycle.sold = true;
      if (event.bag.melhora === true) cycle.drop = event.bag.id;
    };
    cycle.listeners.push(cycle.listener);
  }
  return cycle;
}

async function upgradeCommand(watcher, cycle, command, status) {
  const { game } = cycle;
  watcher.upgradePending = true;
  watcher.upgradeStatus = status;
  try {
    let result = game.cmd(command);
    if (result?.pendente && typeof result.quandoChegar === 'function') {
      result = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Resposta incerta do jogo.')), 20000);
        result.quandoChegar(value => { clearTimeout(timer); resolve(value); });
      });
    }
    if (!result?.ok) throw new Error(result?.motivo || 'Comando recusado pelo jogo.');
    if ((command.tipo === 'equipar' && game.e.herois?.[command.heroi]?.equip?.[cycle.slot]?.id !== command.id) ||
        (command.tipo === 'ir_para_fase' && game.e.fase.atual !== command.fase) ||
        (command.tipo === 'avancar_sozinho' && game.e.fase.auto))
      throw new Error('O jogo ainda não confirmou a alteração.');
  } catch (error) {
    cycle.error = error.message + ' Confira o jogo e reative a hunt.';
  } finally {
    watcher.upgradePending = false;
  }
}

function checkUpgrade(watcher, { game, frame, state, view }) {
  const shared = window.__rubiniGame;
  if (watcher.upgradePending || shared?.inventoryBusy || shared?.tierPending || shared?.pending) return;
  let cycle = watcher.upgradeCycle;
  if (cycle?.game !== game || cycle.settings !== watcher.upgrade)
    cycle = startUpgrade(watcher, game, frame.contentWindow.RI);
  const phase = state?.fase, per = game.N?.fases?.por_regiao;
  const guarantee = view?.bags?.melhora_garantida;
  const report = text => { watcher.upgradeStatus = text; };
  if (cycle.error) return report(cycle.error);
  if (!phase || !Number.isSafeInteger(per) || per < 1 || !Number.isSafeInteger(phase.maxima) ||
      !Array.isArray(view?.em_campo) || !Array.isArray(view?.bolsa) || !Array.isArray(state.bolsa) ||
      !Number.isSafeInteger(guarantee?.faltam) || guarantee.faltam < 1 || typeof guarantee.vale !== 'boolean' ||
      view.fase?.atual !== phase.atual)
    return report('Aguardando dados da fase, da bolsa e da garantia de melhoria.');
  const farmLabel = watcher.upgrade.farmPhase || '7-5';
  const farm = phaseNumber(farmLabel, per, phase.maxima);
  const destination = watcher.upgrade.phase ? phaseNumber(watcher.upgrade.phase, per, phase.maxima)
    : { number: phase.maxima };
  if (farm.error || destination.error) return report(farm.error || destination.error);
  const pair = resolvePair(game, cycle);
  if (pair.error) return report(pair.error);
  const { food, target, hero, slot, equipped } = pair;
  cycle.hero = hero;
  cycle.slot = slot;
  if (phase.auto) return upgradeCommand(watcher, cycle, { tipo: 'avancar_sozinho', ligado: false },
    'Desligando avanço automático.');
  const equip = item => upgradeCommand(watcher, cycle, { tipo: 'equipar', id: item.id, heroi: hero },
    'Equipando ' + item.nome + '.');
  const move = (fase, status) => upgradeCommand(watcher, cycle, { tipo: 'ir_para_fase', fase }, status);
  if (cycle.collecting) {
    // A natural upgrade resets the counter too, even without a guaranteed-drop badge.
    const dropped = cycle.drop != null || view.bags.fila?.some(bag =>
      bag.fase === cycle.phase && bag.melhora === true && !cycle.oldBags.has(bag.id));
    if (cycle.sold) return report('Bag vendida pelo jogo. Libere espaço na fila e reative a hunt.');
    if (dropped || (phase.atual === cycle.phase && guarantee.faltam > 1 && state.bags_sem_melhora === 0)) {
      cycle.collecting = false;
      cycle.returning = true;
      cycle.phase = null;
      cycle.drop = null;
    }
  }
  const atFarm = phase.atual === farm.number && equipped === food.id;
  if (atFarm) cycle.returning = false;
  const resuming = !cycle.returning && phase.atual === destination.number && equipped !== food.id;
  // The combat gear can temporarily hide the green notice. Keep the destination
  // until the drop even while the stronger item is equipped.
  const nextBag = guarantee.faltam === 1 && guarantee.vale === true;
  if (cycle.phase == null && ((atFarm && nextBag) || (resuming && guarantee.faltam === 1)))
    cycle.phase = destination.number;
  if (cycle.phase == null && !atFarm) {
    if (equipped !== food.id) return equip(food);
    return move(farm.number, 'Voltando à fase ' + farmLabel + '.');
  }
  if (view.bags.cheia) return report('Fila de bags cheia. Libere espaço para receber a melhoria.');
  if (cycle.phase == null) {
    if (!guarantee.vale) return report(farmLabel + ' · A garantia de melhoria está indisponível com ' + food.nome + '.');
    return report(farmLabel + ' · ' + food.nome + ' · Melhora garantida em até ' + guarantee.faltam + ' bags.');
  }
  const label = Math.ceil(cycle.phase / per) + '-' + ((cycle.phase - 1) % per + 1);
  if (guarantee.faltam !== 1 && !cycle.collecting) {
    cycle.returning = true;
    cycle.phase = null;
    return report('O contador mudou durante a troca. Retomando o farm.');
  }
  const finishing = phase.atual === cycle.phase && finishingBoss(state.luta, cycle.phase);
  const desired = finishing ? target : strongestItem(game, pair);
  if (!desired) return report('Aguardando confirmação do equipamento de combate.');
  if (equipped !== desired.id) return equip(desired);
  if (phase.atual !== cycle.phase)
    return move(cycle.phase, 'Mudando para a fase ' + label + '.');
  if (!cycle.collecting) {
    cycle.oldBags = new Set((view.bags.fila || []).map(bag => bag.id));
    cycle.collecting = true;
  }
  if (!finishing) return report(label + ' · ' + desired.nome + ' · Aguardando o boss chegar a 5% de vida.');
  if (!guarantee.vale) {
    cycle.error = label + ' · Garantia indisponível com ' + target.nome + '. Confira os itens e reative a hunt.';
    return equip(food);
  }
  report(label + ' · ' + target.nome + ' · A próxima bag traz um item melhor.');
}

// A hunt can run with Fury and tier disabled. Its timer and command acknowledgements
// are independent of the combat watcher.
function watchUpgrade(upgrade, nickname) {
  let watcher = window.__rubiniUpgrade;
  if (watcher && (!upgrade || watcher.nickname !== nickname || watcher.upgrade.food !== upgrade.food ||
      watcher.upgrade.target !== upgrade.target || watcher.upgrade.phase !== upgrade.phase ||
      watcher.upgrade.farmPhase !== upgrade.farmPhase)) {
    clearInterval(watcher.timer);
    stopUpgrade(watcher);
    delete window.__rubiniUpgrade;
    watcher = null;
  }
  if (!upgrade || !nickname) return null;
  if (!watcher) {
    watcher = window.__rubiniUpgrade = { upgrade, nickname };
    watcher.check = () => {
      if (Date.now() >= watcher.expires) {
        clearInterval(watcher.timer);
        stopUpgrade(watcher);
        delete window.__rubiniUpgrade;
        return;
      }
      try {
        const session = window.SITE?.estadoDaSessao?.();
        const frame = furyFrame();
        const game = frame?.contentWindow?.RI?.jogo;
        if (!session?.logado || session.nick?.trim().toLowerCase() !== nickname ||
            !game || game.parado || typeof game.cmd !== 'function') {
          watcher.upgradeStatus = 'Aguardando a sessão do jogo.';
          return;
        }
        checkUpgrade(watcher, { game, frame, state: game.e, view: game.v });
      } catch (error) {
        watcher.upgradeStatus = 'Melhoria · ' + error.message;
      }
    };
    watcher.timer = setInterval(watcher.check, 50);
  }
  watcher.expires = Date.now() + 10000;
  watcher.check();
  return watcher.upgradeStatus;
}

export const upgradeWatcherExpression = (upgrade, nickname) => {
  const helpers = [furyFrame, itemName, phaseNumber, lockedItems, resolvePair, strongestItem, finishingBoss, stopUpgrade, startUpgrade,
    upgradeCommand, checkUpgrade];
  return '(() => { ' + helpers.map(fn => fn.toString()).join('\n') +
    '; return (' + watchUpgrade.toString() + ')(' + JSON.stringify(upgrade) + ',' + JSON.stringify(nickname) + '); })()';
};
