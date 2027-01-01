import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { browserIds, profileKey } from './chrome.js';
import { DEFAULT_BAG_THRESHOLD, DEFAULT_BAG_FILL_PERCENT, validBagThreshold, validBagFillPercent, validInventoryRules } from './bags.js';
import { validTierSelections } from './tier.js';
import { addEventCredit } from './events.js';
import { offlineBoard, validPriorities, legacyLayout } from './legacy.js';
import { legacyPreset } from './legacy-presets.js';
import { upgradeSettings } from './upgrade-hunt.js';

export function inventoryMode(account) {
  return account.inventoryMode ?? (account.bagsEnabled ? 'dismantle' : 'off');
}

export function huntMode(account) {
  return account.huntMode ?? (account.bestiaryEnabled ? 'bestiary' : 'off');
}

export function farmImprovementEnabled(account) {
  return account.farmImprovement === true && ['gold', 'exp'].includes(huntMode(account));
}

// Runtime status and saved preferences must have distinct names in the UI.
export function accountView(account, state = {}) {
  const { bridgeToken, bestiaryProgress, bestiaryHistory, tierAttempts, tierLegacyRechecked, ...preferences } = account;
  const { farmImprovement: farmImprovementRuntime, ...runtime } = state;
  return { ...runtime, ...preferences, waitingChestEnabled: account.waitingChestEnabled !== false, huntMode: huntMode(account),
    huntKeepBuild: account.huntKeepBuild === true,
    clearPhase: account.clearPhase ?? 'latest', farmImprovement: account.farmImprovement === true,
    farmImprovementRuntime };
}

export class AccountStore {
  constructor(directory) {
    this.directory = directory;
    this.file = path.join(directory, 'accounts.json');
    this.accounts = [];
    this.ignored = [];
    this.ignoredFile = path.join(directory, 'ignored-sessions.json');
    this.writes = Promise.resolve();
  }

