import { skillHelpers } from './skills.js';
import { huntSkillKey, updateHuntSkills } from './upgrade-skills.js';
import { legacyMontageFor, switchLegacyMontage } from './legacy-montage.js';
import { clearDestination, furyFrame } from './fury-action.js';
import { bestHunts, HUNT_INTERVAL_MS, improvementCounter } from './hunt-rates.js';
import { upgradePower } from './upgrade-power.js';
import { allBlessingsExpired, canBuyBlessing, hasSustain } from './owl.js';
import { inspectTier, tierAttemptKey, tierResource } from './tier.js';
import { protectionHelpers } from './inventory-protection.js';

export function itemName(value) {
  const name = typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
  return /^lion spanhelm$/i.test(name) ? 'Lion Spangenhelm' : name;
}

export function upgradeSettings(value) {
  const food = itemName(value?.food);
  const target = itemName(value?.target);
  if (!food || !target || food.length > 120 || target.length > 120)
    throw new Error('Informe o nome dos dois itens, com até 120 caracteres cada.');
  const settings = { food, target };
  for (const key of ['farmPhase', 'phase']) {
    const phase = value[key] ?? '';
    if (phase === (key === 'farmPhase' ? 'gold' : 'latest')) {
      settings[key] = phase;
      continue;
    }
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

// A hunt only uses locked, tier-zero copies, including equipped pieces.
export function lockedItems(view) {
  const eligible = item => item?.travado === true && item.tier === 0;
  const items = Array.isArray(view?.bolsa) ? view.bolsa.filter(eligible) : [];
  if (!Array.isArray(view?.em_campo)) return items;
  for (const hero of view.em_campo) {
    for (const slot of view.herois?.[hero]?.equip || []) {
      if (eligible(slot?.item)) items.push(slot.item);
    }
  }
  return items;
}

function resolvePair(game, cycle) {
  const { e, v } = game;
  const settings = cycle.settings;
  const items = lockedItems(v);
  const find = name => items.filter(item => itemName(item.nome).toLowerCase() === itemName(name).toLowerCase());
  const foods = find(settings.food), targets = find(settings.target);
  const sameItem = itemName(settings.food).toLowerCase() === itemName(settings.target).toLowerCase();
  if (!sameItem && !foods.length && !targets.length)
    return { error: 'Trave os dois itens sem tier no jogo. ' + settings.food + ' e ' + settings.target + '.' };
  if (!foods.length || !targets.length)
    return { error: 'Trave o item ' + (!foods.length ? settings.food : settings.target) + ' sem tier na bolsa ou no personagem.' };
  if (foods.length > 1 || targets.length > 1)
    return { error: 'Há mais de um item travado com o nome ' + (foods.length > 1 ? settings.food : settings.target) +
      '. Deixe travado apenas o item sem tier que deseja usar com esse nome.' };
  const food = foods[0], target = targets[0], slot = food.espaco;
  if (cycle.pair && (food.id !== cycle.pair.foodId || target.id !== cycle.pair.targetId))
    return { error: 'Os itens travados mudaram. Confira os nomes e reative a hunt.' };
  if ((!sameItem && food.id === target.id) || !Number.isSafeInteger(slot) || slot < 0 || slot !== target.espaco)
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
  for (const item of new Set([food, target])) {
    const copies = e.bolsa.filter(copy => copy?.id === item.id);
    if (equipped?.id === item.id) copies.push(equipped);
    const raw = copies[0];
    if (item.id == null || raw?.travado !== true || raw.tier !== 0 || raw.dono !== item.dono || raw.espaco !== slot)
      return { error: 'Aguardando confirmação da trava de ' + item.nome + '.' };
    const catalog = game.config?.itens?.itens;
    const model = catalog?.find(entry => entry.id === raw.base);
    if (copies.length !== 1 || (item.base != null && raw.base !== item.base) ||
        (catalog && !model) || (model && itemName(model.nome).toLowerCase() !== itemName(item.nome).toLowerCase()) ||
        (raw.nome != null && itemName(raw.nome).toLowerCase() !== itemName(item.nome).toLowerCase()))
      return { error: 'Identificação divergente para ' + item.nome + '. Confira a peça travada no jogo.' };
  }
  cycle.pair = { foodId: food.id, targetId: target.id, hero };
  return { food, target, hero, slot, equipped: equipped?.id };
}

function stopUpgrade(watcher) {
  const cycle = watcher.upgradeCycle;
  const aux = cycle?.aux;
  if (aux && !watcher.upgradePending &&
      window.SITE?.estadoDaSessao?.()?.nick?.trim().toLowerCase() === watcher.nickname &&
      furyFrame()?.contentWindow?.RI?.jogo === cycle.game &&
      cycle.game.e.herois?.[aux.hero]?.equip?.[aux.slot]?.id === aux.id &&
      cycle.game.e.bolsa?.some(item => item.id === aux.originalId)) {
    // Best effort on deactivation. The same identity and slot checks apply.
    void upgradeCommand(watcher, cycle,
      { tipo: 'equipar', id: aux.originalId, heroi: aux.hero }, 'Restaurando ' + aux.originalName + '.', 'restore');
  }
  if (cycle?.listener) {
    const index = cycle.listeners.indexOf(cycle.listener);
    if (index >= 0) cycle.listeners.splice(index, 1);
  }
  watcher.upgradeCycle = null;
}

// The game confirms the guarantee using the complete party. Test detached
// snapshots in descending item power so the first match is the strongest.
export function upgradeAuxCandidates(game, cycle) {
  const { e, v } = game;
  const visible = new Map(v.bolsa.map(item => [item.id, item]));
  const candidates = [];
  for (const raw of e.bolsa) {
    const item = visible.get(raw.id);
    if (!item || raw.tier !== 0 || raw.unico || !Number.isFinite(raw.forca) ||
        raw.id === cycle.pair.foodId || raw.id === cycle.pair.targetId ||
        (item.travado && [cycle.settings?.food, cycle.settings?.target].some(name =>
          name && itemName(name).toLowerCase() === itemName(item.nome).toLowerCase())) ||
        !Number.isSafeInteger(raw.espaco)) continue;
    for (const hero of v.em_campo) {
      if (hero === cycle.hero && raw.espaco === cycle.slot) continue;
      if (item.dono !== hero && !item.quem_pode_usar?.includes(hero)) continue;
      const old = e.herois?.[hero]?.equip?.[raw.espaco];
      if (!old || old.unico || old.id !== v.herois?.[hero]?.equip?.[raw.espaco]?.item?.id) continue;
      candidates.push({ id: raw.id, hero, slot: raw.espaco, originalId: old.id,
        name: item.nome, originalName: v.herois[hero].equip[raw.espaco].item.nome,
        originalPower: old.forca, power: raw.forca });
    }
  }
  return candidates.sort((a, b) => b.power - a.power);
}

export function upgradeAuxFits(game, motor, candidate) {
  const snapshot = JSON.parse(JSON.stringify(game.e));
  const index = snapshot.bolsa.findIndex(item => item.id === candidate.id);
  const slots = snapshot.herois[candidate.hero]?.equip;
  if (index < 0 || slots?.[candidate.slot]?.id !== candidate.originalId) return false;
  const replacement = snapshot.bolsa[index];
  replacement.dono = candidate.hero;
  snapshot.bolsa[index] = slots[candidate.slot];
  slots[candidate.slot] = replacement;
  return motor.visao(game.N, game.config, snapshot)?.bags?.melhora_garantida?.vale === true;
}

function startUpgrade(watcher, game, ri) {
  stopUpgrade(watcher);
  const cycle = watcher.upgradeCycle = { game, settings: watcher.upgrade, listeners: ri.ouvintesDeEvento };
  if (Array.isArray(cycle.listeners)) {
    cycle.listener = (event, remote, current) => {
      if (remote || current !== game || !event) return;
      if (cycle.settings.farmMode && cycle.collecting && !cycle.returning && event.fase === cycle.phase) {
        if (event.tipo === 'fase_vencida') {
          cycle.cleared = true;
          cycle.clearedAt = Date.now();
          if (cycle.renewal && event.primeira_vez === true) {
            cycle.renewal.done = true;
            cycle.renewal.failure = 'Primeira vitória na fase · Retornando ao farm.';
          }
        }
        if (event.tipo === 'caiu') cycle.defeated = true;
      }
      if (event.tipo === 'bag_aberta' && cycle.collecting && event.bag &&
          (event.bag.fase === cycle.phase || (cycle.drop != null && event.bag.id === cycle.drop))) {
        cycle.opened = true;
      }
      if (event.tipo !== 'bag' || !event.bag) return;
      if (event.bag.fase === game.e?.fase?.atual) {
        if (event.bag.melhora === true) cycle.consumedImprovement = true;
        if (!cycle.collecting) cycle.farmDropPending = true;
      }
      if (!cycle.collecting || event.bag.fase !== cycle.phase) return;
      if (event.destino === 'vendida') cycle.sold = true;
      // A dedicated improvement trip ends on the next earned bag, even if sold.
      if (!cycle.settings.farmMode && !event.bag.comprada && !event.bag.bau_do_boss)
        cycle.drop = event.bag.id ?? true;
      if (cycle.settings.farmMode && !event.bag.fase_facil && !event.bag.comprada && !event.bag.bau_do_boss &&
          game.e.bags_sem_melhora < cycle.startCount) cycle.naturalDrop = true;
      if (event.bag.melhora === true) cycle.drop = event.bag.id ?? true;
    };
    cycle.listeners.push(cycle.listener);
  }
  return cycle;
}

async function upgradeCommand(watcher, cycle, command, status, auxAction = null) {
  const { game } = cycle;
  watcher.upgradePending = true;
  watcher.upgradeStatus = status;
  try {
    if (command.tipo === 'equipar') {
      const copies = game.e.bolsa.filter(item => item?.id === command.id);
      const aux = cycle.aux;
      const auxAllowed = aux && command.heroi === aux.hero &&
        command.id === (auxAction === 'equip' ? aux.id : auxAction === 'restore' ? aux.originalId : null) &&
        game.e.herois?.[aux.hero]?.equip?.[aux.slot]?.id === (auxAction === 'equip' ? aux.originalId : aux.id);
      const allowed = auxAction ? auxAllowed : command.id === cycle.pair?.foodId || command.id === cycle.pair?.targetId;
      const item = copies[0];
      if (!allowed || copies.length !== 1 || (auxAction
        ? item?.espaco !== aux.slot || (auxAction === 'equip' && (item.tier !== 0 || item.unico))
        : command.heroi !== cycle.pair?.hero || item?.travado !== true || item.tier !== 0 || item.espaco !== cycle.slot))
        throw new Error('A peça selecionada precisa estar travada e sem tier. Nenhuma troca foi enviada.');
    }
    let result = game.cmd(command);
    if (result?.pendente && typeof result.quandoChegar === 'function') {
      result = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Resposta incerta do jogo.')), 20000);
        result.quandoChegar(value => { clearTimeout(timer); resolve(value); });
      });
    }
    if (!result?.ok) throw new Error(result?.motivo || 'Comando recusado pelo jogo.');
    if ((command.tipo === 'equipar' && game.e.herois?.[command.heroi]?.equip?.[auxAction ? cycle.aux.slot : cycle.slot]?.id !== command.id) ||
        (command.tipo === 'ir_para_fase' && game.e.fase.atual !== command.fase) ||
        (command.tipo === 'avancar_sozinho' && game.e.fase.auto))
      throw new Error('O jogo ainda não confirmou a alteração.');
    if (command.tipo === 'ir_para_fase') {
      const history = window.__rubiniClearHistory;
      if (history?.game === game) history.recordAction?.('phase_change', 'confirmada', {
        phase: command.fase, build: cycle.skillBuild
      });
    }
  } catch (error) {
    if (cycle.settings.farmMode && command.tipo === 'ir_para_fase' && Number.isSafeInteger(cycle.origin)) {
      // A rejected or delayed phase command must not permanently strand the
      // character on the clear map. Restore the farm build and retry the return.
      cycle.failure = 'Falha ao trocar de fase · Restaurando o farm. ' + error.message;
      cycle.returning = true;
      cycle.returnRetryAt = Date.now() + 5000;
      cycle.retryAt = Date.now() + 60000;
    } else if (cycle.returning && command.tipo === 'ir_para_fase') {
      cycle.returnRetryAt = Date.now() + 5000;
      watcher.upgradeStatus = 'Falha ao voltar ao farm · Tentando novamente. ' + error.message;
    } else {
      cycle.error = error.message + ' Confira o jogo e reative a hunt.';
    }
  } finally {
    watcher.upgradePending = false;
  }
}

