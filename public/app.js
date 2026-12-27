const list = document.querySelector('#accounts');
const errorBox = document.querySelector('#error');
const create = document.querySelector('#create');
window.rubiniManager.updateInfo().then(({ version, canInstall }) => {
  document.querySelector('#app-version').textContent = 'Versão ' + version;
  const button = document.querySelector('#update-app');
  const status = document.querySelector('#update-status');
  const progress = status.querySelector('progress');
  button.hidden = false;
  button.onclick = async () => {
    if (canInstall) {
      window.rubiniManager.update();
      return;
    }
    button.disabled = true;
    status.hidden = false;
    status.querySelector('span').textContent = 'Consultando releases…';
    progress.hidden = true;
    try {
      const latest = await window.rubiniManager.checkLocal();
      status.querySelector('span').textContent = latest.version === version
        ? 'Versão atualizada (' + version + ')'
        : 'Última release: ' + latest.version + '. Para atualizar, use o aplicativo instalado.';
    } catch {
      status.querySelector('span').textContent = 'Não foi possível consultar atualizações.';
    } finally {
      button.disabled = false;
    }
  };
  window.rubiniManager.onUpdate(({ message, percent, busy }) => {
    button.disabled = busy;
    button.textContent = 'Verificar atualizações';
    status.hidden = false;
    status.querySelector('span').textContent = percent == null ? message : message + ' ' + percent + '%';
    progress.hidden = !busy;
    if (percent == null) progress.removeAttribute('value');
    else progress.value = percent;
  });
});
async function api(path, body) { return window.rubiniManager.request(path, body); }
function ask(title, initial) {
  const dialog = document.querySelector('#dialog');
  const input = document.querySelector('#dialog-input');
  document.querySelector('#dialog-title').textContent = title;
  input.hidden = initial === undefined; input.value = initial ?? ''; dialog.returnValue = '';
  return new Promise(resolve => {
    dialog.onclose = () => resolve(dialog.returnValue === 'confirm' ? (initial === undefined ? true : input.value) : null);
    dialog.showModal();
  });
}
function showError(error) { errorBox.textContent = error.message; errorBox.hidden = false; }
async function run(action) {
  errorBox.hidden = true;
  try { await action(); await refresh(); } catch (error) { showError(error); }
}
function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (className) node.className = className;
  return node;
}
let liveBindings = [], currentAccount = null;
function live(node, read) {
  const update = account => { node.textContent = read(account) ?? ''; };
  liveBindings.push(update);
  if (currentAccount) update(currentAccount);
  return node;
}
function button(label, action, className = 'secondary') {
  const node = el('button', label, className); node.type = 'button';
  node.onclick = async () => {
    node.disabled = true;
    if (label.startsWith('Abrir ') || label === 'Login manual') node.textContent = 'Abrindo…';
    try { await run(action); }
    finally { node.disabled = false; node.textContent = label; }
  };
  return node;
}
async function openBrowser(id, manual = false) {
  const name = latestAccounts.find(account => account.id === id)?.browser === 'edge' ? 'Edge' : 'Chrome';
  const route = 'accounts/' + id + (manual ? '/login' : '/open');
  const result = await api(route, {});
  if (!result?.requiresRestart) return;
  const message = manual
    ? `Fechar e reabrir este perfil do ${name} para login manual? As automações ficarão pausadas até você usar Abrir ${name}.`
    : `O perfil está aberto sem conexão com o manager. Fechar e reabrir este perfil do ${name} com DevTools?`;
  if (await ask(message)) await api(route, { restart: true });
}
function setting(account, title, key, description, warning = false) {
  const box = el('div', null, 'setting'), label = el('label'), check = el('input');
  check.type = 'checkbox'; check.checked = !!account[key];
  check.onchange = () => run(async () => {
    if (key === 'tierEnabled' && check.checked && !await ask(
      'Ativar auto tier? Cada tentativa pode gastar moedas e pó, mesmo se falhar.')) {
      check.checked = false; return;
    }
    if (key === 'bestiaryEnabled' && check.checked && !await ask(
      'Ativar bestiário automático? O manager mudará de fase e desativará o avanço automático até concluir o episódio.')) {
      check.checked = false; return;
    }
    if (key === 'bagsEnabled' && check.checked &&
        !await ask('Ativar bags? Ao juntar 20, os itens restantes elegíveis serão desmontados em pó.')) {
      check.checked = false; return;
    }
    try { await api('accounts/' + account.id + '/update', { [key]: check.checked }); }
    catch (error) { check.checked = !check.checked; throw error; }
  });
  label.append(check, document.createTextNode(title));
  const text = el('p', typeof description === 'function' ? '' : description, warning ? 'warning' : '');
  if (typeof description === 'function') live(text, description);
  box.append(label, text);
  return box;
}
function furySetting(account) {
  const box = setting(account, 'Fury automático', 'furyEnabled', a => 'Acionamentos nesta execução: ' + a.clicks);
  const label = el('label', 'Modo Fury '), select = el('select');
  for (const [value, title] of [['all', 'Fury para tudo'], ['boss_raid', 'Fury só para bosses e raids']]) {
    const option = el('option', title); option.value = value; select.append(option);
  }
  select.value = account.furyMode || 'all';
  select.onchange = () => run(async () => {
    try { await api('accounts/' + account.id + '/update', { furyMode: select.value }); }
    catch (error) { select.value = account.furyMode || 'all'; throw error; }
  });
  label.append(select); box.append(label);
  return box;
}
const tierHeroes = new Map(), tierOpen = new Set();
const slotNames = { arma: 'Arma', amuleto: 'Amuleto', anel: 'Anel', capacete: 'Elmo',
  armadura: 'Armadura', calca: 'Calça', bota: 'Bota', escudo: 'Escudo' };
