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

// The page can dispatch immediately, even while the manager is reading other panels.
export function watchFury(settings) {
  let watcher = window.__rubiniFury;
  if (!watcher) {
    watcher = window.__rubiniFury = { results: [], status: 'Aguardando recarga Fury' };
    const check = () => {
      if (!watcher.enabled || Date.now() >= watcher.expires) {
        clearInterval(watcher.timer);
        watcher.timer = null;
        watcher.observer?.disconnect();
        watcher.button = null;
        return;
      }
      try {
        const session = window.SITE?.estadoDaSessao?.();
        if (!session?.logado || session.nick?.trim().toLowerCase() !== watcher.nickname) return;
        const frame = furyFrame();
        const game = frame?.contentWindow?.RI?.jogo;
        if (!game || game.parado || typeof game.cmd !== 'function') return;
        const button = frame.contentDocument?.querySelector('button.hud-botao.rally');
        if (button !== watcher.button) {
          watcher.observer?.disconnect();
          watcher.button = button;
          if (button) {
            watcher.observer = new MutationObserver(check);
            watcher.observer.observe(button, { attributes: true, attributeFilter: ['class', 'disabled'] });
          }
        }
        if (watcher.game !== game) {
          watcher.game = game;
          watcher.spent = false;
        }
        const golpe = game.v?.golpe;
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
      } catch {
        watcher.status = 'Jogo indisponível.';
      }
    };
    watcher.check = check;
  }
  Object.assign(watcher, settings, { expires: Date.now() + 10000 });
  if (watcher.enabled && !watcher.timer) watcher.timer = setInterval(watcher.check, 50);
  watcher.check();
  return { status: watcher.enabled ? watcher.status : 'Fury pausado', results: watcher.results.splice(0) };
}

export const furyWatcherExpression = settings =>
  '(() => { const isBossOrRaidFight = ' + isBossOrRaidFight.toString() +
  '; const furyFrame = ' + furyFrame.toString() +
  '; const activateFury = ' + activateFury.toString() +
  '; return (' + watchFury.toString() + ')(' + JSON.stringify(settings) + '); })()';