function receivedImprovement(cycle, bags) {
  return cycle.drop != null || bags.fila?.some(bag =>
    bag.fase === cycle.phase && bag.melhora === true && !cycle.oldBags.has(bag.id));
}

function hasAvailableClearSpending(combat, game, frame) {
  if (!combat) return false;
  if (combat.blessings?.some(([, id]) => canBuyBlessing(game, id))) return true;
  if (!combat.selections?.length) return false;
  const motor = frame.contentWindow.MotorRubiniIdle;
  if (!motor?.gastosDoTier) return true; // Wait for the game to expose forge data.
  const { candidates } = inspectTier(game, motor, combat.selections, combat);
  return candidates.some(candidate => {
    const key = tierAttemptKey(candidate);
    const wait = combat.waitingFunds?.get(key);
    return !combat.attempts?.has(key) && (!wait || game.e.conta?.[wait.resource] > wait.balance);
  });
}

function checkFarmImprovement(watcher, cycle, frame, guarantee) {
  const { game } = cycle;
  const { fase, bags_sem_melhora: count } = game.e;
  const { bags } = game.v;
  const per = game.N.fases.por_regiao;
  const label = phase => Math.ceil(phase / per) + '-' + ((phase - 1) % per + 1);
  const report = status => { watcher.upgradeStatus = status; };
  const move = (phase, status) => upgradeCommand(watcher, cycle, { tipo: 'ir_para_fase', fase: phase }, status);
  if (cycle.retarget && !cycle.returning) {
    cycle.retarget = false;
    // Keep a bag already received on the current phase and finish that cycle.
    if (!cycle.received && !cycle.naturalDrop && !(count === 0 && guarantee.faltam > 1) &&
        !receivedImprovement(cycle, bags)) {
      const destination = clearDestination(fase, cycle.settings.clearPhase);
      if (destination != null && destination !== cycle.phase) {
        cycle.phase = destination;
        cycle.collecting = cycle.cleared = cycle.defeated = cycle.sold = false;
      }
    }
  }
  if (cycle.phase == null) {
    const settling = cycle.farmDropPending;
    cycle.farmDropPending = false;
    const renewal = cycle.settings.renewBlessings;
    if (renewal) {
      const shop = game.v.bencaos;
      if (!allBlessingsExpired(game))
        return report('Aguardando o fim de todas as bênçãos.');
      const purchases = cycle.settings.blessings.map(([, id]) => shop.lista.find(item => item.id === id));
      if (shop.dura_s * 4 > shop.teto_s || !purchases.every(item => item && canBuyBlessing(game, item.id)) ||
          purchases.reduce((sum, item) => sum + 4 * item.preco, 0) > game.e.conta.moedas)
        return report('Aguardando saldo e disponibilidade para renovar as bênçãos.');
    } else {
      if (guarantee.faltam !== 1 || guarantee.consumed || settling) return report(null);
      if (bags.cheia) return report('Fila cheia. Aguardando espaço para a bag de melhoria.');
    }
    if (cycle.retryAt > Date.now()) return;
    if (fase.auto) return upgradeCommand(watcher, cycle, { tipo: 'avancar_sozinho', ligado: false },
      'Desligando avanço automático.');
    const motor = frame.contentWindow.MotorRubiniIdle;
    if (!Array.isArray(cycle.listeners) || !game.N.arvore?.nos || !motor?.timeDe || !motor?.juntaOTime || !motor?.visao)
      return report('Aguardando as habilidades e os eventos de combate do jogo.');
    if (game.v.em_campo.length !== 3 || !Object.keys(sustain).every(hero =>
      game.v.em_campo.includes(hero) && Number.isSafeInteger(game.v.herois?.[hero]?.pontos) &&
      game.v.herois[hero].pontos >= 14))
      return report('Sustain exige Knight, Druid e Sorcerer com pelo menos 14 pontos cada.');
    const destination = clearDestination(fase, cycle.settings.clearPhase);
    if (destination == null) return report('Aguardando a primeira fase vencida.');
    cycle.origin = fase.atual;
    if (renewal) {
      cycle.renewal = { counts: {}, blessings: cycle.settings.blessings, done: false };
    }
    cycle.phase = destination;
    cycle.startCount = count;
    cycle.oldBags = new Set((bags?.fila || []).map(bag => bag.id));
    cycle.failure = null;
    cycle.returnRetryAt = 0;
    cycle.cleared = cycle.defeated = cycle.received = false;
    cycle.skillError = null;
  }
  if (cycle.returning) {
    if (cycle.returnRetryAt > Date.now()) return report(cycle.failure || 'Aguardando retorno ao farm.');
    if (!updateHuntSkills(watcher, cycle, frame, 'hunt-damage'))
      return report(cycle.skillError || 'Restaurando Hunt Dano antes de voltar ao farm.');
    if (fase.atual !== cycle.origin)
      return move(cycle.origin, 'Voltando ao farm em ' + label(cycle.origin) + '.');
    const history = window.__rubiniClearHistory;
    if (history?.game === game) history.recordBalance?.('farm_return', 'Hunt Dano');
    cycle.renewal = null;
    cycle.phase = null;
    cycle.collecting = cycle.returning = cycle.naturalDrop = cycle.sold = false;
    cycle.drop = null;
    return report(cycle.failure || null);
  }
  if (!cycle.collecting) {
    // Timers can change while the skill and Legacy changes are in flight.
    if (cycle.renewal && !allBlessingsExpired(game)) {
      cycle.renewal = null;
      cycle.returning = true;
      cycle.failure = 'Renovação adiada · Ainda há bênçãos ativas.';
      return report(cycle.failure);
    }
    if (cycle.skillError && cycle.skillBuild === 'sustain') {
      cycle.failure = cycle.skillError;
      cycle.retryAt = Date.now() + 60000;
      cycle.returning = true;
      return report(cycle.failure);
    }
    if (!updateHuntSkills(watcher, cycle, frame, 'sustain') || !hasSustain(game))
      return report(cycle.skillError || 'Aplicando Sustain para a fase ' + label(cycle.phase) + '.');
    // A farm drop may have consumed the guarantee during the skill changes.
    if (!cycle.renewal && (guarantee.faltam !== 1 || guarantee.consumed)) {
      cycle.returning = true;
      return report('Melhoria recebida durante a troca de habilidades. Restaurando Hunt Dano.');
    }
    cycle.collecting = true;
    if (fase.atual !== cycle.phase)
      return move(cycle.phase, 'Indo para a fase ' + label(cycle.phase) + ' com Sustain.');
  }
  if (cycle.defeated || fase.atual !== cycle.phase || !hasSustain(game) || (!cycle.renewal && cycle.sold)) {
    cycle.failure = cycle.sold ? 'Bag vendida pelo jogo. Libere espaço na fila.'
      : 'Combate interrompido em ' + label(cycle.phase) + '. Retomando o farm.';
    cycle.retryAt = Date.now() + 60000;
    cycle.returning = true;
    return report(cycle.failure);
  }
  if (cycle.renewal) {
    if (!cycle.cleared) return report('Sustain em ' + label(cycle.phase) + ' · Aguardando vitória para renovar as bênçãos.');
    // A victory can arrive before the purchase observer is ready. Never stay
    // on the clear map indefinitely if a purchase or server confirmation stalls.
    if (!cycle.renewal.done && Date.now() - cycle.clearedAt > 30000) {
      cycle.renewal.done = true;
      cycle.renewal.failure = 'Renovação sem confirmação · Retornando ao farm.';
      cycle.retryAt = Date.now() + 60000;
      const combat = window.__rubiniGame;
      if (combat?.spending?.renewal === cycle.renewal) combat.spending = null;
    }
    if (!cycle.renewal.done) return report('Vitória confirmada · Renovando bênçãos.');
    cycle.returning = true;
    cycle.failure = cycle.renewal.failure || null;
    return report(cycle.failure || 'Bênçãos renovadas · Restaurando Hunt Dano.');
  }
  if (receivedImprovement(cycle, bags) || cycle.naturalDrop ||
      (count === 0 && guarantee.faltam > 1)) cycle.received = true;
  if (!cycle.received)
    return report('Sustain em ' + label(cycle.phase) + ' · Aguardando a bag de melhoria.');
  const combat = window.__rubiniGame;
  if (!cycle.cleared && hasAvailableClearSpending(combat, game, frame))
    return report('Bag recebida em ' + label(cycle.phase) + ' · Aguardando clear com Sustain.');
  if (combat?.spending?.game === game)
    return report('Clear confirmado · Aguardando compras e forja.');
  cycle.returning = true;
  report('Melhoria concluída · Restaurando Hunt Dano.');
}

