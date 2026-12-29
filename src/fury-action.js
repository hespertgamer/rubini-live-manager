import { inspectTier, submitTier, tierAttemptKey, tierResource } from './tier.js';

// Check the current fight immediately before spending Fury.
export function isBossOrRaidFight(game) {
  const fight = game?.e?.luta;
  const raid = game?.e?.raid?.aberta;
  return (fight?.fase === 'lutando' && fight.onda?.tipo === 'boss') ||
    (raid?.fase === 'luta' && raid.entrou === true);
}

// Invoke the same command as the HUD's rally button and wait for acknowledgement.
export function furyFrame() {
  if (location.origin !== 'https://rubini.live' || !/^\/jogos\/?$/.test(location.pathname))
    return null;
  return [...document.querySelectorAll('iframe')].find(f => {
    try { const u = new URL(f.src, location.href); return u.origin === location.origin && u.pathname === '/jogo/jogo.html'; }
    catch { return false; }
  });
}

export async function activateFury(mode = 'all', game = furyFrame()?.contentWindow?.RI?.jogo) {
  if (!game || game.parado || typeof game.cmd !== 'function') return { ok: false, reason: 'Jogo indisponível.' };
  if (mode === 'boss_raid' && !isBossOrRaidFight(game))
    return { ok: false, reason: 'Aguardando luta de boss ou raid.' };
  const golpe = game.v?.golpe;
  if (!golpe?.pronto || (golpe.ativo_s || 0) > 0) return { ok: false, reason: 'Fury em recarga.' };
  const result = game.cmd({ tipo: 'usar_golpe' });
  if (result?.pendente && typeof result.quandoChegar === 'function') {
    const final = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Resposta Fury incerta.')), 20000);
      result.quandoChegar(r => { clearTimeout(timer); resolve(r); });
    });
    return { ok: !!final?.ok, reason: final?.motivo };
  }
  return { ok: !!result?.ok, reason: result?.motivo };
}
export const furyActionExpression = mode =>
  '(() => { const isBossOrRaidFight = ' + isBossOrRaidFight.toString() +
  '; const furyFrame = ' + furyFrame.toString() +
  '; return (' + activateFury.toString() + ')(' + JSON.stringify(mode) + '); })()';
export const activateFuryExpression = furyActionExpression('all');

// All fast automations share the same authenticated game snapshot.
export function watchGame(settings) {
  let watcher = window.__rubiniGame;
  if (!watcher) {
    watcher = window.__rubiniGame = {
      results: [], tierResults: [], status: 'Aguardando recarga Fury',
      checks: [checkFury, checkTier], attempts: new Set(), waitingFunds: new Map()
    };
    watcher.check = () => {
      if (!watcher.active || Date.now() >= watcher.expires) {
        clearInterval(watcher.timer);
        watcher.timer = null;
        watcher.observer?.disconnect();
        watcher.button = null;
        return;
      }
      let snapshot;
      try { snapshot = readGameSnapshot(watcher.nickname); }
      catch (error) {
        watcher.status = watcher.tierStatus = 'Jogo · ' + error.message;
        return;
      }
      if (!snapshot) return;
      const { game } = snapshot;
      if (watcher.game !== game) {
        watcher.game = game;
        watcher.spent = false;
      }
      for (const check of watcher.checks) {
        try { check(watcher, snapshot); }
        catch (error) {
          if (check === checkRaid) watcher.raidStatus = 'Raid · ' + error.message;
          else if (check === checkTier) watcher.tierStatus = 'Forja · ' + error.message;
          else watcher.status = 'Fury · ' + error.message;
        }
      }
    };
  }
  // Refresh the handlers on manager restart while preserving in-flight commands.
  watcher.checks[0] = checkFury;
  watcher.checks[1] = checkTier;
  watcher.checks[2] = checkRaid;
  watcher.raidResults ??= [];
  watcher.waitingFunds ??= new Map();
  if (settings.reset) {
    watcher.attempts.clear();
    watcher.waitingFunds.clear();
  }
  for (const key of settings.attempts || []) watcher.attempts.add(key);
  const { enabled, mode, nickname, selections } = settings;
  Object.assign(watcher, { enabled, mode, nickname, selections, expires: Date.now() + 10000 });
  watcher.raidEnabled = settings.raidEnabled === true;
  watcher.active = !!(settings.enabled || settings.selections?.length || watcher.raidEnabled);
  if (watcher.active && !watcher.timer) watcher.timer = setInterval(watcher.check, 50);
  watcher.check();
  return { status: watcher.enabled ? watcher.status : 'Fury pausado', results: watcher.results.splice(0),
    raidStatus: watcher.raidStatus, raidResults: watcher.raidResults.splice(0),
    tierStatus: watcher.tierStatus, tierResults: watcher.tierResults.splice(0) };
}

function readGameSnapshot(nickname) {
  const session = window.SITE?.estadoDaSessao?.();
  if (!nickname || !session?.logado || session.nick?.trim().toLowerCase() !== nickname) return null;
  const frame = furyFrame();
  const win = frame?.contentWindow, game = win?.RI?.jogo;
  if (!game || game.parado || typeof game.cmd !== 'function') return null;
  return { frame, game, motor: win.MotorRubiniIdle, view: game.v, state: game.e };
}

