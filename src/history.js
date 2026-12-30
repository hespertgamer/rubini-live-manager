import { randomUUID } from 'node:crypto';
import { mkdir, readFile, appendFile, writeFile, rename } from 'node:fs/promises';
import path from 'node:path';

export const HISTORY_LIMIT = 5000;

// Per-account JSONL files, with serialized writes and bounded retention.
export class HistoryStore {
  constructor(directory) { this.directory = directory; this.cache = new Map(); this.queues = new Map(); }
  file(id) {
    if (!/^[a-f0-9-]+$/.test(id)) throw new Error('Conta inválida.');
    return path.join(this.directory, id + '.jsonl');
  }
  async load(id) {
    if (!this.cache.has(id)) this.cache.set(id, (async () => {
      try {
        const text = await readFile(this.file(id), 'utf8');
        return text.split('\n').filter(Boolean).flatMap(line => {
          try {
            const entry = JSON.parse(line);
            return entry.action === 'server_balance' ? [] : [entry];
          } catch { return []; }
        }).slice(-HISTORY_LIMIT);
      } catch (error) { if (error.code === 'ENOENT') return []; throw error; }
    })());
    return this.cache.get(id);
  }
  add(id, entries) {
    const operation = (this.queues.get(id) || Promise.resolve()).catch(() => {}).then(async () => {
      await mkdir(this.directory, { recursive: true });
      const rows = await this.load(id), known = new Set(rows.map(r => r.id));
      const fresh = entries.filter(e => e?.id && e.action !== 'server_balance' &&
        !known.has(e.id) && (known.add(e.id), true));
      if (!fresh.length) return;
      const combined = rows.concat(fresh);
      const file = this.file(id);
      if (combined.length > HISTORY_LIMIT) {
        const kept = combined.slice(-Math.floor(HISTORY_LIMIT * 0.9)), tmp = file + '.tmp';
        await writeFile(tmp, kept.map(r => JSON.stringify(r)).join('\n') + '\n', 'utf8');
        await rename(tmp, file);
        rows.splice(0, rows.length, ...kept);
      } else {
        await appendFile(file, fresh.map(r => JSON.stringify(r)).join('\n') + '\n', 'utf8');
        rows.push(...fresh);
      }
    });
    this.queues.set(id, operation);
    return operation;
  }
  async list(id, { type = 'all', phase = null, limit = 100, offset = 0 } = {}) {
    await (this.queues.get(id) || Promise.resolve()).catch(() => {});
    const rows = await this.load(id);
    const clearsByPhase = {}, phasePositions = {};
    for (const row of rows) if (row.type === 'clear') {
      clearsByPhase[row.phase] = (clearsByPhase[row.phase] || 0) + 1;
      if (row.episode && row.stage) phasePositions[row.phase] = { episode: row.episode, stage: row.stage };
    }
    let filtered = type === 'clear' || type === 'action' ? rows.filter(r => r.type === type) : rows;
    if (type === 'clear' && Number.isSafeInteger(phase) && phase > 0)
      filtered = filtered.filter(r => r.phase === phase);
    limit = Number.isSafeInteger(limit) ? Math.max(1, Math.min(500, limit)) : 100;
    offset = Number.isSafeInteger(offset) ? Math.max(0, offset) : 0;
    const newest = filtered.slice().reverse().sort((a, b) => String(b.at).localeCompare(String(a.at)));
    return { total: filtered.length, clearsByPhase, phasePositions, entries: newest.slice(offset, offset + limit) };
  }
  async recent(id, limit = 120) {
    await (this.queues.get(id) || Promise.resolve()).catch(() => {});
    const rows = await this.load(id);
    return rows.slice(-Math.max(1, Math.min(500, limit)));
  }
  action(id, action, status = 'ok', details = {}) {
    return this.add(id, [{ id: randomUUID(), at: new Date().toISOString(), type: 'action', action, status, details }]);
  }
}