function tierSetting(account) {
  const details = el('details', null, 'card-section');
  details.open = !tierOpen.has(account.id);
  details.ontoggle = () => details.open ? tierOpen.delete(account.id) : tierOpen.add(account.id);
  details.append(el('summary', 'Espaços do auto tier'));
  const catalog = account.identity?.tierCatalog || [];
  if (!catalog.length) { details.append(el('p', 'Conecte a conta para carregar os personagens e espaços.')); return details; }
  const heroSelect = el('select'), body = el('div', null, 'tier-slots');
  heroSelect.dataset.tierControl = '';
  for (const entry of catalog) {
    const option = el('option', entry.hero); option.value = entry.hero; heroSelect.append(option);
  }
  heroSelect.value = catalog.some(x => x.hero === tierHeroes.get(account.id))
    ? tierHeroes.get(account.id) : catalog[0].hero;
  let selections = [...(account.tierSelections || [])];
  function renderSlots() {
    const hero = heroSelect.value;
    tierHeroes.set(account.id, hero);
    body.replaceChildren();
    for (const slot of catalog.find(x => x.hero === hero)?.slots || []) {
      const label = el('label'), check = el('input');
      check.type = 'checkbox'; check.dataset.tierControl = '';
      check.checked = selections.some(s => s.hero === hero && s.slot === slot.index);
      check.onchange = () => {
        const previous = selections;
        selections = selections.filter(s => s.hero !== hero || s.slot !== slot.index);
        if (check.checked) selections.push({ hero, slot: slot.index });
        void run(async () => {
          try { await api('accounts/' + account.id + '/update', { tierSelections: selections }); }
          catch (error) { selections = previous; check.checked = !check.checked; throw error; }
        });
      };
      label.append(check, document.createTextNode(slotNames[slot.name] || slot.name));
      body.append(label);
    }
  }
  heroSelect.onchange = renderSlots;
  const label = el('label', 'Personagem ');
  label.append(heroSelect); details.append(label, body); renderSlots();
  details.append(button('Liberar novas tentativas', async () => {
    if (await ask('Permitir novas tentativas com cópias já usadas? Isso pode gastar mais recursos.'))
      await api('accounts/' + account.id + '/update', { resetTierAttempts: true });
  }));
  return details;
}
function bagSetting(account) {
  const mode = account.inventoryMode ?? (account.bagsEnabled ? 'dismantle' : 'off');
  const box = el('div', null, 'setting');
  const modeLabel = el('label', 'Ação do inventário'), select = el('select');
  select.dataset.inventoryMode = '';
  for (const [value, text] of [['off', 'Desativada'], ['dismantle', 'Desmontar'], ['sell', 'Vender']]) {
    const option = el('option', text); option.value = value; select.append(option);
  }
  select.value = mode;
  select.onblur = () => void refresh().catch(showError);
  select.onchange = () => run(async () => {
    const selected = select.value;
    if (selected !== 'off' && !await ask(selected === 'sell'
      ? 'Ativar venda automática dos itens elegíveis após equipar recomendações?'
      : 'Ativar desmanche automático dos itens elegíveis após equipar recomendações?')) {
      select.value = mode; return;
    }
    try { await api('accounts/' + account.id + '/update', { inventoryMode: selected }); }
    catch (error) { select.value = mode; throw error; }
  });
  modeLabel.append(select);
  box.append(modeLabel, live(el('p'), a => mode === 'off' ? 'Venda e desmanche desativados.'
    : a.bags?.status || 'Equipa recomendações antes de processar os itens elegíveis.'));
  const label = el('label', null, 'threshold-label'), input = el('input');
  input.type = 'number'; input.min = '1'; input.max = '9999'; input.step = '1';
  input.value = account.bagThreshold ?? 20;
  input.dataset.bagThreshold = '';
  input.onchange = () => {
    const value = input.valueAsNumber;
    if (!input.checkValidity() || !Number.isSafeInteger(value)) {
      input.reportValidity(); input.value = account.bagThreshold ?? 20; return;
    }
    void run(() => api('accounts/' + account.id + '/update', { bagThreshold: value }));
  };
  input.onblur = () => void refresh().catch(showError);
  label.append(document.createTextNode('Abrir ao acumular'), input, document.createTextNode('bags'));
  box.append(label);
  return box;
}
function eventSetting(account) {
  const number = n => new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 2 }).format(n || 0);
  const box = setting(account, 'Coletar eventos automaticamente', 'eventsEnabled',
    a => a.eventsEnabled ? a.eventos?.status || 'Aguardando eventos.'
      : 'Coleta baús, goblins, dust e shrines durante a fase.');
  box.append(live(el('p', '', 'metric-line'), a => {
    const t = a.eventTotals || {};
    return 'Coletados ' + number(t.collected) + ' · Moedas ' + number(t.moedas) +
      ' · Pó ' + number(t.po) + ' · Itens ' + number(t.items) +
      Object.entries(t.boosts || {}).map(([m, s]) => ' · Bônus ×' + m + ' ' + number(s) + ' s').join('') +
      (t.unconfirmed ? ' · Créditos sem detalhes ' + number(t.unconfirmed) : '');
  }));
  return box;
}
function streamChestSetting(account) {
  const box = setting(account, 'Coletar Stream Chest', 'streamChestEnabled',
    a => a.streamChestEnabled ? a.streamChest?.status || 'Aguardando Stream Chest.'
      : 'Coleta o baú da live quando ele aparecer na tela.');
  box.append(live(el('p', '', 'metric-line'), a => {
    const t = a.streamChestTotals || {};
    return 'Coletados ' + (t.collected || 0) + ' · Pontos ' + (t.points || 0) +
      (t.unconfirmed ? ' · Créditos sem detalhes ' + t.unconfirmed : '');
  }));
  return box;
}
function bestiarySetting(account) {
  const box = setting(account, 'Bestiário automático', 'bestiaryEnabled',
    a => a.bestiaryEnabled ? a.bestiary?.status || 'Aguardando combate.'
      : 'Conclui os monstros da fase atual e procura a primeira fase pendente.');
  const label = el('label', null, 'threshold-label'), input = el('input');
  input.type = 'number'; input.min = '1'; input.max = '20'; input.step = '1';
  input.value = account.bestiarySamples ?? 5; input.dataset.bestiarySamples = '';
  input.onchange = () => {
    const value = input.valueAsNumber;
    if (!input.checkValidity() || !Number.isSafeInteger(value)) {
      input.reportValidity(); input.value = account.bestiarySamples ?? 5; return;
    }
    void run(() => api('accounts/' + account.id + '/update', { bestiarySamples: value }));
  };
  input.onblur = () => void refresh().catch(showError);
  label.append(document.createTextNode('Passagens por fase para média'), input);
  box.append(label);
  return box;
}
function bestiaryDecisionPanel(account) {
  const panel = el('section', null, 'decision-panel');
  let signature = '';
  const number = n => new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 3 }).format(n || 0);
  const update = a => {
    const d = a.bestiary?.decision;
    const next = JSON.stringify([a.bestiaryEnabled, d]);
    if (next === signature) return;
    signature = next; panel.hidden = !a.bestiaryEnabled || !d;
    if (!d) { panel.replaceChildren(); return; }
    panel.replaceChildren(el('h3', 'Decisão do bestiário'), el('p', d.reason || 'Aguardando dados.'),
      el('p', 'Fase atual: ' + (d.current ?? '—') + ' · Destino planejado: ' + (d.target ?? '—'), 'decision-target'));
    if (d.mode === 'sampling') {
      panel.append(el('p', 'Coletando amostras antes de comparar a eficiência.'));
      const progress = el('div', null, 'sample-grid');
      for (const row of d.sampling || [])
        progress.append(el('span', 'Fase ' + row.phase + ' · ' + row.runs + '/' + row.target,
          'sample-chip' + (row.runs >= row.target ? ' complete' : '')));
      panel.append(progress);
    }
    if (d.route?.length) {
      panel.append(el('p', 'Tempo estimado da rota completa · ' + number(d.estimatedSeconds / 60) +
        ' min · limite contínuo ' + number(d.lowerBoundSeconds / 60) + ' min', 'decision-target'));
      panel.append(el('p', 'Rota prevista em clears inteiros · recalculada conforme os abates reais.', 'section-help'));
      const route = el('div', null, 'sample-grid');
      for (const step of d.route)
        route.append(el('span', 'Fase ' + step.phase + ' · ' + step.clears + ' clears',
          'sample-chip' + (step.phase === d.target ? ' complete' : '')));
      panel.append(route);
    }
    if (d.unknown?.length)
      panel.append(el('p', 'Sem amostras de abate para ' + d.unknown.join(', ') + '. Explorando fases.', 'warning'));
    if (d.ranking?.length) {
      panel.append(el('p', 'Comparação por espécie. A rota considera o tempo para completar todos os monstros pendentes.', 'section-help'));
      const table = el('table'), head = el('tr');
      for (const title of ['Fase', 'Tempo médio', 'Clears previstos', 'Abates por segundo']) head.append(el('th', title));
      const thead = el('thead'); thead.append(head); table.append(thead);
      const body = el('tbody');
      for (const row of d.ranking) {
        const tr = el('tr', null, row.phase === d.target ? 'chosen-phase' : '');
        const planned = d.route?.find(step => step.phase === row.phase);
        const species = row.monsters.filter(m => m.rate > 0).map(m =>
          m.id + ' ' + number(m.rate) + '/s (faltam ' + number(m.remaining) + ')').join(' · ') || 'Nenhum abate útil medido';
        tr.append(el('td', String(row.phase) + (row.phase === d.target ? ' · escolhida' : '')),
          el('td', number(row.seconds) + ' s'), el('td', planned ? String(planned.clears) : '—'), el('td', species));
        body.append(tr);
      }
      table.append(body); panel.append(table);
    }
  };
  liveBindings.push(update); update(account); return panel;
}
let previous = '';
const openReports = new Set();
const historyDialog = document.querySelector('#history-dialog');
const historyFilter = document.querySelector('#history-filter');
const historyPhase = document.querySelector('#history-phase');
const historyEntries = document.querySelector('#history-entries');
const actionLabels = {
  fury: 'Fury', tier: 'Auto tier', event: 'Coleta de evento', stream_chest: 'Stream Chest', recovery: 'Reconexão',
  bestiary_lock: 'Bloqueio do avanço automático', bestiary_phase: 'Troca de fase do bestiário',
  bags_open: 'Abertura de bags', bags_skip: 'Pular animação', bags_equip: 'Equipar recomendados',
  bags_sell: 'Venda', bags_dismantle: 'Desmanche', settings: 'Configuração alterada',
  open_browser: 'Abrir navegador', login_browser: 'Login manual'
};
function phaseDuration(seconds) {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds <= 0) return 'Duração indisponível';
  const minutes = Math.floor(seconds / 60);
  return '≈ ' + (minutes ? minutes + ' min ' : '') +
    new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 }).format(seconds % 60) + ' s';
}
const terminalOutput = document.querySelector('#terminal-output');
const terminalFollow = document.querySelector('#terminal-follow');
let terminalSignature = '', terminalBusy = false;
function terminalLine(row) {
  const time = new Date(row.at).toLocaleString('pt-BR');
  const prefix = '[' + time + '] [' + row.account + '] ';
  if (row.type === 'clear') return prefix + 'CLEAR · Episódio ' + (row.episode ?? '—') +
    ' · Fase ' + (row.stage ?? '—') + ' (' + row.phase + ') · ' + phaseDuration(row.durationSeconds);
  const d = row.details || {}, parts = [];
  if (d.phase != null) parts.push('Fase ' + d.phase);
  if (d.hero) parts.push(d.hero + (d.slot != null ? ' · Espaço ' + (d.slot + 1) : ''));
  if (d.tier != null) parts.push('Tier anterior ' + d.tier);
  if (d.points != null) parts.push(d.points + ' pontos');
  if (d.type) parts.push(d.type);
  if (d.method) parts.push(d.method);
  if (d.fields?.length) parts.push(d.fields.join(', '));
  if (d.reason) parts.push(d.reason);
  return prefix + 'MANAGER · ' + (actionLabels[row.action] || row.action) + ' · ' + row.status +
    (parts.length ? ' · ' + parts.join(' · ') : '');
}
async function refreshTerminal() {
  if (terminalBusy) return;
  terminalBusy = true;
  try {
    const rows = await api('history/live');
    const signature = JSON.stringify(rows);
    if (signature === terminalSignature) return;
    terminalSignature = signature;
    const scroll = terminalOutput.scrollTop;
    terminalOutput.replaceChildren(...rows.map(row => el('div', terminalLine(row),
      'terminal-line ' + (row.type === 'clear' ? 'terminal-clear' : 'terminal-action'))));
    if (!rows.length) terminalOutput.append(el('p', 'Aguardando clears e ações do manager…'));
    terminalOutput.scrollTop = terminalFollow.checked ? terminalOutput.scrollHeight : scroll;
  } catch (error) {
    terminalSignature = '';
    terminalOutput.replaceChildren(el('p', 'Falha ao carregar o terminal · ' + error.message));
  } finally { terminalBusy = false; }
}
terminalFollow.onchange = () => {
  if (terminalFollow.checked) terminalOutput.scrollTop = terminalOutput.scrollHeight;
};
let historyView = null, historyRequest = 0, historySignature = '';
async function refreshHistory() {
  if (!historyDialog.open || !historyView) return;
  const view = historyView, request = ++historyRequest;
  try {
    const result = await api('accounts/' + view.id + '/history', {
      type: historyFilter.value, phase: historyPhase.value ? Number(historyPhase.value) : null,
      limit: 100, offset: view.offset
    });
    if (request !== historyRequest || historyView !== view || !historyDialog.open) return;
    const signature = JSON.stringify([view.offset, result]);
    if (signature === historySignature) return;
    historySignature = signature;
    const phases = Object.entries(result.clearsByPhase || {}).sort((a, b) => Number(a[0]) - Number(b[0]));
    const selectedPhase = historyPhase.value;
    historyPhase.replaceChildren();
    const all = el('option', 'Todas'); all.value = ''; historyPhase.append(all);
    for (const [phase, count] of phases) {
      const option = el('option', 'Fase ' + phase + ' · ' + count + ' clears');
      option.value = phase; historyPhase.append(option);
    }
    historyPhase.value = selectedPhase;
    historyPhase.disabled = historyFilter.value !== 'clear';
    document.querySelector('#history-summary').textContent = 'Clears registrados no histórico · ' +
      phases.reduce((sum, [, count]) => sum + count, 0);
    historyEntries.replaceChildren();
    for (const row of result.entries) {
      const entry = el('div', null, 'history-row');
      const time = new Date(row.at).toLocaleString('pt-BR');
      const title = row.type === 'clear'
        ? 'Clear · Episódio ' + row.episode + ' · Fase ' + row.stage + ' (' + row.phase + ')'
        : 'Manager · ' + (actionLabels[row.action] || row.action) + ' · ' + row.status;
      entry.append(el('strong', title), el('p', time + (row.type === 'clear'
        ? ' · ' + phaseDuration(row.durationSeconds) + (row.first ? ' · Primeira vitória' : '') : '')));
      const d = row.details || {}, parts = [];
      if (d.phase != null) parts.push('Fase ' + d.phase);
      if (d.hero) parts.push(d.hero + (d.slot != null ? ' · Espaço ' + (d.slot + 1) : ''));
      if (d.tier != null) parts.push('Tier anterior ' + d.tier);
      if (d.points != null) parts.push(d.points + ' pontos');
      if (d.type) parts.push(d.type);
      if (d.method) parts.push(d.method);
      if (d.fields?.length) parts.push(d.fields.join(', '));
      if (d.reason) parts.push(d.reason);
      if (parts.length) entry.append(el('p', parts.join(' · ')));
      historyEntries.append(entry);
    }
    if (!result.entries.length) historyEntries.append(el('p', 'Nenhum registro neste filtro.'));
    document.querySelector('#history-page').textContent = result.total
      ? (view.offset + 1) + '–' + Math.min(view.offset + 100, result.total) + ' de ' + result.total : '0 registros';
    document.querySelector('#history-prev').disabled = view.offset === 0;
    document.querySelector('#history-next').disabled = view.offset + 100 >= result.total;
  } catch (error) { historyEntries.replaceChildren(el('p', error.message, 'warning')); }
}
function openHistory(account) {
  historyView = { id: account.id, offset: 0 }; historySignature = '';
  document.querySelector('#history-title').textContent = 'Histórico · ' + account.displayName;
  historyFilter.value = 'all'; historyPhase.value = ''; historyPhase.disabled = true;
  historyEntries.replaceChildren(el('p', 'Carregando…'));
  historyDialog.showModal(); void refreshHistory();
}
document.querySelector('#history-close').onclick = () => historyDialog.close();
historyDialog.onclose = () => { historyView = null; historyRequest++; };
historyFilter.onchange = () => {
  historyPhase.value = ''; historyPhase.disabled = historyFilter.value !== 'clear';
  if (historyView) historyView.offset = 0; historySignature = ''; void refreshHistory();
};
historyPhase.onchange = () => { if (historyView) historyView.offset = 0; historySignature = ''; void refreshHistory(); };
document.querySelector('#history-prev').onclick = () => {
  if (historyView) historyView.offset = Math.max(0, historyView.offset - 100);
  historySignature = ''; void refreshHistory();
};
document.querySelector('#history-next').onclick = () => {
  if (historyView) historyView.offset += 100;
  historySignature = ''; void refreshHistory();
};
let selectedId = null, activeTab = 'automations', latestAccounts = [], navSignature = '';
const lootViews = new Map();
function lootPanel(account) {
  const view = lootViews.get(account.id) || { query: '', items: [], result: null, message: '' };
  lootViews.set(account.id, view);
  const panel = el('section', null, 'loot-panel');
  panel.append(el('h3', 'Busca de loot'), el('p',
    'Compare a chance de um item por sorteio normal de bag, usando a formação e a sorte atuais.', 'section-help'));
  const form = el('form', null, 'loot-search'), label = el('label', 'Nome ou ID do item');
  const input = el('input'); input.value = view.query; input.minLength = 2; input.maxLength = 80;
  input.required = true; input.placeholder = 'Ex. Boots of Haste'; input.autocomplete = 'off';
  const suggestions = el('div', null, 'loot-suggestions');
  suggestions.id = 'loot-options-' + account.id; suggestions.hidden = true;
  suggestions.setAttribute('role', 'listbox');
  input.setAttribute('role', 'combobox'); input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-controls', suggestions.id); input.setAttribute('aria-expanded', 'false');
  const inputWrap = el('div', null, 'loot-input-wrap');
  inputWrap.append(input, suggestions); label.append(inputWrap);
  const submit = el('button', 'Buscar'); submit.type = 'submit'; form.append(label, submit);
  const output = el('div', null, 'loot-results'); output.setAttribute('aria-live', 'polite');
  let timer, request = 0, selection = 0, options = [], active = -1;
  function closeSuggestions() {
    clearTimeout(timer); request++;
    suggestions.hidden = true; active = -1;
    input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant');
  }
  function showSuggestions(items) {
    options = items; active = -1; suggestions.replaceChildren();
    for (const [index, item] of items.entries()) {
      const option = el('div', item.name + ' · ' + item.grade, 'loot-option');
      option.id = suggestions.id + '-' + index;
      option.setAttribute('role', 'option'); option.setAttribute('aria-selected', 'false');
      option.onpointerdown = event => event.preventDefault();
      option.onclick = () => void selectItem(item);
      suggestions.append(option);
    }
    suggestions.hidden = !items.length;
    input.setAttribute('aria-expanded', String(!!items.length));
    input.removeAttribute('aria-activedescendant');
  }
  function highlight(index) {
    active = index;
    [...suggestions.children].forEach((option, i) => option.setAttribute('aria-selected', String(i === index)));
    if (index >= 0) {
      input.setAttribute('aria-activedescendant', suggestions.id + '-' + index);
      suggestions.children[index]?.scrollIntoView({ block: 'nearest' });
    } else input.removeAttribute('aria-activedescendant');
  }
  async function selectItem(item) {
    closeSuggestions(); input.value = item.name; view.query = item.name;
    view.items = []; view.result = null; view.message = 'Calculando chances…'; draw();
    const sequence = ++selection;
    try {
      const result = await api('accounts/' + account.id + '/loot', { itemId: item.id });
      if (sequence !== selection) return;
      view.result = result; view.message = '';
    } catch (error) { if (sequence !== selection) return; view.message = error.message; }
    draw();
  }
  input.oninput = () => {
    closeSuggestions(); selection++; view.query = input.value;
    const query = input.value.trim(), sequence = request;
    if (query.length < 2) { showSuggestions([]); return; }
    timer = setTimeout(async () => {
      try {
        const result = await api('accounts/' + account.id + '/loot', { query });
        if (sequence === request) showSuggestions(result.items || []);
      } catch { if (sequence === request) showSuggestions([]); }
    }, 220);
  };
  input.onkeydown = event => {
    if (event.key === 'Escape') { closeSuggestions(); return; }
    if (suggestions.hidden || !options.length) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      highlight(event.key === 'ArrowDown' ? (active + 1) % options.length
        : (active <= 0 ? options.length - 1 : active - 1));
    } else if (event.key === 'Enter' && active >= 0) {
      event.preventDefault(); void selectItem(options[active]);
    }
  };
  input.onblur = closeSuggestions;
  function draw() {
    output.replaceChildren();
    if (view.message) output.append(el('p', view.message));
    if (view.result) {
      const r = view.result;
      output.append(el('h3', r.item.name), el('p', 'Formação: ' + r.heroes.join(', ') + ' · Sorte: ' + r.luck));
      const table = el('table'), header = el('tr');
      for (const title of ['Episódio / fases', 'Chance por sorteio', 'Acesso']) header.append(el('th', title));
      const thead = el('thead'); thead.append(header); table.append(thead);
      const body = el('tbody');
      for (const row of r.rows.filter(x => x.probability > 0)) {
        const tr = el('tr');
        tr.append(el('td', row.region + ' · ' + row.first + '–' + row.last),
          el('td', new Intl.NumberFormat('pt-BR', { style: 'percent', maximumFractionDigits: 4 }).format(row.probability)),
          el('td', row.unlocked ? 'Liberado' : 'Bloqueado'));
        body.append(tr);
      }
      table.append(body); output.append(table);
      if (!body.childElementCount) output.append(el('p', 'Sem chance no sorteio normal com esta formação.'));
      const recalculate = el('button', 'Recalcular com a formação atual', 'secondary');
      recalculate.type = 'button';
      recalculate.onclick = async () => {
        view.message = 'Calculando chances…'; draw();
        try {
          const response = await api('accounts/' + account.id + '/loot', { itemId: r.item.id });
          view.result = response; view.message = '';
        } catch (error) { view.message = error.message; }
        draw();
      };
      output.append(recalculate);
      output.append(el('p', 'As fases do mesmo episódio têm a mesma chance neste cálculo. Garantias, armas forçadas, bags compradas e baús podem alterar o resultado.', 'section-help'));
      return;
    }
    for (const item of view.items) {
      const pick = el('button', item.name + ' · ' + item.grade, 'secondary'); pick.type = 'button';
      pick.onclick = () => void selectItem(item);
      output.append(pick);
    }
  }
  form.onsubmit = async event => {
    event.preventDefault(); closeSuggestions(); selection++; view.query = input.value.trim(); view.result = null; view.items = [];
    view.message = 'Buscando no catálogo…'; submit.disabled = true; draw();
    try {
      const response = await api('accounts/' + account.id + '/loot', { query: view.query });
      view.items = response.items || [];
      view.message = view.items.length ? 'Selecione um item para comparar os episódios.' : 'Nenhum item encontrado.';
    } catch (error) { view.message = error.message; }
    finally { submit.disabled = false; draw(); }
  };
  panel.append(form, output); draw(); return panel;
}
const accountNav = document.querySelector('#account-nav');
function renderNavigation(accounts) {
  document.querySelector('#account-count').textContent = accounts.length;
  const signature = JSON.stringify(accounts.map(a => [a.id, a.displayName, !!a.identity?.connected, a.id === selectedId]));
  if (signature === navSignature) return;
  navSignature = signature;
  accountNav.replaceChildren();
  for (const a of accounts) {
    const item = el('button', null, 'account-link' + (a.id === selectedId ? ' selected' : ''));
    item.type = 'button';
    if (a.id === selectedId) item.setAttribute('aria-current', 'true');
    const dot = el('span', null, 'status-dot' + (a.identity?.connected ? ' online' : ''));
    const label = el('span', null, 'account-link-text');
    label.append(el('strong', a.displayName), el('small', a.identity?.connected ? 'Conectada' : 'Aguardando sessão'));
    item.append(dot, label);
    item.onclick = () => { selectedId = a.id; previous = ''; renderWorkspace(); renderNavigation(latestAccounts); };
    accountNav.append(item);
  }
}
function workspaceKey(a) {
  return JSON.stringify([a.id, a.displayName, a.source, a.browser, !!a.identity?.connected, a.identity?.nickname,
    a.identity?.tierCatalog, a.furyEnabled, a.furyMode, a.inventoryMode, a.bagsEnabled, a.bagThreshold,
    a.bestiaryEnabled, a.bestiarySamples, a.eventsEnabled, a.streamChestEnabled, a.tierEnabled, a.tierSelections, a.recoveryEnabled, activeTab]);
}
function renderWorkspace() {
  const account = latestAccounts.find(a => a.id === selectedId);
  if (!account) { list.replaceChildren(el('p', 'Adicione uma conta ou busque sessões abertas.', 'empty-state')); return; }
  const signature = workspaceKey(account);
  currentAccount = account;
  if (signature === previous) { liveBindings.forEach(update => update(account)); return; }
  // Preserve in-progress numeric edits during polling.
  if (document.querySelector('#dialog').open || document.activeElement?.matches('[data-bag-threshold], [data-bestiary-samples]')) {
    liveBindings.forEach(update => update(account)); return;
  }
  previous = signature; liveBindings = [];
  list.replaceChildren();
  const panel = el('div', null, 'workspace-panel');
  const head = el('header', null, 'workspace-head'), title = el('div');
  title.append(el('p', 'CONTA SELECIONADA', 'eyebrow'), el('h2', account.displayName),
    live(el('p'), a => a.identity?.connected ? 'Conectada como ' + a.identity.nickname : a.status || 'Aguardando sessão'));
  const badge = el('span', account.identity?.connected ? '● Conectada' : '○ Aguardando sessão',
    'connection-badge' + (account.identity?.connected ? ' connected' : ''));
  const headActions = el('div', null, 'head-actions');
  headActions.append(badge);
  const browserName = account.browser === 'edge' ? 'Edge' : 'Chrome';
  if (account.source !== 'discovered') {
    const select = el('select');
    select.setAttribute('aria-label', 'Navegador da conta');
    for (const [value, label] of [['chrome', 'Chrome'], ['edge', 'Edge']]) {
      const option = el('option', label);
      option.value = value;
      select.append(option);
    }
    select.value = account.browser || 'chrome';
    select.onchange = () => run(async () => {
      select.disabled = true;
      try { await api('accounts/' + account.id + '/update', { browser: select.value }); }
      catch (error) { select.value = account.browser || 'chrome'; throw error; }
      finally { select.disabled = false; }
    });
    headActions.append(select, button('Abrir ' + browserName, () => openBrowser(account.id), ''));
  } else {
    headActions.append(el('span', browserName, 'connection-badge'));
  }
  headActions.append(button('Histórico', () => openHistory(account)));
  headActions.append(button('Excluir conta', async () => {
    if (await ask('Excluir o cadastro de ' + account.displayName + '? Os perfis do navegador serão preservados.'))
      await api('accounts/' + account.id + '/remove', {});
  }, 'danger'));
  head.append(title, headActions); panel.append(head);
  const tabs = el('nav', null, 'workspace-tabs'); tabs.setAttribute('aria-label', 'Seções da conta');
  for (const [key, label] of [['automations', 'Automações'], ['heroes', 'Personagens'], ['loot', 'Busca de loot'], ['account', 'Gerenciar conta']]) {
    const tab = el('button', label, key === activeTab ? 'active' : '');
    tab.type = 'button'; if (key === activeTab) tab.setAttribute('aria-current', 'page');
    tab.onclick = () => { activeTab = key; previous = ''; renderWorkspace(); };
    tabs.append(tab);
  }
  panel.append(tabs);
  const content = el('div', null, 'workspace-content');
  if (activeTab === 'automations') {
    content.append(el('h3', 'Controles de automação'), el('p', 'Ative os recursos e acompanhe o estado de cada um.', 'section-help'));
    const settings = el('section', null, 'settings');
    settings.append(furySetting(account),
      bagSetting(account), bestiarySetting(account), eventSetting(account), streamChestSetting(account),
      setting(account, 'Auto tier', 'tierEnabled', a => a.tierEnabled
        ? (a.tier?.status || 'Aguardando peças selecionadas.') + ' · Tentativas: ' + (a.tier?.attempts || 0)
        : 'Selecione os espaços em Personagens.'),
      setting(account, 'Reconexão automática', 'recoveryEnabled',
        a => a.recovery || 'Tenta novamente a cada 5 minutos em manutenção.'));
    const recovery = settings.lastElementChild.querySelector('input');
    recovery.checked = account.recoveryEnabled !== false;
    content.append(settings);
    content.append(bestiaryDecisionPanel(account));
    content.append(button('Configurar espaços do auto tier', () => {
      activeTab = 'heroes'; previous = ''; renderWorkspace();
    }));
    const details = el('details', null, 'report');
    details.open = openReports.has(account.id);
    details.ontoggle = () => details.open ? openReports.add(account.id) : openReports.delete(account.id);
    let reportSignature = '';
    const updateReport = a => {
      const signature = JSON.stringify([a.bestiaryEnabled, a.bestiary?.episode, a.bestiary?.report]);
      if (signature === reportSignature) return;
      reportSignature = signature;
      details.hidden = !a.bestiaryEnabled || !a.bestiary?.report?.length;
      details.replaceChildren(el('summary', 'Medições do episódio ' + (a.bestiary?.episode ?? '—')));
      for (const row of a.bestiary?.report || []) {
        const format = n => new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 3 }).format(n);
        const kills = Object.entries(row.kills).map(([id, n]) => id + ' · média ' + format(n) +
          ' · ' + (row.killsPerSecond?.[id] == null ? 'taxa indisponível'
            : format(row.killsPerSecond[id]) + '/s')).join(' | ') || 'Sem abates registrados';
        details.append(el('p', 'Fase ' + row.phase + ' · ' + row.runs + ' passagens · média ' + row.seconds + 's'),
          el('p', 'Abates por monstro e eficiência · ' + kills));
      }
    };
    liveBindings.push(updateReport); updateReport(account); content.append(details);
  } else if (activeTab === 'heroes') {
    content.append(el('h3', 'Personagens ativos'), el('p', 'Níveis da formação em campo.', 'section-help'));
    const heroes = el('ul', null, 'heroes');
    let heroSignature = '';
    const updateHeroes = a => {
      const signature = JSON.stringify(a.identity?.characters || []);
      if (signature === heroSignature) return;
      heroSignature = signature;
      heroes.replaceChildren(...(a.identity?.characters || []).map(h => el('li', h.name + ' · Nível ' + (h.level ?? '—'))));
      if (!heroes.childElementCount) heroes.append(el('li', 'Aguardando formação'));
    };
    liveBindings.push(updateHeroes); updateHeroes(account);
    content.append(heroes, tierSetting(account));
  } else if (activeTab === 'loot') {
    content.append(lootPanel(account));
  } else {
    content.append(el('h3', 'Acesso e cadastro'), el('p', 'Navegador da conta: ' + browserName, 'section-help'));
    const actions = el('div', null, 'actions');
    if (account.source !== 'discovered') {
      content.append(el('p', `Cada navegador mantém seu próprio login. Se a Twitch recusar o login, use Login manual. Depois de entrar no Rubini, clique em Abrir ${browserName} para retomar as automações.`, 'section-help'));
      actions.append(button('Login manual', () => openBrowser(account.id, true)));
    }
    actions.append(button('Renomear', async () => {
      const name = await ask('Nome da conta', account.displayName);
      if (name !== null) await api('accounts/' + account.id + '/update', { displayName: name });
    }));
    content.append(actions);
  }
  if (account.historyError) content.append(el('p', account.historyError, 'warning'));
  panel.append(content); list.append(panel);
}
async function refresh() {
  const [accounts, discovery] = await Promise.all([api('accounts'), api('discovery')]);
  latestAccounts = accounts;
  document.querySelector('#discovery-status').textContent = discovery.status;
  if (!accounts.some(a => a.id === selectedId)) { selectedId = accounts[0]?.id ?? null; previous = ''; }
  renderNavigation(accounts);
  renderWorkspace();
}
document.querySelector('#scan').onclick = () => run(async () => {
  const scan = document.querySelector('#scan'); scan.disabled = true;
  try { await api('discovery/scan', {}); } finally { scan.disabled = false; }
});
document.querySelector('#show-create').onclick = () => { create.hidden = false; document.querySelector('#name').focus(); };
document.querySelector('#cancel-create').onclick = () => { create.hidden = true; create.reset(); };
create.onsubmit = event => {
  event.preventDefault();
  const input = document.querySelector('#name');
  void run(async () => {
    const account = await api('accounts', { displayName: input.value });
    selectedId = account.id; previous = ''; create.reset(); create.hidden = true;
  });
};
document.querySelector('#jump-terminal').onclick = () => {
  terminalOutput.closest('.terminal').scrollIntoView({ block: 'start' });
  terminalOutput.focus({ preventScroll: true });
};
void refresh().catch(showError);
setInterval(() => void refresh().catch(showError), 3000);
setInterval(() => void refreshHistory(), 3000);
void refreshTerminal();
setInterval(() => void refreshTerminal(), 3000);