function checkUpgrade(watcher, { game, frame, state, view }) {
  const shared = window.__rubiniGame;
  const current = watcher.upgradeCycle;
  const finishingRenewal = current?.renewal && current.cleared &&
    (current.returning || current.renewal.done || Date.now() - current.clearedAt > 30000);
  if (shared?.confirmation?.game === game && !finishingRenewal) {
    watcher.upgradeStatus = shared.tierStatus || 'Aguardando confirmação das compras no jogo.';
    return;
  }
  if (watcher.upgradePending || watcher.skillPending || shared?.inventoryBusy || shared?.tierPending ||
      shared?.purchasePending || shared?.pending) return;
  let cycle = watcher.upgradeCycle;
  if (cycle?.game !== game || cycle.settings !== watcher.upgrade)
    cycle = startUpgrade(watcher, game, frame.contentWindow.RI);
  if (cycle.revalidatePair && cycle.phase == null) {
    cycle.pair = null;
    cycle.hero = cycle.slot = null;
    cycle.revalidatePair = false;
  }
  const phase = state?.fase, per = game.N?.fases?.por_regiao;
  const guarantee = improvementCounter(game, state, view);
  const report = text => { watcher.upgradeStatus = text; };
  if (cycle.error && !cycle.collecting && !cycle.returning) return report(cycle.error);
  if (cycle.settings.prepareFarm && cycle.phase == null) {
    cycle.preparing = !updateHuntSkills(watcher, cycle, frame, 'hunt-damage');
    if (cycle.preparing) return report(cycle.skillError || 'Aplicando Hunt Dano e a montagem de farm.');
    if (!cycle.settings.improvement && !cycle.settings.renewBlessings) return report(null);
  }
  if (!phase || !Number.isSafeInteger(per) || per < 1 || !Number.isSafeInteger(phase.maxima) ||
      !Array.isArray(view?.em_campo) || !Array.isArray(view?.bolsa) || !Array.isArray(state.bolsa) ||
      (!watcher.upgrade.renewBlessings && (!guarantee || !view?.bags)) ||
      view.fase?.atual !== phase.atual)
    return report('Aguardando dados da fase, da bolsa e da garantia de melhoria.');
  if (watcher.upgrade.farmMode)
    return checkFarmImprovement(watcher, cycle, frame, guarantee);
  const goldFarm = watcher.upgrade.farmPhase === 'gold';
  const farm = goldFarm ? null : phaseNumber(watcher.upgrade.farmPhase || '7-5', per, phase.maxima);
  const destination = !watcher.upgrade.phase || watcher.upgrade.phase === 'latest'
    ? { number: phase.maxima } : phaseNumber(watcher.upgrade.phase, per, phase.maxima);
  if (farm?.error || destination.error) return report(farm?.error || destination.error);
  // Returning is independent of item resolution, inventory cleanup and skill changes.
  // A counter reset also covers missed bag events and bags opened immediately.
  if (cycle.collecting && (cycle.opened || cycle.drop != null || cycle.sold ||
      (cycle.startCount > 0 && state.bags_sem_melhora === 0 && guarantee?.faltam > 1) ||
      receivedImprovement(cycle, view.bags))) {
    cycle.collecting = false;
    cycle.returning = true;
    cycle.opened = false;
    cycle.drop = null;
    cycle.sold = false;
    cycle.phase = null;
    cycle.gold = null;
    cycle.error = null;
  }
  if (cycle.error) return report(cycle.error);
  if (cycle.returning && cycle.returnRetryAt > Date.now()) return;
  const pair = resolvePair(game, cycle);
  if (pair.error) {
    if (cycle.returning && cycle.returnPhase <= phase.maxima && phase.atual !== cycle.returnPhase)
      return upgradeCommand(watcher, cycle, { tipo: 'ir_para_fase', fase: cycle.returnPhase }, 'Voltando à fase de farm.');
    return report(pair.error);
  }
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
    const dropped = receivedImprovement(cycle, view.bags) || cycle.sold || view.bags.fila?.some(bag =>
      bag.fase === cycle.phase && !cycle.oldBags.has(bag.id) && !bag.comprada && !bag.bau_do_boss);
    if (dropped || (phase.atual === cycle.phase && guarantee.faltam > 1 && state.bags_sem_melhora === 0)) {
      cycle.collecting = false;
      cycle.returning = true;
      cycle.gold = null;
      cycle.phase = null;
      cycle.drop = null;
      cycle.sold = false;
    }
  }
  // A pending improvement takes precedence over a farm revaluation.
  // Let the next observation include any second drop from the same boss.
  const settlingDrop = cycle.farmDropPending;
  cycle.farmDropPending = false;
  const nextBag = guarantee.faltam === 1 && !guarantee.consumed && !settlingDrop;
  const resuming = phase.atual === destination.number && equipped === target.id;
  if (cycle.phase == null && !cycle.returning && nextBag &&
      (resuming || (equipped === food.id && (goldFarm || phase.atual === farm.number)))) {
    cycle.returnPhase = resuming ? (goldFarm ? cycle.gold?.phase : farm.number) : phase.atual;
    cycle.phase = destination.number;
  }
  let farmLabel;
  if (cycle.phase == null) {
    cycle.auxFailed = null;
    if (cycle.aux) {
      const aux = cycle.aux;
      const wearing = state.herois?.[aux.hero]?.equip?.[aux.slot]?.id;
      if (wearing === aux.originalId) { cycle.aux = null; cycle.auxSearch = null; }
      else if (wearing === aux.id) return upgradeCommand(watcher, cycle,
        { tipo: 'equipar', id: aux.originalId, heroi: aux.hero }, 'Restaurando ' + aux.originalName + '.', 'restore');
      else return report('Equipamento alternativo alterado manualmente. Confira o set antes de reativar.');
    }
    if (equipped !== food.id) return equip(food);
    if (!updateHuntSkills(watcher, cycle, frame, 'hunt-damage', destination.number)) return;
    const boostsChanged = cycle.gold && (cycle.gold.berserk !== view.frenesi?.multiplicador ||
      cycle.gold.duration !== view.golpe?.dura_s || cycle.gold.cycle !== view.golpe?.espera_total_s);
    if (goldFarm && (!cycle.gold || boostsChanged || cycle.gold.nextAt <= Date.now() || cycle.gold.phase > phase.maxima)) {
      if (cycle.retryGoldAt > Date.now()) return report('Aguardando dados de rendimento por gold.');
      const best = bestHunts(game, frame.contentWindow.MotorRubiniIdle, frame.contentWindow.RI)?.gold;
      if (!best?.phase) {
        cycle.retryGoldAt = Date.now() + 1000;
        return report('Aguardando dados de rendimento por gold.');
      }
      cycle.gold = { phase: best.phase, nextAt: Date.now() + HUNT_INTERVAL_MS,
        berserk: view.frenesi?.multiplicador, duration: view.golpe?.dura_s, cycle: view.golpe?.espera_total_s };
    }
    const farmNumber = goldFarm ? cycle.gold.phase : farm.number;
    // Once the gold rate is recalculated, use that same phase throughout the return.
    if (cycle.returning) cycle.returnPhase = farmNumber;
    farmLabel = Math.ceil(farmNumber / per) + '-' + ((farmNumber - 1) % per + 1);
    if (phase.atual !== farmNumber) return move(farmNumber, 'Voltando à fase ' + farmLabel + '.');
    cycle.returning = false;
    if (goldFarm) farmLabel += ' · Por Gold';
  }
  if (view.bags.cheia) return report('Fila de bags cheia. Libere espaço para receber a melhoria.');
  if (cycle.phase == null) {
    if (guarantee.consumed)
      return report(farmLabel + ' · Melhoria recebida no farm. Aguardando reinício do contador.');
    if (settlingDrop && guarantee.faltam === 1)
      return report(farmLabel + ' · Conferindo as bags recebidas antes de trocar de fase.');
    if (guarantee.vale !== true)
      return report(farmLabel + ' · ' + food.nome + ' · Faltam ' + guarantee.faltam + ' bags no contador de melhoria.');
    return report(farmLabel + ' · ' + food.nome + ' · Melhora garantida em até ' + guarantee.faltam + ' bags.');
  }
  const label = Math.ceil(cycle.phase / per) + '-' + ((cycle.phase - 1) % per + 1);
  if (!nextBag && !cycle.collecting) {
    cycle.returning = true;
    cycle.phase = null;
    return report('O contador mudou durante a troca. Retomando o farm.');
  }
  // Chega ao destino antes de equipar o alvo, para não consumir a bag no farm.
  if (phase.atual !== cycle.phase)
    return move(cycle.phase, 'Mudando para a fase ' + label + '.');
  if (!cycle.collecting) {
    cycle.oldBags = new Set((view.bags.fila || []).map(bag => bag.id));
    cycle.startCount = state.bags_sem_melhora;
    cycle.opened = false;
    cycle.collecting = true;
  }
  if (equipped !== target.id) return equip(target);
  if (cycle.aux?.restore) {
    const aux = cycle.aux;
    const wearing = state.herois?.[aux.hero]?.equip?.[aux.slot]?.id;
    if (wearing === aux.originalId) { cycle.aux = null; cycle.auxSearch = null; }
    else if (wearing === aux.id) return upgradeCommand(watcher, cycle,
      { tipo: 'equipar', id: aux.originalId, heroi: aux.hero }, 'Restaurando ' + aux.originalName + '.', 'restore');
    else return report('Equipamento alternativo alterado manualmente. Confira o set antes de reativar.');
  }
  if (!cycle.aux && !updateHuntSkills(watcher, cycle, frame, 'hunt-defense', cycle.phase)) return;
  // O indicador pode mudar após a troca de equipamento ou a atualização da visão.
  // Permanecer no destino evita consumir a próxima bag novamente no farm.
  const motor = frame.contentWindow.MotorRubiniIdle;
  let targetCanImprove = true;
  if (!cycle.aux && motor?.medidorDePower && motor?.forcaDoItem && motor?.regiaoDaFase) {
    const incomePhase = state.fase.venceu_a_ultima ? state.fase.maxima : Math.max(1, state.fase.maxima - 1);
    const effectivePhase = guarantee.fase_facil ? incomePhase : Math.min(state.fase.atual, incomePhase);
    const key = JSON.stringify([effectivePhase, hero, slot,
      view.em_campo.map(h => [h, state.herois[h].equip.map(i => i?.id), state.herois[h].nos])]);
    if (cycle.targetPowerCheck?.key !== key || cycle.targetPowerCheck.until < Date.now()) {
      const power = upgradePower(game.N, motor, effectivePhase);
      const value = !power || motor.medidorDePower(game.N, state)
        .melhora(hero, { espaco: slot, forca: power.guarantee, tier: 0, status: [] });
      cycle.targetPowerCheck = { key, value, until: Date.now() + 1000 };
    }
    targetCanImprove = cycle.targetPowerCheck.value;
  }
  if (guarantee.vale === false || (!cycle.aux && !targetCanImprove)) {
    if (cycle.aux) {
      if (Date.now() - cycle.aux.since < 2000)
        return report(label + ' · Aguardando confirmação da garantia com ' + cycle.aux.name + '.');
      const aux = cycle.aux;
      (cycle.auxFailed ||= new Set()).add(JSON.stringify([aux.id, aux.hero, aux.slot]));
      aux.restore = true;
      return report(label + ' · A garantia mudou. Restaurando a peça e testando outra opção.');
    }
    if (!motor?.visao) return report(label + ' · Garantia indisponível. Simulador de equipamento indisponível.');
    const candidates = upgradeAuxCandidates(game, cycle).filter(c =>
      (guarantee.vale !== true || c.power > c.originalPower) &&
      !cycle.auxFailed?.has(JSON.stringify([c.id, c.hero, c.slot])));
    const key = JSON.stringify([cycle.phase, cycle.hero, cycle.slot,
      view.em_campo.map(h => [h, state.herois[h].equip.map(i => i?.id), state.herois[h].nos]),
      candidates.map(c => [c.id, c.hero, c.slot, c.power])]);
    if (cycle.auxSearch?.key !== key) cycle.auxSearch = { key, index: 0 };
    const search = cycle.auxSearch;
    if (search.index < candidates.length) {
      const candidate = candidates[search.index++];
      if (upgradeAuxFits(game, motor, candidate)) {
        cycle.aux = { ...candidate, since: Date.now() };
        return upgradeCommand(watcher, cycle, { tipo: 'equipar', id: candidate.id, heroi: candidate.hero },
          'Equipando temporariamente ' + candidate.name + ' em ' + candidate.hero + '.', 'equip');
      }
      return report(label + ' · Verificando peças alternativas para a garantia.');
    }
    if (guarantee.vale !== true) return report(label + ' · Nenhuma peça da bolsa mantém a garantia nesta fase.');
  }
  if (guarantee.vale !== true) return report(label + ' · ' + target.nome + ' · Aguardando garantia no destino.');
  report(label + ' · ' + target.nome + ' · A próxima bag traz um item melhor.');
}