export function clearHistoryBridge(action, nickname, acknowledgement = null) {
  if (location.origin !== 'https://rubini.live' || !/^\/jogos\/?$/.test(location.pathname)) return null;
  const session = window.SITE?.estadoDaSessao?.();
  if (!nickname || !session?.logado || typeof session.nick !== 'string' ||
      session.nick.toLowerCase() !== nickname.toLowerCase()) return null;
  const frame = [...document.querySelectorAll('iframe')].find(f => {
    try { const u = new URL(f.src, location.href); return u.origin === location.origin && u.pathname === '/jogo/jogo.html'; }
    catch { return false; }
  });
  const ri = frame?.contentWindow?.RI, game = ri?.jogo;
  if (!game?.N?.fases || !Array.isArray(ri.ouvintesDeEvento)) return null;
  const key = '__rubiniClearHistory';
  let observer = globalThis[key];
  if (!observer || observer.game !== game || observer.version !== 7 ||
      (frame.contentWindow.SITE?.servidorDoJogo && typeof game.trocaOEstado === 'function' && !observer.detachSync)) {
    const previous = observer?.game === game ? observer : null;
    if (observer) {
      observer.detachSync?.();
      clearTimeout(observer.timer);
      const i = observer.listeners.indexOf(observer.listener);
      if (i >= 0) observer.listeners.splice(i, 1);
    }
    observer = { version: 7, game, listeners: ri.ouvintesDeEvento,
      entries: previous?.entries || [], seq: previous?.seq || 0,
      pendingBags: previous?.pendingBags || new Map(),
      bagOrigins: previous?.bagOrigins || new Map(),
      legendaryBags: previous?.legendaryBags || new Set(),
      lastPeek: previous?.lastPeek || 0,
      phase: game.e?.fase?.atual ?? null, started: null,
      session: previous?.session || Date.now() + '-' + Math.random() };
    observer.recordBalance = (action, status, details = {}) => {
      const moedas = game.e?.conta?.moedas;
      if (!Number.isFinite(moedas)) return;
      const seq = ++observer.seq;
      observer.entries.push({ id: observer.session + ':' + seq, seq, at: new Date().toISOString(),
        type: 'action', action, status, details: { phase: game.e.fase?.atual,
          perEpisode: game.N.fases.por_regiao, balance: { moedas }, ...details } });
      if (observer.entries.length > 5000) observer.entries.shift();
    };
    // The server applies its state through trocaOEstado, including after queued commands.
    const original = game.trocaOEstado;
    if (typeof original === 'function' && frame.contentWindow.SITE?.servidorDoJogo) {
      const sync = function (...args) {
        const accepted = original.apply(this, args);
        if (accepted === true && globalThis[key] === observer && ri.jogo === game &&
            window.SITE?.estadoDaSessao?.()?.nick?.toLowerCase() === nickname.toLowerCase()) {
          observer.syncCount++;
        }
        return accepted;
      };
      observer.syncCount = 0;
      game.trocaOEstado = sync;
      observer.detachSync = () => { if (game.trocaOEstado === sync) game.trocaOEstado = original; };
    }
    observer.listener = (event, remote, current) => {
      if (remote || current !== game || !event) return;
      const now = Date.now();
      const bagItems = items => (Array.isArray(items) ? items : []).flatMap(item => {
        const copy = item?.id != null ? game.e?.bolsa?.find(entry => entry.id === item.id) : null;
        const name = item?.nome || copy?.nome ||
          game.config?.itens?.itens?.find(base => base.id === item?.base)?.nome || item?.base;
        if (typeof name !== 'string' || !name.length) return [];
        const power = item.forca ?? copy?.forca, slots = item.slots ?? copy?.slots;
        if (!Number.isFinite(power) && !Number.isSafeInteger(slots)) return [name];
        return [{ name, power, slots }];
      });
      const append = entry => {
        observer.entries.push(entry);
        if (observer.entries.length > 5000) observer.entries.shift();
      };
      if (event.tipo === 'bag' || event.tipo === 'bag_aberta') {
        const bag = event.bag;
        const queuedBag = bag?.id != null ? game.e?.bags?.find(entry => entry.id === bag.id) : null;
        const describe = value => typeof value === 'string' || typeof value === 'number'
          ? value : value?.nome ?? value?.name ?? value?.id;
        if (event.tipo === 'bag' && bag?.id != null) {
          observer.bagOrigins.set(bag.id, {
            phase: bag.fase ?? event.fase ?? observer.phase,
            perEpisode: game.N.fases.por_regiao,
            bagId: bag.id,
            bagType: describe(bag.nome ?? bag.tipo ?? bag.tipo_bag ?? queuedBag?.nome ??
              queuedBag?.tipo ?? queuedBag?.tipo_bag ?? event.tipo_bag),
            monster: describe(bag.monstro ?? bag.especie ?? event.monstro ?? event.especie ??
              bag.origem?.monstro ?? event.origem?.monstro),
            source: describe(bag.origem ?? event.origem)
          });
          if (observer.bagOrigins.size > 500) observer.bagOrigins.delete(observer.bagOrigins.keys().next().value);
        }
        const origin = observer.bagOrigins.get(bag?.id) || {
          phase: bag?.fase ?? event.fase, perEpisode: game.N.fases.por_regiao, bagId: bag?.id,
          bagType: describe(bag?.nome ?? bag?.tipo ?? bag?.tipo_bag ?? queuedBag?.nome ??
            queuedBag?.tipo ?? queuedBag?.tipo_bag ?? event.tipo_bag),
          monster: describe(bag?.monstro ?? bag?.especie ?? event.monstro ?? event.especie ??
            bag?.origem?.monstro ?? event.origem?.monstro),
          source: describe(bag?.origem ?? event.origem)
        };
        const ranks = game.N?.equipamento?.raridades;
        const rankNames = (Array.isArray(ranks) ? ranks : ranks?.linhas || [])
          .map(rank => String(rank.nome ?? rank.id).toLowerCase());
        const legendaryRank = rankNames.findIndex(name => ['dourado', 'legendary', 'lendario', 'lendário'].includes(name));
        const highGrades = ['dourado', 'legendary', 'lendario', 'lendário', 'sanguine', 'grand_sanguine', 'grand sanguine'];
        const items = event.itens?.length ? event.itens : bag?.itens;
        const legendary = (Array.isArray(items) ? items : []).flatMap(item => {
          const copy = game.e?.bolsa?.find(entry => entry.id === item?.id);
          const base = game.config?.itens?.itens?.find(entry => entry.id === item?.base);
          const grade = item?.raridade ?? item?.grade ?? copy?.raridade ?? copy?.grade ?? base?.raridade;
          const id = String(grade?.id ?? grade?.nome ?? grade ?? '').toLowerCase();
          const rank = rankNames.indexOf(id);
          const power = item?.forca ?? copy?.forca;
          return highGrades.includes(id) || (legendaryRank >= 0 && rank >= legendaryRank)
            ? [{ name: item.nome || copy?.nome || base?.nome || item?.base || 'Item desconhecido', grade: id,
              power: Number.isFinite(power) ? power : null,
              powerLabel: Number.isFinite(power) ? ri.poder?.(power) : null }] : [];
        });
        observer.legendaryBags ??= new Set();
        if (legendary.length && (bag?.id == null || !observer.legendaryBags.has(bag.id))) {
          if (bag?.id != null) observer.legendaryBags.add(bag.id);
          if (observer.legendaryBags.size > 500) observer.legendaryBags.delete(observer.legendaryBags.values().next().value);
          const seq = ++observer.seq;
          append({ id: observer.session + ':' + seq, seq, at: new Date(now).toISOString(),
            type: 'action', action: 'legendary_drop', status: 'ok', details: { ...origin, items: legendary } });
        }
      }
      if (event.tipo === 'fase_trocou' && Number.isSafeInteger(event.fase)) {
        observer.phase = event.fase; observer.started = now; return;
      }
      if (event.tipo === 'bag' && Number.isSafeInteger(event.bag?.fase)) {
        const bag = event.bag;
        const limit = game.N.bag?.melhora_garantida_depois_de;
        const count = game.e?.bags_sem_melhora;
        if (!bag.melhora && !(Number.isSafeInteger(limit) && limit > 0 && count > limit)) return;
        const seq = ++observer.seq;
        const queued = game.e?.bags?.find(b => b.id === bag.id);
        const items = bagItems(queued?.itens?.length ? queued.itens : bag.itens?.length ? bag.itens : event.itens);
        const entry = { id: observer.session + ':' + seq, seq, at: new Date(now).toISOString(),
          type: 'action', action: 'bags_drop', status: bag.melhora ? 'melhoria confirmada' : 'sem melhoria garantida',
          details: { phase: bag.fase, perEpisode: game.N.fases.por_regiao, bagId: bag.id, count,
            ...(items.length ? { items } : {}) } };
        append(entry);
        if (bag.melhora && event.destino !== 'vendida' && bag.id != null &&
            (!items.length || items.some(item => !Number.isFinite(item.power) || !Number.isSafeInteger(item.slots)))) {
          observer.pendingBags.set(bag.id, entry);
          if (observer.pendingBags.size > 500) observer.pendingBags.delete(observer.pendingBags.keys().next().value);
        }
        return;
      }
      if (event.tipo === 'bag_aberta') {
        const pending = observer.pendingBags.get(event.bag?.id);
        if (!pending) return;
        const items = bagItems(event.itens?.length ? event.itens : event.bag?.itens);
        if (!items.length) return;
        observer.pendingBags.delete(event.bag.id);
        if (observer.entries.includes(pending) && pending.seq > observer.lastPeek) pending.details.items = items;
        else {
          const seq = ++observer.seq;
          append({ id: observer.session + ':' + seq, seq, at: new Date(now).toISOString(),
            type: 'action', action: 'bags_reveal', status: 'itens revelados',
            details: { phase: pending.details.phase, perEpisode: pending.details.perEpisode,
              bagId: event.bag.id, items } });
        }
        return;
      }
      if (event.tipo !== 'fase_vencida' || !Number.isSafeInteger(event.fase)) return;
      const phase = event.fase, per = game.N.fases.por_regiao, seq = ++observer.seq;
      const durationSeconds = observer.phase === phase && observer.started != null && now > observer.started
        ? Math.round((now - observer.started) / 100) / 10 : null;
      observer.entries.push({ id: observer.session + ':' + seq, seq, at: new Date(now).toISOString(),
        type: 'clear', phase, episode: Number.isSafeInteger(per) ? Math.ceil(phase / per) : null,
        stage: Number.isSafeInteger(per) ? (phase - 1) % per + 1 : null, first: !!event.primeira_vez,
        durationSeconds, details: { balance: { moedas: game.e?.conta?.moedas } } });
      observer.phase = phase; observer.started = now;
      if (observer.entries.length > 5000) observer.entries.shift();
    };
    observer.listeners.push(observer.listener);
    globalThis[key] = observer;
  }
  clearTimeout(observer.timer);
  observer.timer = setTimeout(() => {
    observer.detachSync?.();
    const i = observer.listeners.indexOf(observer.listener);
    if (i >= 0) observer.listeners.splice(i, 1);
    if (globalThis[key] === observer) delete globalThis[key];
  }, 120000);
  if (action === 'ack' && acknowledgement?.session === observer.session &&
      Number.isSafeInteger(acknowledgement.seq)) {
    observer.entries = observer.entries.filter(e => e.seq > acknowledgement.seq);
    return { ok: true };
  }
  observer.lastPeek = observer.seq;
  return { session: observer.session, entries: observer.entries.slice() };
}

export const clearHistoryExpression = (action, nickname, acknowledgement = null) =>
  '(' + clearHistoryBridge.toString() + ')(' + [action, nickname, acknowledgement].map(v => JSON.stringify(v)).join(',') + ')';
