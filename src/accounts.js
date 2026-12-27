import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { profileKey } from './chrome.js';
import { DEFAULT_BAG_THRESHOLD, validBagThreshold } from './bags.js';
import { validTierSelections } from './tier.js';
import { addEventCredit } from './events.js';
import { validSampleRuns } from './bestiary.js';

export function inventoryMode(account) {
  return account.inventoryMode ?? (account.bagsEnabled ? 'dismantle' : 'off');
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
    const account = { id: randomUUID(), displayName, furyEnabled: true, bagThreshold: DEFAULT_BAG_THRESHOLD, createdAt: new Date().toISOString() };
    this.accounts.push(account);
    await this.save();
    return account;
  }

  async update(id, changes) {
    const account = this.get(id);
    if ('browser' in changes && (!['chrome', 'edge'].includes(changes.browser) || account.browserProfile))
      throw new Error('Navegador inválido para esta conta.');
    if ('furyMode' in changes && !['all', 'boss_raid'].includes(changes.furyMode))
      throw new Error('Modo Fury inválido.');
    if ('tierSelections' in changes && !validTierSelections(changes.tierSelections))
      throw new Error('Seleção de espaços inválida.');
    if ('bestiarySamples' in changes && !validSampleRuns(changes.bestiarySamples))
      throw new Error('Informe de 1 a 20 passagens para a média.');
    if ('inventoryMode' in changes && !['off', 'sell', 'dismantle'].includes(changes.inventoryMode))
      throw new Error('Modo de inventário inválido.');
    if ('bagThreshold' in changes && !validBagThreshold(changes.bagThreshold))
      throw new Error('Informe um número inteiro entre 1 e 9999 para as bags.');
    if ('bagThreshold' in changes) account.bagThreshold = changes.bagThreshold;
    if ('displayName' in changes) {
      const name = String(changes.displayName ?? '').trim();
      if (!name || name.length > 80) throw new Error('Informe um nome de até 80 caracteres.');
      account.displayName = name;
    }
    if (typeof changes.furyEnabled === 'boolean') account.furyEnabled = changes.furyEnabled;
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
    if (typeof changes.bestiaryEnabled === 'boolean') account.bestiaryEnabled = changes.bestiaryEnabled;
    if ('bestiarySamples' in changes) account.bestiarySamples = changes.bestiarySamples;
    if (typeof changes.eventsEnabled === 'boolean') account.eventsEnabled = changes.eventsEnabled;
    if (typeof changes.streamChestEnabled === 'boolean') account.streamChestEnabled = changes.streamChestEnabled;
    if (typeof changes.tierEnabled === 'boolean') account.tierEnabled = changes.tierEnabled;
    if ('tierSelections' in changes) account.tierSelections = changes.tierSelections;
    if (changes.resetTierAttempts === true) { account.tierAttempts = []; account.tierLegacyRechecked = []; }
    await this.save();
    return account;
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
    for (const browser of account.browserProfile ? [account.browser] : ['chrome', 'edge'])
      this.ignored.push({ profile: profileKey(this.profile(account, browser)), nickname: account.gameNickname || null });
    await writeFile(this.ignoredFile, JSON.stringify(this.ignored, null, 2), 'utf8');
    this.accounts = this.accounts.filter((item) => item.id !== id);
    await this.save();
  }
}