function checkRaid(watcher, { frame, view }) {
  if (!watcher.raidEnabled) return;
  const raid = view?.raid?.aberta;
  const id = raid?.id ?? raid?.servidor;
  const attempt = watcher.raidAttempt;
  if (attempt?.pending && (!raid || id !== attempt.id || raid.entrou === true)) {
    attempt.pending = false;
    const confirmed = !!raid && id === attempt.id && raid.entrou === true;
    watcher.raidStatus = confirmed ? 'Entrada confirmada pelo jogo.' : 'Raid encerrada sem confirmação.';
    watcher.raidResults.push({ id: attempt.id, confirmed });
  }
  if (!raid) {
    watcher.raidAttempt = null;
    watcher.raidStatus ??= 'Aguardando chamada da raid.';
    return;
  }
  if (raid.entrou === true) {
    watcher.raidStatus = 'Entrada confirmada pelo jogo.';
    return;
  }
  if (raid.fase !== 'entrada' || (attempt && attempt.id === id)) return;
  const button = frame.contentDocument?.querySelector('.palco button.raid4-chamada.chamando[data-k="raid-entrar"]');
  if (!button || button.hidden || button.disabled || button.getAttribute('aria-disabled') !== 'false' ||
      !button.getClientRects().length) return;
  watcher.raidAttempt = { id, pending: true };
  watcher.raidStatus = 'Clique enviado. Aguardando confirmação do jogo.';
  button.click();
}

function checkFury(watcher, { frame, game, view }) {
  const button = watcher.enabled && frame.contentDocument?.querySelector('button.hud-botao.rally');
  if (button !== watcher.button) {
    watcher.observer?.disconnect();
    watcher.button = button;
    if (button) {
      watcher.observer = new MutationObserver(watcher.check);
      watcher.observer.observe(button, { attributes: true, attributeFilter: ['class', 'disabled'] });
    }
  }
  if (!watcher.enabled) return;
  const golpe = view?.golpe;
  if (!golpe?.pronto || golpe.ativo_s > 0) {
    watcher.spent = false;
    watcher.status = 'Aguardando recarga Fury';
    return;
  }
  if (watcher.pending || watcher.spent) return;
  if (watcher.mode === 'boss_raid' && !isBossOrRaidFight(game)) {
    watcher.status = 'Aguardando luta de boss ou raid.';
    return;
  }
  watcher.pending = true;
  watcher.spent = true;
  const at = new Date().toISOString();
  activateFury(watcher.mode, game).then(result => {
    watcher.results.push({ ...result, at });
    watcher.status = result.ok ? 'Fury acionado' : result.reason || 'Fury recusada';
  }).catch(error => {
    watcher.results.push({ at, reason: error.message });
    watcher.status = 'Fury · ' + error.message;
  }).finally(() => { watcher.pending = false; });
}

function checkTier(watcher, { game, motor, view, state }) {
  if (!watcher.selections?.length || watcher.tierPending || watcher.inventoryBusy) return;
  if (!view?.herois || !state?.herois || !motor?.gastosDoTier) return;
  const { candidates, diagnostics } = inspectTier(game, motor, watcher.selections);
  const candidate = candidates.find(item => {
    const key = tierAttemptKey(item);
    if (watcher.attempts.has(key)) return false;
    const wait = watcher.waitingFunds.get(key);
    return !wait || state.conta?.[wait.resource] > wait.balance;
  });
  if (!candidate) {
    watcher.tierStatus = diagnostics.map(d => {
      const blocked = candidates.find(c => c.hero === d.hero && c.slot === d.slot);
      const wait = blocked && watcher.waitingFunds.get(tierAttemptKey(blocked));
      const reason = wait ? 'Aguardando ' + (wait.resource === 'po' ? 'pó' : 'moedas')
        : blocked ? 'Aguardando confirmação da tentativa' : d.reason;
      return (d.name || d.hero + ' · espaço ' + (d.slot + 1)) + ' · ' +
        reason;
    }).join(' | ');
    return;
  }
  const key = tierAttemptKey(candidate);
  watcher.attempts.add(key);
  watcher.waitingFunds.delete(key);
  watcher.tierPending = true;
  watcher.tierStatus = candidate.hero + ' · espaço ' + (candidate.slot + 1) + ' · Forjando';
  submitTier(game, candidate).then(result => {
    const resource = !result.ok && !result.outcome && tierResource(result.reason);
    if (resource) watcher.waitingFunds.set(key, { resource, balance: game.e.conta?.[resource] ?? 0 });
    // Reinspect the equipped piece, balance and bag on the next shared tick.
    if (result.outcome === 'tier_falhou' || resource) watcher.attempts.delete(key);
    watcher.tierResults.push({ candidate, ...result, resource });
  }).catch(error => {
    watcher.tierResults.push({ candidate, reason: error.message, uncertain: true });
  }).finally(() => { watcher.tierPending = false; });
}

export const gameWatcherExpression = settings => {
  const helpers = [isBossOrRaidFight, furyFrame, activateFury, inspectTier, submitTier, tierAttemptKey, tierResource,
    readGameSnapshot, checkFury, checkTier, checkRaid];
  return '(() => { ' + helpers.map(fn => fn.toString()).join('\n') +
    '; return (' + watchGame.toString() + ')(' + JSON.stringify(settings) + '); })()';
};