  async load() {
    await mkdir(this.directory, { recursive: true });
    try {
      this.accounts = JSON.parse(await readFile(this.file, 'utf8'));
      if (!Array.isArray(this.accounts)) throw new Error('Cadastro de contas inválido.');
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    try { this.ignored = JSON.parse(await readFile(this.ignoredFile, 'utf8')); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    let migrated = false;
    for (const account of this.accounts) {
      delete account.bestiarySamples;
      if (account.browser && !browserIds.includes(account.browser)) {
        // Preserve the old profile on disk and open a Chrome profile for this account.
        account.browser = 'chrome';
        delete account.browserProfile;
        if (account.source === 'discovered') account.source = 'managed';
        migrated = true;
      }
    }
    if (migrated) await this.save();
    return this;
  }

  profile(account, browser = account.browser || 'chrome') {
    return account.browserProfile || path.join(this.directory, 'profiles-' + browser, account.id);
  }

  matchesSession(account, profile, nickname) {
    return profileKey(this.profile(account)) === profileKey(profile) &&
      (!account.gameNickname || account.gameNickname.toLowerCase() === nickname.toLowerCase());
  }

  async importSession(profile, nickname, browser = 'chrome') {
    if (typeof nickname !== 'string' || !nickname.trim() || nickname.length > 80) return null;
    nickname = nickname.trim();
    if (this.accounts.some(account => !account.browserProfile && (account.browser || 'chrome') !== browser &&
      profileKey(this.profile(account, browser)) === profileKey(profile))) return null;
    const existing = this.accounts.find(account => this.matchesSession(account, profile, nickname));
    if (existing) {
      if (!existing.gameNickname) { existing.gameNickname = nickname; await this.save(); }
      return existing;
    }
    if (this.ignored.some(item => item.profile === profileKey(profile) &&
      (!item.nickname || item.nickname.toLowerCase() === nickname.toLowerCase()))) return null;
    const account = { id: randomUUID(), displayName: nickname, gameNickname: nickname,
      browser, browserProfile: path.resolve(profile), source: 'discovered', furyEnabled: true, createdAt: new Date().toISOString() };
    this.accounts.push(account);
    await this.save();
    return account;
  }

  save() {
    const snapshot = JSON.stringify(this.accounts, null, 2);
    const write = this.writes.catch(() => {}).then(async () => {
      const temporary = `${this.file}.tmp`;
      await writeFile(temporary, snapshot, 'utf8');
      await rename(temporary, this.file);
    });
    this.writes = write;
    return write;
  }

  get(id) {
    const account = this.accounts.find((item) => item.id === id);
    if (!account) throw new Error('Conta não encontrada.');
    return account;
  }

  async create(name) {
    const displayName = String(name ?? '').trim();
    if (!displayName || displayName.length > 80) throw new Error('Informe um nome de até 80 caracteres.');
    const account = { id: randomUUID(), displayName, furyEnabled: true, bagThreshold: DEFAULT_BAG_THRESHOLD,
      bagFillPercent: DEFAULT_BAG_FILL_PERCENT, createdAt: new Date().toISOString() };
    this.accounts.push(account);
    await this.save();
    return account;
  }

  async update(id, changes) {
    const account = this.get(id);
    if ('browser' in changes && (!browserIds.includes(changes.browser) || account.browserProfile))
      throw new Error('Navegador inválido para esta conta.');
    if ('furyMode' in changes && !['all', 'boss_raid'].includes(changes.furyMode))
      throw new Error('Modo Fury inválido.');
    if ('tierSelections' in changes && !validTierSelections(changes.tierSelections))
      throw new Error('Seleção de espaços inválida.');
    if ('huntMode' in changes && !['off', 'exp', 'gold', 'bag', 'bestiary', 'upgrade', 'chests'].includes(changes.huntMode))
      throw new Error('Modo de hunt inválido.');
    const previousUpgrade = account.upgrade, previousHunt = account.huntMode;
    const previousUpgradeRevision = account.upgradeRevision;
    const previousFarmImprovement = account.farmImprovement;
    const previousHuntKeepBuild = account.huntKeepBuild;
    const previousClearPhase = account.clearPhase;
    if ('clearPhase' in changes && !['latest', 'won'].includes(changes.clearPhase))
      throw new Error('Escolha a fase mais alta liberada ou a mais alta vencida.');
    if ('farmImprovement' in changes && typeof changes.farmImprovement !== 'boolean')
      throw new Error('Selecione se deseja buscar a bag de melhoria durante o farm.');
    if ('huntKeepBuild' in changes && typeof changes.huntKeepBuild !== 'boolean')
      throw new Error('Selecione se deseja manter a build durante a Hunt.');
    if ('cloverEnabled' in changes && typeof changes.cloverEnabled !== 'boolean')
      throw new Error('Selecione se deseja comprar a Bênção do Trevo automaticamente.');
    if ('millEnabled' in changes && typeof changes.millEnabled !== 'boolean')
      throw new Error('Selecione se deseja comprar a Bênção do Moinho automaticamente.');
    const upgrade = 'upgrade' in changes || changes.huntMode === 'upgrade'
      ? upgradeSettings('upgrade' in changes ? changes.upgrade : previousUpgrade) : previousUpgrade;
    if ('inventoryMode' in changes && !['off', 'sell', 'dismantle'].includes(changes.inventoryMode))
      throw new Error('Modo de inventário inválido.');
    if ('inventoryRules' in changes && !validInventoryRules(changes.inventoryRules))
      throw new Error('Listas de inventário inválidas. Cada item só pode aparecer uma vez por ação.');
    if ('bagThreshold' in changes && !validBagThreshold(changes.bagThreshold))
      throw new Error('Informe um número inteiro entre 1 e 9999 para as bags.');
    if ('bagFillPercent' in changes && !validBagFillPercent(changes.bagFillPercent))
      throw new Error('Informe um percentual inteiro entre 1 e 100.');
    if ('bagPowerLimit' in changes && changes.bagPowerLimit !== null &&
        (!Number.isSafeInteger(changes.bagPowerLimit) || changes.bagPowerLimit < 0))
      throw new Error('Informe um poder inteiro a partir de zero ou deixe o campo vazio.');
    if ('bagThreshold' in changes) account.bagThreshold = changes.bagThreshold;
    if ('bagFillPercent' in changes) account.bagFillPercent = changes.bagFillPercent;
    if ('displayName' in changes) {
      const name = String(changes.displayName ?? '').trim();
      if (!name || name.length > 80) throw new Error('Informe um nome de até 80 caracteres.');
      account.displayName = name;
    }
    if (typeof changes.furyEnabled === 'boolean') account.furyEnabled = changes.furyEnabled;
    if (typeof changes.owlEnabled === 'boolean') account.owlEnabled = changes.owlEnabled;
    if (typeof changes.cloverEnabled === 'boolean') account.cloverEnabled = changes.cloverEnabled;
    if (typeof changes.millEnabled === 'boolean') account.millEnabled = changes.millEnabled;
    if (typeof changes.raidEnabled === 'boolean') account.raidEnabled = changes.raidEnabled;
    if ('browser' in changes) account.browser = changes.browser;
    if ('furyMode' in changes) account.furyMode = changes.furyMode;
    if (typeof changes.bagsEnabled === 'boolean') {
      account.bagsEnabled = changes.bagsEnabled;
      account.inventoryMode = changes.bagsEnabled ? 'dismantle' : 'off';
    }
    if ('inventoryMode' in changes) {
      account.inventoryMode = changes.inventoryMode;
      account.bagsEnabled = changes.inventoryMode !== 'off';
    }
    if (typeof changes.recoveryEnabled === 'boolean') account.recoveryEnabled = changes.recoveryEnabled;
    if ('huntMode' in changes || typeof changes.bestiaryEnabled === 'boolean') {
      account.huntMode = changes.huntMode ?? (changes.bestiaryEnabled ? 'bestiary' : 'off');
      delete account.bestiaryEnabled;
    }
    if ('upgrade' in changes) {
      account.upgrade = upgrade;
      account.upgradeRevision = randomUUID();
    }
    if ('farmImprovement' in changes) account.farmImprovement = changes.farmImprovement;
    if ('huntKeepBuild' in changes) account.huntKeepBuild = changes.huntKeepBuild;
    if ('clearPhase' in changes) account.clearPhase = changes.clearPhase;
    if (typeof changes.eventsEnabled === 'boolean') account.eventsEnabled = changes.eventsEnabled;
    if (typeof changes.streamChestEnabled === 'boolean') account.streamChestEnabled = changes.streamChestEnabled;
    if (typeof changes.waitingChestEnabled === 'boolean') account.waitingChestEnabled = changes.waitingChestEnabled;
    if (typeof changes.liveWordEnabled === 'boolean') account.liveWordEnabled = changes.liveWordEnabled;
    if (typeof changes.tierEnabled === 'boolean') account.tierEnabled = changes.tierEnabled;
    if ('tierSelections' in changes) account.tierSelections = changes.tierSelections;
    const previousRules = account.inventoryRules;
    const previousPowerLimit = account.bagPowerLimit;
    if ('bagPowerLimit' in changes) account.bagPowerLimit = changes.bagPowerLimit;
    if ('inventoryRules' in changes) account.inventoryRules = changes.inventoryRules;
    if (changes.resetTierAttempts === true) { account.tierAttempts = []; account.tierLegacyRechecked = []; }
    try {
      await this.save();
    } catch (error) {
      if ('huntKeepBuild' in changes && account.huntKeepBuild === changes.huntKeepBuild)
        account.huntKeepBuild = previousHuntKeepBuild;
      if ('farmImprovement' in changes && account.farmImprovement === changes.farmImprovement)
        account.farmImprovement = previousFarmImprovement;
      if ('clearPhase' in changes && account.clearPhase === changes.clearPhase)
        account.clearPhase = previousClearPhase;
      if ('upgrade' in changes && account.upgrade === upgrade) {
        account.upgrade = previousUpgrade;
        account.upgradeRevision = previousUpgradeRevision;
        account.huntMode = previousHunt;
      }
      if ('inventoryRules' in changes && account.inventoryRules === changes.inventoryRules)
        account.inventoryRules = previousRules;
      if ('bagPowerLimit' in changes && account.bagPowerLimit === changes.bagPowerLimit)
        account.bagPowerLimit = previousPowerLimit;
      throw error;
    }
    return account;
  }

  async saveLegacyPriorities(id, priorities, board = offlineBoard) {
    const account = this.get(id);
    if (!validPriorities(priorities, board, true) || priorities.length !== 4)
      throw new Error('Escolha cada status do Legacy Board em uma única prioridade.');
    if (JSON.stringify(account.legacyPriorities) === JSON.stringify(priorities)) return;
    const previous = account.legacyPriorities;
    account.legacyPriorities = structuredClone(priorities);
    try {
      await this.save();
    } catch (error) {
      account.legacyPriorities = previous;
      throw error;
    }
  }

  async saveLegacyPreset(id, preset, groups, board) {
    const defaults = legacyPreset(preset);
    if (groups !== null && (!validPriorities(groups, board, true) || groups.length !== defaults.length))
      throw new Error('Distribuição inválida.');
    const account = this.get(id);
    const previous = account.legacyPresets;
    const previousLayouts = account.legacyLayouts;
    account.legacyLayouts = { ...previousLayouts };
    delete account.legacyLayouts[preset];
    account.legacyPresets = { ...previous };
    if (groups === null) delete account.legacyPresets[preset];
    else account.legacyPresets[preset] = structuredClone(groups);
    try { await this.save(); }
    catch (error) { account.legacyPresets = previous; account.legacyLayouts = previousLayouts; throw error; }
    return account.legacyPresets;
  }

  async saveLegacyLayout(id, preset, ids, board) {
    legacyPreset(preset);
    if (ids !== null) legacyLayout(board, ids);
    if (ids && preset === 'boss' && board.tiles.some(tile => ids.includes(tile.id) && tile.effects.moedas))
      throw new Error('Boss e Sustain exige zero moedas.');
    const account = this.get(id);
    const previous = account.legacyLayouts;
    account.legacyLayouts = { ...previous };
    if (ids === null) delete account.legacyLayouts[preset];
    else account.legacyLayouts[preset] = [...ids];
    try { await this.save(); }
    catch (error) { account.legacyLayouts = previous; throw error; }
  }

  async rememberLegacyMontages(id, board) {
    if (board.montage == null) return;
    const account = this.get(id);
    const previous = account.legacyMontages;
    const known = previous ?? [];
    const numbers = [board.montage, ...board.savedBoards.map(saved => saved.number)];
    const added = numbers.filter(number => !known.includes(number));
    if (!added.length) return;
    account.legacyMontages = [...known, ...added];
    try {
      await this.save();
    } catch (error) {
      account.legacyMontages = previous;
      throw error;
    }
  }

  async recordLegacySavings(id, savings) {
    const account = this.get(id);
    if (!Number.isFinite(savings) || savings < 0) throw new Error('Economia inválida.');
    account.legacySavings = (account.legacySavings ?? 0) + savings;
    await this.save();
    return account.legacySavings;
  }

  async recordTierAttempt(id, key, retryLegacy = false) {
    const account = this.get(id);
    const attempts = account.tierAttempts ||= [];
    if (attempts.includes(key)) {
      const rechecked = account.tierLegacyRechecked ||= [];
      if (!retryLegacy || rechecked.includes(key)) return false;
      rechecked.push(key);
    } else attempts.push(key);
    if (attempts.length > 10000) attempts.shift();
    await this.save();
    return true;
  }

  async recordStreamChest(id, points) {
    const account = this.get(id);
    const totals = account.streamChestTotals ||= { collected: 0, points: 0, unconfirmed: 0 };
    totals.collected++;
    if (Number.isFinite(points) && points >= 0) totals.points += points;
    else totals.unconfirmed++;
    await this.save();
  }

  async releaseTierAttempt(id, key) {
    const account = this.get(id);
    if (!account.tierAttempts?.includes(key)) return;
    account.tierAttempts = account.tierAttempts.filter(value => value !== key);
    await this.save();
  }

  async recordEventCredit(id, credit) {
    const account = this.get(id);
    account.eventTotals = addEventCredit(account.eventTotals, credit);
    await this.save();
    return account.eventTotals;
  }

  async remove(id) {
    const account = this.get(id);
    for (const browser of account.browserProfile ? [account.browser] : browserIds)
      this.ignored.push({ profile: profileKey(this.profile(account, browser)), nickname: account.gameNickname || null });
    await writeFile(this.ignoredFile, JSON.stringify(this.ignored, null, 2), 'utf8');
    this.accounts = this.accounts.filter((item) => item.id !== id);
    await this.save();
  }
}