// A hunt can run with Fury and tier disabled. Its timer and command acknowledgements
// are independent of the combat watcher.
function watchUpgrade(upgrade, nickname) {
  let watcher = window.__rubiniUpgrade;
  if (watcher && (!upgrade || watcher.nickname !== nickname || watcher.upgrade.food !== upgrade.food ||
      watcher.upgrade.target !== upgrade.target || watcher.upgrade.phase !== upgrade.phase ||
      watcher.upgrade.farmPhase !== upgrade.farmPhase || watcher.upgrade.farmMode !== upgrade.farmMode ||
      watcher.upgrade.renewBlessings !== upgrade.renewBlessings ||
      (upgrade.farmMode && watcher.purchases))) {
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
  // Saving the same settings explicitly authorizes resolving the locked copies again.
  // Keep an in-flight collection intact until its commands have settled.
  if (!upgrade.farmMode && watcher.upgrade.saveRevision !== upgrade.saveRevision) {
    watcher.upgrade.saveRevision = upgrade.saveRevision;
    const cycle = watcher.upgradeCycle;
    if (cycle && cycle.phase == null && !watcher.upgradePending && !watcher.skillPending) {
      cycle.pair = null;
      cycle.hero = cycle.slot = null;
    } else if (cycle) cycle.revalidatePair = true;
  }
  if (upgrade.farmMode) {
    const cycle = watcher.upgradeCycle;
    if (cycle?.phase != null && watcher.upgrade.clearPhase !== upgrade.clearPhase)
      cycle.retarget = true;
    Object.assign(watcher.upgrade, upgrade);
  }
  watcher.upgrade.unlocked = upgrade.unlocked;
  watcher.expires = Date.now() + 10000;
  watcher.check();
  if (upgrade.farmMode) return { active: watcher.upgradeCycle?.phase != null || watcher.upgradeCycle?.preparing === true ||
    watcher.upgradePending === true || watcher.skillPending === true || watcher.upgradeCycle?.skillBusy === true,
    status: watcher.upgradeStatus };
  return watcher.upgradeStatus;
}

export const upgradeWatcherExpression = (upgrade, nickname) => {
  const helpers = [...protectionHelpers, legacyMontageFor, switchLegacyMontage, huntSkillKey, updateHuntSkills, improvementCounter, bestHunts, upgradePower, furyFrame, itemName, phaseNumber, lockedItems, resolvePair, stopUpgrade, startUpgrade,
    upgradeAuxCandidates, upgradeAuxFits, upgradeCommand, hasSustain, allBlessingsExpired, canBuyBlessing, inspectTier, tierAttemptKey, tierResource,
    receivedImprovement, hasAvailableClearSpending, clearDestination,
    checkFarmImprovement, checkUpgrade];
  return '(() => { ' + skillHelpers + '\nconst HUNT_INTERVAL_MS = ' + HUNT_INTERVAL_MS + '; ' + helpers.map(fn => fn.toString()).join('\n') +
    '; return (' + watchUpgrade.toString() + ')(' + JSON.stringify(upgrade) + ',' + JSON.stringify(nickname) + '); })()';
};
