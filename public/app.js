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
const browserLabels = { chrome: 'Chrome' };
async function openBrowser(id, manual = false, browser = latestAccounts.find(account => account.id === id)?.browser) {
  const name = browserLabels[browser] || 'Chrome';
  const route = 'accounts/' + id + (manual ? '/login' : '/open');
  const result = await api(route, {});
  if (!result?.requiresRestart) return;
  const message = manual
    ? `Fechar e reabrir este perfil do ${name} para login manual? As automações ficarão pausadas até você usar Abrir ${name}.`
    : `O perfil está aberto sem conexão com o manager. Fechar e reabrir este perfil do ${name} com DevTools?`;
  if (await ask(message)) await api(route, { restart: true });
}
function setting(account, title, key, description, warning = false, compact = false) {
  const box = el('div', null, 'setting'), label = el('label'), check = el('input');
  check.type = 'checkbox'; check.checked = !!account[key];
  check.onchange = () => run(async () => {
    if (key === 'tierEnabled' && check.checked && !await ask(
      'Ativar auto tier? Cada tentativa pode gastar moedas e pó, mesmo se falhar.')) {
      check.checked = false; return;
    }
    if (key === 'bagsEnabled' && check.checked &&
        !await ask('Ativar bags? Ao juntar 20, os itens restantes elegíveis serão desmontados em pó.')) {
      check.checked = false; return;
    }
    try { await api('accounts/' + account.id + '/update', { [key]: check.checked }); }
    catch (error) { check.checked = !check.checked; throw error; }
  });
  const state = el('span', '', 'setting-state');
  live(state, a => a[key] || (key === 'recoveryEnabled' && a[key] !== false) ? 'Ativa' : 'Inativa');
  label.append(el('span', title, 'setting-title'), check, state);
  const text = el('p', typeof description === 'function' ? '' : description, warning ? 'warning' : '');
  if (typeof description === 'function') live(text, description);
  box.append(label);
  if (!compact) box.append(text);
  return box;
}
function blessingSettings(account) {
  const card = el('section', null, 'blessing-settings');
  card.append(el('h3', 'Compra de Bênçãos'));
  for (const [key, title] of [
    ['owlEnabled', 'Bênção da Coruja'],
    ['cloverEnabled', 'Bênção do Trevo'],
    ['millEnabled', 'Bênção do Moinho']
  ]) {
    card.append(setting(account, title, key, '', false, true));
  }
  return card;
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
  label.append(select);
  const controls = el('div', null, 'setting-controls');
  controls.append(label); box.append(controls);
  return box;
}
const tierHeroes = new Map(), tierOpen = new Set();
const tierHistoryDialog = document.querySelector('#tier-history-dialog');
let tierHistoryAccount = null, tierHistoryRequest = 0, tierHistorySignature = '';
async function refreshTierHistory() {
  if (!tierHistoryDialog.open || !tierHistoryAccount) return;
  const account = tierHistoryAccount, request = ++tierHistoryRequest;
  const container = document.querySelector('#tier-history-entries');
  try {
    const rows = await api('accounts/' + account.id + '/tier-history', {});
    if (request !== tierHistoryRequest || !tierHistoryDialog.open) return;
    const signature = JSON.stringify(rows);
    if (signature === tierHistorySignature) return;
    tierHistorySignature = signature;
    document.querySelector('#tier-history-summary').textContent = rows.length + ' tentativa(s) registrada(s)';
    container.replaceChildren();
    if (!rows.length) { container.append(el('p', 'Nenhuma tentativa de tier salva ainda.')); return; }
    const table = el('table', null, 'tier-history-table'), head = el('thead'), header = el('tr');
    for (const label of ['Data', 'Item', 'Personagem', 'Tier', 'Poder antes', 'Poder depois', 'Custo', 'Gasto', 'Chance', 'Resultado'])
      header.append(el('th', label));
    head.append(header); table.append(head);
    const body = el('tbody'), status = { tier_subiu: 'Sucesso', tier_falhou: 'Falhou', incerto: 'Incerto',
      recusado: 'Recusado', enviado: 'Enviado' };
    const number = value => Number.isFinite(value) ? huntNumber.format(value) : '—';
    const cost = values => {
      const parts = [];
      if (Number.isFinite(values?.moedas)) parts.push(number(values.moedas) + ' moedas');
      if (Number.isFinite(values?.po)) parts.push(number(values.po) + ' pó');
      return parts.join(' · ') || '—';
    };
    for (const row of rows) {
      const tr = el('tr');
      const cells = [new Date(row.at).toLocaleString('pt-BR'), row.itemName || 'Item #' + row.itemId,
        row.hero + ' · espaço ' + (row.slot + 1),
        number(row.tierBefore) + ' → ' + number(row.tierAfter), number(row.powerBefore), number(row.powerAfter),
        cost(row.cost), cost(row.spent), Number.isFinite(row.chance) ? number(row.chance * 100) + '%' : '—',
        (status[row.status] || row.status) + (row.reason ? ' · ' + row.reason : '')];
      for (const value of cells) tr.append(el('td', value));
      body.append(tr);
    }
    table.append(body); container.append(table);
  } catch (error) {
    if (request === tierHistoryRequest && tierHistoryDialog.open)
      container.replaceChildren(el('p', error.message, 'warning'));
  }
}
function openTierHistory(account) {
  tierHistoryAccount = account; tierHistorySignature = '';
  document.querySelector('#tier-history-title').textContent = 'Histórico de tier · ' + account.displayName;
  document.querySelector('#tier-history-summary').textContent = '';
  document.querySelector('#tier-history-entries').replaceChildren(el('p', 'Carregando…'));
  tierHistoryDialog.showModal(); void refreshTierHistory();
}
document.querySelector('#tier-history-close').onclick = () => tierHistoryDialog.close();
tierHistoryDialog.onclose = () => { tierHistoryAccount = null; tierHistoryRequest++; };
function autoTierSetting(account) {
  const box = setting(account, 'Auto tier', 'tierEnabled', a => a.tierEnabled
    ? (a.tier?.status || 'Aguardando peças selecionadas.') + ' · Tentativas: ' + (a.tier?.attempts || 0)
    : 'Selecione os espaços em Personagens.');
  const controls = el('div', null, 'setting-controls');
  controls.append(button('Configurar espaços', () => {
    activeTab = 'heroes'; previous = ''; renderWorkspace();
  }), button('Histórico de tier', () => openTierHistory(account)));
  box.append(controls);
  return box;
}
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
function openInventoryRules(account, mode) {
  const dialog = document.querySelector('#inventory-dialog');
  const draft = structuredClone(account.inventoryRules || {});
  const title = el('h2', 'Regras do inventário · ' + account.displayName);
  title.id = 'inventory-title';
  const actions = el('div', null, 'row');
  const content = el('div', null, 'inventory-content');
  const footer = el('div', null, 'row');
  const status = el('p', 'Salvamento automático');
  status.setAttribute('role', 'status');
  const close = el('button', 'Fechar', 'secondary');
  const retry = el('button', 'Tentar novamente');
  retry.hidden = true;
  close.onclick = () => dialog.close();
  retry.onclick = persist;
  dialog.oncancel = event => { if (close.disabled || !retry.hidden) event.preventDefault(); };
  dialog.onclose = () => void refresh().catch(showError);
  footer.append(status, retry, close);
  let pending = false;
  async function persist() {
    pending = true;
    if (close.disabled) return;
    close.disabled = true;
    retry.hidden = true;
    status.className = '';
    status.textContent = 'Salvando…';
    try {
      while (pending) {
        pending = false;
        await api('accounts/' + account.id + '/update', { inventoryRules: structuredClone(draft) });
      }
      status.textContent = 'Regras salvas';
      status.className = 'inventory-saved';
    } catch (err) {
      status.textContent = 'Falha ao salvar. ' + err.message;
      status.className = 'warning';
      retry.hidden = false;
    } finally {
      close.disabled = false;
      close.textContent = retry.hidden ? 'Fechar' : 'Fechar sem salvar alterações';
    }
  }
  const modes = { sell: 'Vender', dismantle: 'Desmanchar' };
  let active = mode === 'sell' ? 'sell' : 'dismantle';
  const copy = el('button', null, 'secondary inventory-copy');
  const feedback = el('p');
  feedback.setAttribute('role', 'status');
  let grades = [];
  for (const [key, label] of Object.entries(modes)) {
    const tab = el('button', label, 'secondary');
    tab.onclick = () => { active = key; render(); };
    actions.append(tab);
  }
  actions.append(copy);
  dialog.replaceChildren(title, actions, feedback, content, footer);
  function render(copied = false) {
    const verb = modes[active].toLowerCase();
    const target = active === 'sell' ? 'dismantle' : 'sell';
    const rule = draft[active] || { allow: [], deny: [], tier10: false };
    feedback.textContent = copied
      ? 'Lista copiada para ' + modes[active] + '.'
      : 'A cópia substitui a lista de proteção de ' + modes[target] + '.';
    feedback.className = copied ? 'inventory-copied' : '';
    copy.textContent = 'Copiar lista para ' + modes[target];
    copy.onclick = () => {
      draft[target] = {
        allow: [],
        deny: structuredClone(rule.deny),
        tier10: draft[target]?.tier10 ?? false
      };
      active = target;
      render(true);
      return persist();
    };
    const label = 'Não ' + verb;
    const columns = el('div', null, 'inventory-lists');
    const gradePanel = el('div', null, 'inventory-grades');
    const gradeButtons = el('div', null, 'inventory-grade-buttons');
    const gradeTitle = el('h3', label + ' · Grade escolhida ou superior');
    gradeButtons.setAttribute('role', 'group');
    gradeButtons.setAttribute('aria-label', gradeTitle.textContent);
    gradePanel.append(gradeTitle, gradeButtons);
    const rows = el('div');
    const help = el('p');
    function update() {
      copy.disabled = !rule.deny.length;
      feedback.hidden = copy.disabled;
      const enabled = rule.deny.length;
      if (enabled) draft[active] = rule;
      else delete draft[active];
      help.textContent = 'As listas de venda e desmanche reservam cópias para o Auto tier. A limpeza e a forja preservam itens travados ou acima do limite de poder. De épico para cima, guardam todos os itens com 3 slots e a cópia mais forte de cada modelo com 2 slots.';
      for (const [index, key] of Object.keys(modes).entries()) {
        const count = draft[key]?.deny.length || 0;
        const tab = actions.children[index];
        tab.textContent = modes[key] + (count ? ' (' + count + ')' : '');
        tab.setAttribute('aria-pressed', String(active === key));
      }
    }
    function gradeInfo(id) {
      return grades.find(grade => grade.id === id || grade.name.toLowerCase() === id);
    }
    function drawGrades() {
      const selected = grades.find(grade => rule.deny.some(entry => gradeInfo(entry.grade) === grade));
      gradeButtons.replaceChildren();
      if (!grades.length) {
        gradeButtons.append(el('p', 'Carregando grades…'));
        return;
      }
      for (const grade of grades) {
        const choice = el('button', grade.name, 'secondary');
        choice.style.setProperty('--grade-color', grade.color);
        choice.setAttribute('aria-pressed', String(selected === grade));
        choice.onclick = () => {
          rule.deny = rule.deny.filter(entry => !entry.grade);
          if (selected !== grade) {
            rule.allow = rule.allow.filter(entry => gradeInfo(entry.grade) !== grade);
            rule.deny.push({ grade: grade.id });
            drawLists();
          }
          update();
          drawGrades();
          return persist();
        };
        gradeButtons.append(choice);
      }
    }
    function drawLists() {
      rows.replaceChildren();
      for (const item of rule.deny) {
        if (item.grade) continue;
        const name = item.name;
        const row = el('div', null, 'inventory-item');
        const remove = el('button', 'Remover', 'secondary');
        remove.setAttribute('aria-label', 'Remover ' + name + ' de ' + label);
        remove.onclick = () => {
          rule.deny = rule.deny.filter(entry => entry !== item);
          update();
          drawLists();
          return persist();
        };
        row.append(el('span', name), remove);
        rows.append(row);
      }
    }
    function itemField() {
      const form = el('form', null, 'inventory-search');
      const input = el('input');
      input.type = 'search';
      input.placeholder = 'Nome ou ID do item';
      input.setAttribute('aria-label', label + ' · Nome ou ID do item');
      const add = el('button', 'Adicionar');
      add.type = 'submit';
      add.disabled = true;
      const results = el('div', null, 'inventory-results');
      results.setAttribute('aria-live', 'polite');
      form.append(input, add, results);
      let timer, request = 0, selected;
      function choose(item) {
        selected = item;
        input.value = item.name;
        results.replaceChildren();
        input.focus();
      }
      async function lookup(submit) {
        clearTimeout(timer);
        const query = input.value.trim(), sequence = ++request;
        try {
          const { items } = await api('accounts/' + account.id + '/loot', { query });
          if (sequence !== request || !input.isConnected) return;
          results.replaceChildren();
          const exact = items.filter(item => [item.id, item.name].some(value =>
            String(value).toLowerCase() === query.toLowerCase()));
          const match = exact.length === 1 ? exact[0] : items.length === 1 ? items[0] : null;
          if (submit && match) return addItem(match);
          if (!items.length) results.append(el('p', 'Nenhum item encontrado.'));
          else if (submit) results.append(el('p', 'Escolha um item da lista.'));
          for (const item of items) {
            const choice = el('button', [item.name, item.grade, item.id].filter(Boolean).join(' · '), 'secondary');
            choice.type = 'button';
            choice.onclick = () => choose(item);
            results.append(choice);
          }
        } catch (err) {
          if (sequence === request) results.replaceChildren(el('p', err.message));
        }
      }
      function addItem({ id, name }) {
        if (rule.deny.some(entry => entry.id === id)) {
          results.replaceChildren(el('p', 'Este item já está na lista.'));
          return;
        }
        rule.allow = rule.allow.filter(entry => entry.id !== id);
        rule.deny.push({ id, name });
        update();
        drawLists();
        input.value = '';
        input.oninput();
        input.focus();
        return persist();
      }
      input.oninput = () => {
        clearTimeout(timer);
        request++;
        selected = null;
        results.replaceChildren();
        add.disabled = input.value.trim().length < 2;
        if (!add.disabled) timer = setTimeout(() => lookup(false), 220);
      };
      form.onsubmit = event => {
        event.preventDefault();
        if (add.disabled) return;
        return selected ? addItem(selected) : lookup(true);
      };
      return form;
    }
    const section = el('section');
    section.append(el('h3', label), rows, itemField());
    columns.append(section);
    update();
    drawLists();
    drawGrades();
    content.replaceChildren(help, gradePanel, columns);
    refreshGrades = () => { drawGrades(); drawLists(); };
  }
  let refreshGrades;
  render();
  dialog.showModal();
  return api('accounts/' + account.id + '/loot', { grades: true }).then(result => {
    grades = result.grades;
    refreshGrades();
  }).catch(err => {
    status.textContent = err.message;
    status.className = 'warning';
  });
}
function bagSetting(account) {
  const mode = account.inventoryMode ?? (account.bagsEnabled ? 'dismantle' : 'off');
  const box = el('div', null, 'setting');
  const modeLabel = el('label', null, 'inventory-field'), select = el('select');
  modeLabel.append(el('span', 'Modo de inventário'));
  select.dataset.inventoryMode = '';
  for (const [value, text] of [['off', 'Desativada'], ['dismantle', 'Desmanchar'], ['sell', 'Vender']]) {
    const option = el('option', text); option.value = value; select.append(option);
  }
  select.value = mode;
  select.onblur = () => void refresh().catch(showError);
  select.onchange = () => run(async () => {
    const selected = select.value;
    if (selected !== 'off' && !await ask(selected === 'sell'
      ? 'Ativar venda automática de itens de Tier 0 fora da lista de proteção e sem trava?'
      : 'Ativar desmanche automático de itens de Tier 0 fora da lista de proteção e sem trava?')) {
      select.value = mode; return;
    }
    try { await api('accounts/' + account.id + '/update', { inventoryMode: selected }); }
    catch (error) { select.value = mode; throw error; }
  });
  modeLabel.append(select);
  const heading = el('div', null, 'setting-heading');
  heading.append(el('span', 'Ação do inventário', 'setting-title'),
    el('span', mode === 'off' ? 'Inativa' : 'Ativa', 'setting-state'));
  box.append(heading, live(el('p'), a => mode === 'off' ? 'Venda e desmanche desativados.'
    : a.bags?.status || 'Processa peças de Tier 0 fora da lista de proteção e sem trava.'));
  const metrics = el('div', null, 'inventory-metrics');
  for (const [caption, key] of [['Protegidos pelo poder', 'powerProtected'], ['Elegíveis', 'eligible']]) {
    const metric = el('div', null, 'inventory-metric');
    metric.append(el('span', caption), live(el('strong'), a => a.bags?.[key] ?? '—'));
    metrics.append(metric);
  }
  box.append(metrics);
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
  label.className = 'inventory-field';
  const bagValue = el('span', null, 'inventory-field-value');
  bagValue.append(input, el('span', 'bags'));
  label.append(el('span', 'Abrir ao acumular'), bagValue);
  const fillLabel = el('label', null, 'threshold-label'), fill = el('input');
  fill.type = 'number'; fill.min = '1'; fill.max = '100'; fill.step = '1';
  fill.value = account.bagFillPercent ?? 50; fill.dataset.bagFillPercent = '';
  fill.onchange = () => {
    const value = fill.valueAsNumber;
    if (!fill.checkValidity() || !Number.isSafeInteger(value)) {
      fill.reportValidity(); fill.value = account.bagFillPercent ?? 50; return;
    }
    void run(() => api('accounts/' + account.id + '/update', { bagFillPercent: value }));
  };
  fill.onblur = () => void refresh().catch(showError);
  fillLabel.className = 'inventory-field';
  const fillValue = el('span', null, 'inventory-field-value');
  fillValue.append(fill, el('span', '% da bolsa'));
  fillLabel.append(el('span', 'Vender/desmanchar ao preencher'), fillValue);
  const powerLabel = el('label', null, 'threshold-label'), power = el('input');
  power.type = 'number'; power.min = '0'; power.max = String(Number.MAX_SAFE_INTEGER); power.step = '1';
  power.dataset.bagPowerLimit = '';
  power.value = account.bagPowerLimit ?? '';
  power.placeholder = 'Sem limite';
  power.onchange = () => {
    if (!power.checkValidity()) {
      power.reportValidity();
      power.value = account.bagPowerLimit ?? '';
      return;
    }
    const bagPowerLimit = power.value === '' ? null : power.valueAsNumber;
    void run(async () => {
      try { await api('accounts/' + account.id + '/update', { bagPowerLimit }); }
      catch (error) { power.value = account.bagPowerLimit ?? ''; throw error; }
    });
  };
  power.onblur = () => void refresh().catch(showError);
  powerLabel.className = 'inventory-field';
  powerLabel.append(el('span', 'Proteger itens com poder acima de'), power);
  const rules = el('button', 'Regras do inventário', 'secondary inventory-rules');
  rules.onclick = () => openInventoryRules(account, mode);
  const configure = el('button', 'Configurar inventário', 'secondary');
  configure.onclick = () => {
    const dialog = document.querySelector('#inventory-settings');
    const title = el('h2', 'Configurar inventário');
    title.id = 'inventory-settings-title';
    const header = el('header', null, 'inventory-settings-header');
    header.append(el('span', 'INVENTÁRIO', 'eyebrow'), title,
      el('p', 'Defina quando abrir bolsas e quais itens proteger.'));
    const action = el('section', null, 'inventory-settings-section');
    action.append(el('h3', 'Automação'), modeLabel, label, fillLabel);
    const protection = el('section', null, 'inventory-settings-section');
    protection.append(el('h3', 'Proteção de itens'), powerLabel,
      el('p', 'Deixe o poder em branco para desativar este filtro.'), rules);
    rules.onclick = () => { dialog.close(); openInventoryRules(account, select.value); };
    const footer = el('footer', null, 'inventory-settings-footer');
    const close = el('button', 'Concluir');
    close.onclick = () => dialog.close();
    footer.append(el('span', 'As alterações são salvas automaticamente.'), close);
    dialog.replaceChildren(header, action, protection, footer);
    dialog.onclose = () => void refresh().catch(showError);
    dialog.showModal();
  };
  box.append(configure);
  return box;
}
function eventSetting(account) {
  const number = n => new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 2 }).format(n || 0);
  const box = setting(account, 'Coletar eventos automaticamente', 'eventsEnabled',
    a => a.eventsEnabled ? a.eventos?.status || 'Aguardando eventos.'
      : 'Coleta baús, goblins, dust e shrines durante a fase.');
  box.append(live(el('p', '', 'metric-line event-metrics'), a => {
    const t = a.eventTotals || {};
    return ['Coletados ' + number(t.collected), 'Moedas ' + number(t.moedas),
      'Pó ' + number(t.po), 'Itens ' + number(t.items),
      ...Object.entries(t.boosts || {}).map(([m, s]) => 'Bônus ×' + m + ' ' + number(s) + ' s'),
      ...(t.unconfirmed ? ['Créditos sem detalhes ' + number(t.unconfirmed)] : [])].join('\n');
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
function phaseLabel(phase, perEpisode = 10, position) {
  if (phase == null) return '—';
  const episode = position?.episode ?? Math.ceil(phase / perEpisode);
  const stage = position?.stage ?? (phase - 1) % perEpisode + 1;
  return 'Episódio ' + episode + ' · Fase ' + stage;
}
const huntUnits = { exp: 'XP/min', gold: 'moedas/min', bag: 'bags/min' };
const huntLabels = { exp: 'Hunt por XP', gold: 'Hunt por Gold', bag: 'Hunt por Bag', bestiary: 'Por Bestiário', upgrade: 'Por Melhoria', chests: 'Baús X-10' };
const huntNumber = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 3 });

function improvementText(counter) {
  if (counter.consumed) return 'Melhoria recebida · Aguardando reinício do contador';
  if (counter.remaining === 1 && counter.available === false)
    return 'Limite atingido · Garantia indisponível com a equipe atual';
  if (counter.remaining === 1 && counter.available === undefined) return 'Limite atingido · Aguardando confirmação da garantia';
  return counter.remaining === 1 ? 'Falta 1 bag' : 'Faltam ' + counter.remaining + ' bags';
}
const huntWhole = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 0 });
function huntIndicator() {
  const panel = el('section', null, 'account-analyzer');
  panel.append(el('h3', 'Hunt Analyzer'), live(el('p', '', 'analyzer-phase'), a => {
    const h = a.identity?.hunts;
    return h ? phaseLabel(h.current, a.identity.perEpisode) + ' · ' +
      Math.floor(h.session?.seconds ?? h.seconds ?? 0) + ' s' : 'Aguardando jogo';
  }));
  const grid = el('div', null, 'account-analyzer-grid');
  grid.append(el('span', 'Métrica'), el('span', 'Instantâneo'), el('span', 'Média da sessão'));
  for (const [mode, unit] of Object.entries(huntUnits)) {
    grid.append(el('span', mode === 'exp' ? 'XP' : mode === 'gold' ? 'Gold' : 'Bags'));
    for (const kind of ['instant', 'average']) {
      grid.append(live(el('strong'), a => {
        const h = a.identity?.hunts;
        const value = h?.session?.[kind]?.[mode] ?? (kind === 'instant' ? h?.[mode]?.instantRate : h?.[mode]?.measuredRate);
        return Number.isFinite(value) ? huntNumber.format(value) : '—';
      }));
    }
  }
  panel.append(grid);
  const improvement = live(el('p', null, 'owl-status'), a => {
    const counter = a.identity?.improvement;
    if (!counter) return '';
    const count = improvementText(counter);
    return 'Contador de melhoria · ' + count + (counter.easy ? ' · Fase fácil pode não avançar o contador' : '');
  });
  panel.append(improvement);
  for (const [key, name] of [['owl', 'Coruja'], ['clover', 'Trevo'], ['mill', 'Moinho']]) {
    panel.append(live(el('p', null, 'owl-status'), a => {
      const blessing = a.identity?.[key];
      if (!blessing) return '';
      const minutes = Math.ceil(blessing.seconds / 60);
      const remaining = minutes > 0 ? Math.floor(minutes / 60) + 'h ' + minutes % 60 + 'min' : 'Inativa';
      const enabled = a[key + 'Enabled'];
      const status = !enabled ? 'Compra automática desativada'
        : 'Compra automática de 1h ao expirar';
      return (key === 'owl' ? 'Bênção da ' : 'Bênção do ') + name + ' · ' + remaining + ' · ' + status;
    }));
  }
  return panel;
}

function huntSuggestions(mode) {
  const section = el('section', null, 'hunt-suggestions');
  section.append(el('h3', 'Sugestões · ' + huntLabels[mode]));
  for (let rank = 0; rank < 3; rank++) {
    section.append(live(el('p'), a => {
      const best = a.identity?.hunts?.[mode];
      const item = best?.top?.[rank] ?? (rank === 0 && best?.phase ? best : null);
      return item ? (rank + 1) + 'º · ' + phaseLabel(item.phase, a.identity.perEpisode) +
        ' · ' + huntNumber.format(item.rate) + ' ' + huntUnits[mode] : '';
    }));
  }
  return section;
}

const pendingFarmSettings = new Map();
function keepHuntBuildSetting(account) {
  const label = el('label', null, 'hunt-keep-build');
  const check = el('input');
  check.type = 'checkbox';
  check.checked = (currentAccount?.id === account.id ? currentAccount : account).huntKeepBuild === true;
  let pending = false;
  liveBindings.push(a => {
    if (a.id === account.id && !pending) check.checked = a.huntKeepBuild === true;
  });
  check.onchange = async () => {
    const enabled = check.checked;
    pending = true;
    check.disabled = true;
    try { await api('accounts/' + account.id + '/update', { huntKeepBuild: enabled }); }
    catch (error) { check.checked = !enabled; showError(error); }
    finally { pending = false; check.disabled = false; }
    await refresh().catch(showError);
  };
  label.append(check, el('span', 'Não alterar a build enquanto a Hunt estiver ativa'));
  return label;
}
const selectedHuntTabs = new Map();
function farmImprovementSetting(account) {
  const card = el('div', null, 'setting farm-improvement');
  const choices = el('div', null, 'farm-phase-choices');
  choices.setAttribute('role', 'group');
  choices.setAttribute('aria-label', 'Fase para melhoria durante o farm');
  const checks = new Map();
  let saved = { farmImprovement: account.farmImprovement === true, clearPhase: account.clearPhase ?? 'latest' };
  let revision = 0;
  for (const [value, title] of [['latest', 'Fase mais alta liberada'], ['won', 'Fase mais alta vencida']]) {
    const label = el('label');
    const input = el('input');
    input.type = 'checkbox';
    input.checked = account.farmImprovement === true && (account.clearPhase ?? 'latest') === value;
    checks.set(value, input);
    label.append(input, el('span', title));
    choices.append(label);
    input.onchange = () => {
      const enabled = input.checked;
      for (const [key, check] of checks) {
        check.checked = enabled && key === value;
      }
      const change = { farmImprovement: enabled, clearPhase: value };
      const version = ++revision;
      const previousWrite = pendingFarmSettings.get(account.id) ?? Promise.resolve();
      const write = previousWrite.then(async () => {
        try {
          await api('accounts/' + account.id + '/update', change);
          saved = change;
        } catch (error) {
          if (version === revision) {
            for (const [key, check] of checks)
              check.checked = saved.farmImprovement && saved.clearPhase === key;
          }
          showError(error);
        }
      }).finally(async () => {
        if (pendingFarmSettings.get(account.id) === write) {
          pendingFarmSettings.delete(account.id);
          await refresh().catch(showError);
        }
      });
      pendingFarmSettings.set(account.id, write);
      return write;
    };
  }
  card.append(choices, el('p', 'Marque uma fase para buscar a bag de melhoria com Sustain. A compra de bênçãos é independente do farm.'));
  return card;
}

function huntPanel(account) {
  const panel = el('section', null, 'hunt-panel');
  const mode = account.huntMode || 'off';
  const options = el('div', null, 'hunt-options');
  const details = el('div', null, 'hunt-details');
  const status = live(el('p'), a => {
    if (a.huntMode === 'upgrade') return 'Por Melhoria · ' +
      (a.identity?.connected && a.hunt?.status || 'Aguardando conexão com o jogo.');
    if (a.huntMode === 'bestiary') return 'Por Bestiário ativo · ' + (a.bestiary?.status || 'Aguardando combate.');
    if (a.huntMode === 'chests') return 'Baús X-10 · ' + (a.hunt?.status || 'Aguardando conexão com o jogo.');
    if (!huntUnits[a.huntMode]) return 'Hunt automática desativada.';
    const hunt = a.hunt;
    const label = huntLabels[a.huntMode] + ' ativo · ';
    if (a.identity?.connected && a.farmImprovementRuntime?.status) return label + a.farmImprovementRuntime.status;
    if (!a.identity?.connected || !hunt?.nextAt) return label + (hunt?.status || 'Aguardando combate.');
    const minutes = Math.max(0, Math.ceil((hunt.nextAt - Date.now()) / 60000));
    return label + phaseLabel(hunt.phase, hunt.perEpisode) + ' · ' + huntNumber.format(hunt.rate) +
      ' ' + huntUnits[a.huntMode] + ' na última avaliação · ' + (minutes ? 'Próxima avaliação em ' + minutes + ' min' : 'Reavaliando…');
  });
  const changeMode = next => api('accounts/' + account.id + '/update', { huntMode: next });
  const buttons = new Map();
  function show(selected) {
    selectedHuntTabs.set(account.id, selected);
    for (const [key, choice] of buttons) choice.setAttribute('aria-pressed', String(key === selected));
    details.replaceChildren();
    if (selected === 'upgrade') {
      details.append(keepHuntBuildSetting(account), upgradeSetting(account));
      return;
    }
    if (selected === 'chests') {
      details.append(el('p', 'Percorre as últimas fases dos episódios liberados com baú de boss disponível. ' +
        'Esgota as cargas disponíveis e volta à fase de origem enquanto aguarda novas cargas.'));
    } else if (selected === 'bestiary') {
      details.append(el('p', 'Prioriza a fase liberada com mais espécies pendentes e fica nela até concluir o bestiário de todas elas.'));
    } else {
      details.append(el('p', 'Ao ativar, escolhe a fase com maior rendimento conservador em ' + huntUnits[selected] +
        ' e reavalia a cada minuto ou quando o Berserk ou o ciclo da Fúria mudar.'));
      details.append(huntSuggestions(selected));
      if (selected === 'exp' || selected === 'gold') {
        details.append(keepHuntBuildSetting(account), farmImprovementSetting(account));
      }
    }
    if (mode !== selected) {
      details.append(el('p', 'Ao ativar, o manager assume a troca de fases e desliga o avanço automático do jogo.'),
        button('Ativar ' + buttons.get(selected).textContent, () => changeMode(selected), ''));
    }
  }
  for (const [key, label] of Object.entries(huntLabels)) {
    const choice = el('button', label, 'secondary');
    choice.type = 'button';
    choice.onclick = () => show(key);
    buttons.set(key, choice);
    options.append(choice);
  }
  panel.append(el('h3', 'Hunt'), options, status);
  if (mode !== 'off') panel.append(button('Desativar hunt', () => changeMode('off')));
  panel.append(details);
  const selected = selectedHuntTabs.get(account.id);
  show(buttons.has(selected) ? selected : mode === 'off' ? 'exp' : mode);
  return panel;
}
function upgradeSetting(account) {
  const form = el('form', null, 'upgrade-setting');
  const items = el('datalist');
  items.id = 'upgrade-equipment';
  let signature;
  const updateItems = a => {
    const equipment = a.identity?.equipment || [];
    const locked = a.identity?.locked || [];
    const next = JSON.stringify([equipment, locked]);
    if (next === signature) return;
    signature = next;
    const byName = new Map(equipment.map(item => [item.name, item]));
    for (const item of locked) byName.set(item.name, { ...byName.get(item.name), ...item, locked: true });
    items.replaceChildren(...Array.from(byName.values(), item => {
      const option = el('option');
      option.value = item.name;
      option.label = item.locked
        ? [item.family, 'Travado', item.hero, item.power + ' de poder'].filter(Boolean).join(' · ')
        : item.family;
      return option;
    }));
  };
  updateItems(account);
  liveBindings.push(a => { if (form.isConnected) updateItems(a); });
  const field = (key, title, example) => {
    const label = el('label', title), input = el('input');
    input.type = 'text';
    input.required = true;
    input.maxLength = 120;
    input.placeholder = example;
    input.value = account.upgrade?.[key] || '';
    input.setAttribute('list', items.id);
    input.dataset.upgradeItem = key;
    label.append(input);
    form.append(label);
    return input;
  };
  const food = field('food', 'Nome do item food', 'Wand of Defiance');
  const target = field('target', 'Nome do item a melhorar', 'Cobra Wand');
  const phases = el('datalist');
  phases.id = 'upgrade-phases';
  const phaseField = (key, title, fallback) => {
    const label = el('label', title), input = el('input');
    input.type = 'text';
    input.value = account.upgrade?.[key] || '';
    input.placeholder = fallback;
    input.pattern = '[1-9]\\d{0,5}-[1-9]\\d{0,5}';
    input.maxLength = 13;
    input.dataset.upgradeItem = key;
    input.setAttribute('list', phases.id);
    label.append(input);
    form.append(label);
    return input;
  };
  let powerIdentity = account.identity || {};
  const powerLabels = [];
  function automaticPhase(input, key, value, text) {
    const label = el('label', null, 'upgrade-auto');
    const check = el('input');
    check.type = 'checkbox';
    check.checked = account.upgrade?.[key] === value;
    if (check.checked) input.value = '';
    input.disabled = check.checked;
    const power = el('small', '', 'upgrade-power');
    const refresh = () => {
      const per = powerIdentity.perEpisode;
      const chosen = input.value.trim() || (key === 'farmPhase' ? '7-5' : '');
      const parts = chosen.split('-').map(Number);
      const number = check.checked ? (key === 'farmPhase' ? powerIdentity.hunts?.gold?.phase : powerIdentity.maximum) :
        key === 'phase' && !chosen ? powerIdentity.maximum : per && parts.length === 2 ? (parts[0] - 1) * per + parts[1] : null;
      const data = powerIdentity.upgradePower?.[number - 1];
      const name = number && per ? Math.ceil(number / per) + '-' + ((number - 1) % per + 1) : null;
      power.textContent = data ? ' · ' + name + ' · Máx. ' + data.label + ' de poder · Referência da garantia ' + data.guaranteeLabel : ' · Poder indisponível';
      return { number, data, name };
    };
    powerLabels.push(refresh);
    check.onchange = () => { input.disabled = check.checked; refresh(); };
    input.oninput = refresh;
    label.append(check, el('span', text), power);
    refresh();
    form.append(label);
    return check;
  }
  const farmPhase = phaseField('farmPhase', 'Fase de farm das bags (opcional)', '7-5');
  const gold = automaticPhase(farmPhase, 'farmPhase', 'gold', 'Fase que dá mais gold');
  const phase = phaseField('phase', 'Fase de destino da melhoria (opcional)', 'Última fase liberada');
  const latest = automaticPhase(phase, 'phase', 'latest', 'A última liberada');
  let lastMaximum, lastPer;
  const updatePhases = a => {
    const { maximum, perEpisode } = a.identity || {};
    if (lastMaximum === maximum && lastPer === perEpisode) return;
    lastMaximum = maximum;
    lastPer = perEpisode;
    phases.replaceChildren();
    if (!maximum || !perEpisode) return;
    for (let n = maximum; n >= 1; n--) {
      const option = el('option');
      option.value = Math.ceil(n / perEpisode) + '-' + ((n - 1) % perEpisode + 1);
      phases.append(option);
    }
  };
  updatePhases(account);
  liveBindings.push(a => { if (form.isConnected) { powerIdentity = a.identity || {}; updatePhases(a); powerLabels.forEach(refresh => refresh()); } });
  form.append(phases, el('p', 'O farm por gold reavalia a melhor fase a cada minuto. ' +
    'Use o formato 8-3 para fases fixas. Com os campos vazios, o farm acontece na 7-5 e a melhoria na última fase liberada.'));
  const active = account.huntMode === 'upgrade';
  const submit = el('button', active ? 'Salvar alterações' : 'Ativar Por Melhoria');
  submit.type = 'submit';
  form.append(items, el('p', 'Trave no jogo uma cópia sem tier de cada item. ' +
    'Para usar a mesma peça nas duas fases, repita o nome nos dois campos. ' +
    'Se usar peças diferentes, escolha itens da mesma família que o mesmo personagem possa equipar. ' +
    'Quando faltar uma bag, o manager vai à fase de destino e equipa o item a melhorar. ' +
    'Após a melhoria, volta ao farm. O avanço automático é desligado. ' +
    'Com o inventário automático ativo, a limpeza dos itens elegíveis ocorre no percentual configurado no inventário.'), submit);
  form.onsubmit = async event => {
    event.preventDefault();
    submit.disabled = true;
    try {
      const upgrade = { food: food.value.trim(), target: target.value.trim() };
      if (gold.checked) upgrade.farmPhase = 'gold';
      else if (farmPhase.value.trim()) upgrade.farmPhase = farmPhase.value.trim();
      if (latest.checked) upgrade.phase = 'latest';
      else if (phase.value.trim()) upgrade.phase = phase.value.trim();
      const limits = powerLabels.map(refresh => refresh()).filter(entry => entry.data);
      const names = [upgrade.food, upgrade.target];
      const above = (powerIdentity.locked || []).filter(item => names.some(name =>
        name.toLowerCase() === item.name.toLowerCase()) &&
        limits.some(entry => item.strength > entry.data.guarantee));
      if (above.length && !await ask('O equipamento informado pode impedir a garantia em uma das fases. ' +
          'Se houver outra peça na bolsa que mantenha a garantia, o manager poderá equipá-la temporariamente. Salvar mesmo assim?')) return;
      await run(() => api('accounts/' + account.id + '/update', { huntMode: 'upgrade', upgrade }));
    } finally { submit.disabled = false; }
  };
  return form;
}
function bestiaryDecisionPanel(account) {
  const panel = el('section', null, 'decision-panel');
  let signature = '';
  const number = n => new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 3 }).format(n || 0);
  const update = a => {
    const d = a.bestiary?.decision;
    const per = a.bestiary?.perEpisode;
    const next = JSON.stringify([a.huntMode, per, d]);
    if (next === signature) return;
    signature = next; panel.hidden = a.huntMode !== 'bestiary' || !d;
    if (!d) { panel.replaceChildren(); return; }
    panel.replaceChildren(el('h3', 'Decisão do bestiário'), el('p', d.reason || 'Aguardando dados.'),
      el('p', 'Atual · ' + phaseLabel(d.current, per) + ' | Destino · ' + phaseLabel(d.target, per), 'decision-target'));
    if (d.xpRates) {
      const rates = el('div', null, 'sample-grid');
      for (const [phase, xp] of Object.entries(d.xpRates))
        rates.append(el('span', phaseLabel(phase, per) + ' · ' + number(xp) + ' XP/min',
          'sample-chip' + (Number(phase) === d.target ? ' complete' : '')));
      panel.append(rates);
    }
    if (d.candidates?.length) {
      const phases = el('div', null, 'sample-grid');
      for (const row of d.candidates)
        phases.append(el('span', phaseLabel(row.phase, per) + ' · ' + row.monsters.join(', '),
          'sample-chip' + (row.phase === d.target ? ' complete' : '')));
      panel.append(phases);
    }
  };
  liveBindings.push(update); update(account); return panel;
}
let previous = '';
const historyDialog = document.querySelector('#history-dialog');
const historyFilter = document.querySelector('#history-filter');
const historyPhase = document.querySelector('#history-phase');
const historyEntries = document.querySelector('#history-entries');
const actionLabels = {
  legacy: 'Legacy Board', skills: 'Build de habilidades', phase_change: 'Troca de fase',
  raid: 'Entrada na raid', fury: 'Fury', tier: 'Auto tier', event: 'Coleta de evento', stream_chest: 'Stream Chest', waiting_chest: 'Baú de espera', live_word: 'Palavra da live', recovery: 'Reconexão',
  bestiary_lock: 'Bloqueio do avanço automático', bestiary_phase: 'Troca de fase do bestiário',
  hunt_exp: 'Hunt por EXP', hunt_gold: 'Hunt por Gold', hunt_bag: 'Hunt por Bag',
  hunt_upgrade: 'Hunt por Melhoria',
  hunt_chests: 'Hunt de baús X-10',
  farm_return: 'Volta ao farm',
  spending_check: 'Confirmação de compra',
  owl: 'Bênção da Coruja',
  clover: 'Bênção do Trevo',
  mill: 'Bênção do Moinho',
  bags_improvement: 'Contador de melhoria', bags_drop: 'Queda de bag',
  legendary_drop: 'DROP LEGENDARY OU SUPERIOR',
  lucky_stone_drop: 'DROP LUCKY STONE',
  bags_reveal: 'Itens da bag garantida',
  bags_open: 'Abertura de bags', bags_skip: 'Pular animação', bags_equip: 'Equipar recomendados', bags_keep: 'Guardar itens',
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
const terminalPanel = document.querySelector('.terminal');
let terminalSignature = '', terminalBusy = false, terminalPending = false;
function scrollTerminalToEnd() {
  if (terminalFollow.checked) terminalOutput.scrollTop = terminalOutput.scrollHeight;
}
function actionDetails(row) {
  const d = row.details || {}, parts = [];
  const buildLabels = { sustain: 'Sustain', 'hunt-hybrid': 'Personalizar por fase', 'hunt-damage': 'Hunt Dano', 'hunt-defense': 'Hunt Defesa',
    'boss-damage': 'Boss Dano', 'boss-defense': 'Boss Defesa' };
  if (d.build) parts.push(buildLabels[d.build] || d.build);
  if (row.action === 'settings' && d.values) {
    const v = d.values;
    if (v.huntMode != null) parts.push('Hunt · ' + (huntLabels[v.huntMode] || (v.huntMode === 'off' ? 'Desativada' : v.huntMode)));
    if (v.farmImprovement != null) parts.push('Farm de melhoria · ' + (v.farmImprovement ? 'Ativado' : 'Desativado'));
    if (v.clearPhase != null) parts.push('Fase · ' + (v.clearPhase === 'won' ? 'Mais alta vencida' : 'Mais alta liberada'));
  }
  if (row.action === 'legendary_drop' || row.action === 'lucky_stone_drop') {
    if (d.phase != null) parts.push(phaseLabel(d.phase, d.perEpisode));
    if (d.monster != null) parts.push('Monstro · ' + d.monster);
    if (d.source != null) parts.push('Origem · ' + d.source);
    if (d.bagType != null) parts.push('Tipo de bag · ' + d.bagType);
    if (d.bagId != null) parts.push('Bag #' + d.bagId);
    if (Array.isArray(d.items)) parts.push(d.items.map(item => typeof item === 'string'
      ? item : item.name + ' (' + item.grade + ')' +
        (Number.isFinite(item.power) ? ' · Poder ' + (item.powerLabel || huntNumber.format(item.power)) : '')).join(', '));
    return parts;
  }
  if (row.action === 'live_word') {
    if (d.text) parts.push('Palavra · ' + d.text);
    if (Number.isFinite(d.confidence)) parts.push('Confiança OCR · ' + d.confidence + '%');
    if (Number.isFinite(d.elapsed)) parts.push('Envio em ' + d.elapsed + ' ms');
    if (row.status === 'ok' && Number.isFinite(d.points)) parts.push('+' + d.points + ' pontos');
    if (d.reason) parts.push(d.reason);
    return parts;
  }
  if (d.phase != null) parts.push(phaseLabel(d.phase, d.perEpisode, d));
  if (row.action === 'bags_improvement') {
    parts.push(improvementText(d));
    if (!d.consumed && Number.isSafeInteger(d.count)) parts.push(d.count + ' bags sem melhoria');
  }
  if (row.action === 'bags_drop' && d.bagId != null) parts.push('Bag #' + d.bagId);
  if (row.action === 'bags_reveal' && d.bagId != null) parts.push('Bag #' + d.bagId);
  if (['bags_drop', 'bags_reveal'].includes(row.action) && Array.isArray(d.items) && d.items.length) {
    const items = d.items.map(item => {
      if (typeof item === 'string') return item;
      const details = [item.name];
      if (Number.isFinite(item.power)) details.push(huntNumber.format(item.power) + ' de poder');
      if (Number.isSafeInteger(item.slots)) details.push(item.slots + (item.slots === 1 ? ' slot' : ' slots'));
      return details.join(' · ');
    });
    parts.push('Itens · ' + items.join(', '));
  }
  if (d.hero) parts.push(d.hero + (d.slot != null ? ' · Espaço ' + (d.slot + 1) : ''));
  if (d.tier != null) parts.push('Tier anterior ' + d.tier);
  if (d.points != null) parts.push(d.points + ' pontos');
  if (d.moedas != null) parts.push(huntNumber.format(d.moedas) + ' moedas');
  for (const [field, label] of [['spent', 'Gasto'], ['balance', 'Saldo']]) {
    const values = d[field];
    if (!values) continue;
    const amounts = [['moedas', 'moedas'], ['po', 'pó']]
      .filter(([key]) => Number.isFinite(values[key]))
      .map(([key, unit]) => huntNumber.format(values[key]) + ' ' + unit);
    if (amounts.length) parts.push(label + ': ' + amounts.join(' e '));
  }
  if (d.saved > 0) parts.push(huntNumber.format(d.saved) + ' gold poupados');
  if (d.seconds != null) parts.push(Math.ceil(d.seconds / 60) + ' min restantes');
  if (d.type) parts.push(d.type);
  if (d.method) parts.push(d.method);
  const fields = d.fields?.filter(key => !d.values || !(key in d.values));
  if (fields?.length) parts.push(fields.join(', '));
  if (d.reason) parts.push(d.reason);
  return parts;
}
function terminalLine(row) {
  const time = new Date(row.at).toLocaleString('pt-BR');
  const prefix = '[' + time + '] [' + row.account + '] ';
  if (row.type === 'clear') return prefix + 'CLEAR · ' + phaseLabel(row.phase, row.perEpisode, row) +
    ' · ' + phaseDuration(row.durationSeconds) +
    (Number.isFinite(row.details?.balance?.moedas) ? ' · Saldo: ' + huntNumber.format(row.details.balance.moedas) + ' moedas' : '');
  const parts = actionDetails(row);
  const status = row.action === 'live_word' && row.status === 'ok' ? 'Acerto confirmado'
    : row.action === 'live_word' && row.status === 'identificada' ? 'Palavra identificada' : row.status;
  return prefix + 'MANAGER · ' + (actionLabels[row.action] || row.action) + ' · ' + status +
    (parts.length ? ' · ' + parts.join(' · ') : '');
}
async function refreshTerminal() {
  if (terminalBusy) { terminalPending = true; return; }
  terminalBusy = true;
  try {
    const rows = await api('history/live');
    const signature = JSON.stringify(rows);
    if (signature === terminalSignature) return;
    terminalSignature = signature;
    const scroll = terminalOutput.scrollTop;
    const anchor = !terminalFollow.checked && Array.from(terminalOutput.children).find(line =>
      line.offsetTop + line.offsetHeight > scroll);
    const offset = anchor?.offsetTop;
    const lines = rows.map(row => {
      const line = el('div', terminalLine(row),
        'terminal-line ' + (['legendary_drop', 'lucky_stone_drop'].includes(row.action) ? 'terminal-legendary' :
          row.type === 'clear' ? 'terminal-clear' : 'terminal-action'));
      line.dataset.entry = row.accountId + ':' + row.id;
      return line;
    });
    terminalOutput.replaceChildren(...lines);
    if (!rows.length) terminalOutput.append(el('p', 'Aguardando clears e ações do manager…'));
    if (terminalFollow.checked) scrollTerminalToEnd();
    else {
      const sameLine = anchor && lines.find(line => line.dataset.entry === anchor.dataset.entry);
      terminalOutput.scrollTop = sameLine ? scroll + sameLine.offsetTop - offset : scroll;
    }
  } catch (error) {
    terminalSignature = '';
    terminalOutput.replaceChildren(el('p', 'Falha ao carregar o terminal · ' + error.message));
  } finally {
    terminalBusy = false;
    if (terminalPending) {
      terminalPending = false;
      void refreshTerminal();
    }
  }
}
terminalOutput.onscroll = () => {
  if (!terminalOutput.clientHeight) return;
  const remaining = terminalOutput.scrollHeight - terminalOutput.clientHeight - terminalOutput.scrollTop;
  terminalFollow.checked = remaining <= 2;
};
terminalFollow.onchange = scrollTerminalToEnd;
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
      const option = el('option', phaseLabel(phase, undefined, result.phasePositions?.[phase]) + ' · ' + count + ' clears');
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
        ? 'Clear · ' + phaseLabel(row.phase, row.perEpisode, row)
        : row.action === 'tier'
          ? 'Auto tier · ' + ({ tier_subiu: 'Sucesso', tier_falhou: 'Falhou', incerto: 'Incerto', recusado: 'Recusado', enviado: 'Enviado' }[row.status] || row.status)
          : 'Manager · ' + (actionLabels[row.action] || row.action) + ' · ' + row.status;
      entry.append(el('strong', title), el('p', time + (row.type === 'clear'
        ? ' · ' + phaseDuration(row.durationSeconds) + (row.first ? ' · Primeira vitória' : '') : '')));
      const parts = actionDetails(row);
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
    'Compare as fontes de loot por episódio usando a formação e a sorte atuais.', 'section-help'));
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
    view.selectedItemId = item.id;
    view.lootSource = ''; view.simulate = false;
    view.items = []; view.result = null; view.message = 'Calculando chances…'; draw(); drawBrowser();
    const sequence = ++selection;
    try {
      const result = await api('accounts/' + account.id + '/loot', {
        itemId: item.id, uniqueOnly: item.uniqueOnly || item.grade === 'unica'
      });
      if (sequence !== selection) return;
      view.result = result; view.message = '';
    } catch (error) { if (sequence !== selection) return; view.message = error.message; }
    draw();
  }
  input.oninput = () => {
    closeSuggestions(); selection++; view.query = input.value;
    if (view.selectedItemId) { view.selectedItemId = ''; drawBrowser(); }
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
      const percent = n => new Intl.NumberFormat('pt-BR', { style: 'percent', maximumFractionDigits: 5 }).format(n || 0);
      const party = view.simulate && r.alternative ? r.alternative : r;
      output.append(el('h3', r.item.name), el('p', 'Formação: ' + party.heroes.join(', ') + ' · Sorte: ' + percent(r.luck)));
      if (r.compatible?.length) output.append(el('p', 'Classes compatíveis: ' + r.compatible.join(', ')));
      if (r.alternative) {
        output.append(el('p', 'Nenhuma classe compatível está na formação atual.'));
        const toggle = el('button', view.simulate ? 'Ver formação atual' : 'Simular com ' + r.alternative.heroes.join(', '), 'secondary');
        toggle.type = 'button'; toggle.onclick = () => { view.simulate = !view.simulate; view.lootSource = ''; draw(); };
        output.append(toggle);
      }
      const sources = (party.sources || []).filter(s => s.id === 'transform' ||
        s.rows.some(row => row.probability > 0) || ['sanguine', 'unique'].includes(s.id));
      if (!sources.length) output.append(el('p', 'Nenhuma fonte calculada para esta formação. Confira as classes compatíveis.'));
      if (sources.length) {
        if (!sources.some(s => s.id === view.lootSource)) view.lootSource = sources[0].id;
        const tabs = el('div', null, 'loot-filters');
        for (const source of sources) {
          const pick = el('button', source.name, view.lootSource === source.id ? 'selected' : 'secondary');
          pick.type = 'button'; pick.setAttribute('aria-pressed', String(view.lootSource === source.id));
          pick.onclick = () => { view.lootSource = source.id; draw(); }; tabs.append(pick);
        }
        output.append(tabs);
      }
      const source = sources.find(s => s.id === view.lootSource);
      if (!source) return;
      output.append(el('h3', source.name), el('p', source.note, 'section-help'));
      if (!source.rows.length) return;
      const table = el('table'), header = el('tr');
      const unit = source.id === 'sanguine' ? 'Por fase concluída' : source.id === 'unique' ? 'Por boss final' :
        source.id === 'event' ? 'Por evento coletado' : source.id === 'bag' ? 'Por bag' : 'Por baú aberto';
      for (const title of ['Episódio / fases', unit, 'Acesso']) header.append(el('th', title));
      const thead = el('thead'); thead.append(header); table.append(thead);
      const body = el('tbody');
      for (const row of source.rows.filter(x => x.probability > 0)) {
        const tr = el('tr');
        tr.append(el('td', 'Episódio ' + row.region + (row.phase ? ' · Fase ' + row.region + '-' + (row.phase - row.first + 1) :
          ' · Fases 1–' + (row.last - row.first + 1))),
          el('td', percent(row.probability) + (row.perRoll != null ? ' · ' + percent(row.perRoll) + ' por sorteio base' : '')),
          el('td', row.unlocked ? 'Liberado' : 'Bloqueado'));
        body.append(tr);
      }
      table.append(body); output.append(table);
      if (!body.childElementCount) output.append(el('p', 'Sem chance nesta fonte com o estado atual.'));
      const recalculate = el('button', 'Recalcular com a formação atual', 'secondary');
      recalculate.type = 'button';
      recalculate.onclick = async () => {
        view.message = 'Calculando chances…'; draw();
        try {
          const response = await api('accounts/' + account.id + '/loot', {
            itemId: r.item.id, uniqueOnly: r.item.uniqueOnly
          });
          view.result = response; view.message = '';
        } catch (error) { view.message = error.message; }
        draw();
      };
      output.append(recalculate);
      if (!r.item.uniqueOnly)
        output.append(el('p', 'As chances base consideram o sorteio e a grade mínima do baú. Garantias de melhoria podem substituir itens. Eventos dependem de aparecer e ser coletados.', 'section-help'));
      return;
    }
    for (const item of view.items) {
      const pick = el('button', item.name + ' · ' + item.grade, 'secondary'); pick.type = 'button';
      pick.onclick = () => {
        void selectItem(item);
        output.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
      };
      output.append(pick);
    }
  }
  form.onsubmit = async event => {
    event.preventDefault(); closeSuggestions(); selection++; view.query = input.value.trim(); view.result = null; view.items = [];
    view.selectedItemId = ''; drawBrowser();
    view.message = 'Buscando no catálogo…'; submit.disabled = true; draw();
    try {
      const response = await api('accounts/' + account.id + '/loot', { query: view.query });
      view.items = response.items || [];
      view.message = view.items.length ? 'Selecione um item para comparar os episódios.' : 'Nenhum item encontrado.';
    } catch (error) { view.message = error.message; }
    finally { submit.disabled = false; draw(); }
  };
  const browser = view.browser ||= { grade: '', slot: '', items: [] };
  const explorer = el('section', null, 'loot-explorer');
  let browseSequence = 0;
  const filterButton = (name, action, selected) => {
    const pick = el('button', name, selected ? 'selected' : 'secondary');
    pick.type = 'button'; pick.setAttribute('aria-pressed', String(selected)); pick.onclick = action;
    return pick;
  };
  function clearSelection() {
    selection++; view.result = null; view.items = []; view.message = '';
    view.selectedItemId = '';
    view.lootSource = ''; view.simulate = false; draw();
  }
  function drawBrowser() {
    explorer.replaceChildren(el('h3', 'Explorar equipamentos'));
    if (browser.message) explorer.append(el('p', browser.message, 'section-help'));
    if (!browser.grades) {
      if (!browser.loading) explorer.append(button('Carregar catálogo', () => void loadCatalog()));
      return;
    }
    const grades = el('div', null, 'inventory-grade-buttons');
    grades.setAttribute('role', 'group'); grades.setAttribute('aria-label', 'Grade de equipamento');
    explorer.append(el('p', 'Escolha a grade'), grades);
    for (const grade of browser.grades) {
      const pick = filterButton(grade.name, () => {
        browseSequence++; browser.grade = grade.id; browser.slot = ''; browser.items = [];
        browser.message = ''; clearSelection(); drawBrowser();
      }, browser.grade === grade.id);
      pick.style.setProperty('--grade-color', grade.color || '#d0d0d0');
      grades.append(pick);
    }
    if (!browser.grade) return;
    const slots = el('div', null, 'loot-filters');
    explorer.append(el('p', 'Escolha a parte do equipamento'), slots);
    for (const slot of browser.slots) {
      const pick = filterButton(slot.name, () => {
        browser.slot = slot.id; browser.items = []; clearSelection(); void loadItems();
      }, browser.slot === slot.id);
      slots.append(pick);
    }
    if (!browser.slot) return;
    const grid = el('div', null, 'loot-grid');
    for (const item of browser.items) {
      const selected = view.selectedItemId === item.id;
      const pick = el('button', null, 'loot-card' + (selected ? ' selected' : '')); pick.type = 'button';
      pick.setAttribute('aria-pressed', String(selected));
      if (item.image) {
        const image = el('img'); image.src = item.image; image.alt = ''; image.loading = 'lazy'; pick.append(image);
      }
      pick.append(el('span', item.name));
      pick.onclick = () => void selectItem(item);
      grid.append(pick);
    }
    explorer.append(grid);
    if (browser.loaded && !browser.items.length) explorer.append(el('p', 'Nenhum item nesta grade e parte.'));
  }
  async function loadCatalog() {
    browser.loading = true; browser.message = 'Carregando catálogo…'; drawBrowser();
    try {
      const result = await api('accounts/' + account.id + '/loot', { catalog: true });
      if (!Array.isArray(result.grades) || !Array.isArray(result.slots)) throw new Error('Catálogo indisponível.');
      browser.grades = result.grades; browser.slots = result.slots; browser.message = '';
    } catch (error) { browser.message = error.message; }
    finally { browser.loading = false; drawBrowser(); }
  }
  async function loadItems() {
    const sequence = ++browseSequence;
    browser.loaded = false; browser.message = 'Carregando equipamentos…'; drawBrowser();
    try {
      const result = await api('accounts/' + account.id + '/loot',
        { catalog: true, grade: browser.grade, slot: browser.slot });
      if (sequence !== browseSequence) return;
      browser.items = result.items || []; browser.message = ''; browser.loaded = true;
    } catch (error) { if (sequence !== browseSequence) return; browser.message = error.message; }
    drawBrowser();
  }
  panel.append(form, explorer, output); draw();
  if (!browser.grades && !browser.loading) void loadCatalog(); else drawBrowser();
  return panel;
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
    a.identity?.tierCatalog, a.raidEnabled, a.furyEnabled, a.furyMode, a.inventoryMode, a.bagsEnabled,
    a.bagThreshold, a.bagFillPercent, a.bagPowerLimit, a.inventoryRules,
    a.huntMode, a.upgrade, a.farmImprovement, a.clearPhase, a.owlEnabled, a.cloverEnabled, a.millEnabled,
    a.eventsEnabled, a.streamChestEnabled, a.waitingChestEnabled, a.liveWordEnabled, a.tierEnabled, a.tierSelections, a.recoveryEnabled, activeTab]);
}
function openTab(key) {
  activeTab = key;
  previous = '';
  renderWorkspace();
  if (key === 'logs') {
    terminalFollow.checked = true;
    scrollTerminalToEnd();
    terminalOutput.focus({ preventScroll: true });
    terminalOutput.scrollIntoView({ block: 'end', inline: 'nearest' });
    return refreshTerminal();
  }
}
function renderWorkspace() {
  const account = latestAccounts.find(a => a.id === selectedId);
  const berserk = account?.identity?.connected && account.identity.berserk > 1;
  document.documentElement?.classList?.toggle('berserk-mode', berserk);
  terminalPanel.hidden = activeTab !== 'logs';
  if (!account) { list.replaceChildren(el('p', 'Adicione uma conta ou busque sessões abertas.', 'empty-state')); return; }
  const signature = workspaceKey(account);
  currentAccount = account;
  if (previous && pendingFarmSettings.has(account.id)) { liveBindings.forEach(update => update(account)); return; }
  if (signature === previous) { liveBindings.forEach(update => update(account)); return; }
  // Preserve in-progress numeric edits during polling.
  if (document.querySelector('#dialog').open || document.querySelector('#inventory-settings').open || document.activeElement?.matches(
    '[data-bag-threshold], [data-bag-fill-percent], [data-bag-power-limit], [data-upgrade-item]')) {
    liveBindings.forEach(update => update(account)); return;
  }
  previous = signature; liveBindings = [];
  document.querySelector('#account-analyzer').replaceChildren(huntIndicator());
  document.querySelector('main').append(terminalPanel);
  list.replaceChildren();
  const panel = el('div', null, 'workspace-panel');
  const head = el('header', null, 'workspace-head'), title = el('div');
  title.append(el('p', 'CONTA SELECIONADA', 'eyebrow'), el('h2', account.displayName),
    live(el('p'), a => a.identity?.connected ? 'Conectada como ' + a.identity.nickname : a.status || 'Aguardando sessão'));
  const badge = el('span', account.identity?.connected ? '● Conectada' : '○ Aguardando sessão',
    'connection-badge' + (account.identity?.connected ? ' connected' : ''));
  const headActions = el('div', null, 'head-actions');
  headActions.append(badge);
  const browserName = browserLabels[account.browser] || 'Chrome';
  if (account.source !== 'discovered') {
    headActions.append(button('Abrir Chrome', () => openBrowser(account.id), ''));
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
  for (const [key, label] of [['automations', 'Automações'], ['hunt', 'Hunt'], ['heroes', 'Personagens'], ['loot', 'Busca de loot'], ['legacy', 'Legacy Board'], ['skills', 'Habilidades'], ['account', 'Gerenciar conta'], ['logs', 'Logs']]) {
    const tab = el('button', label, key === activeTab ? 'active' : '');
    tab.type = 'button'; if (key === activeTab) tab.setAttribute('aria-current', 'page');
    tab.onclick = () => openTab(key);
    tabs.append(tab);
  }
  panel.append(tabs);
  const content = el('div', null, 'workspace-content');
  if (activeTab === 'automations') {
    content.className += ' automation-content';
    const heading = el('div', null, 'automation-heading');
    const headingText = el('div');
    headingText.append(el('h3', 'Automações'), el('p', 'Controle os recursos desta conta.', 'section-help'));
    heading.append(headingText, live(el('span', '', 'automation-count'), a => {
      const enabled = ['furyEnabled', 'raidEnabled', 'eventsEnabled', 'streamChestEnabled', 'waitingChestEnabled',
        'liveWordEnabled', 'tierEnabled', 'owlEnabled', 'cloverEnabled', 'millEnabled'].filter(key => a[key]).length;
      return enabled + ' ativas';
    }));
    content.append(heading);
    const settings = el('section', null, 'settings');
    settings.append(furySetting(account),
      setting(account, 'Entrar automaticamente na raid', 'raidEnabled', a => a.raidEnabled
        ? a.raidStatus || 'Aguardando conexão com o jogo.' : 'Entra quando o jogo abre a chamada da raid.'),
      blessingSettings(account),
      bagSetting(account), eventSetting(account), streamChestSetting(account),
      setting(account, 'Coletar baú de espera', 'waitingChestEnabled', a => a.waitingChestEnabled
        ? a.waitingChest?.status || 'Aguardando baú de espera.' : 'Abre o baú quando o contador termina.'),
      setting(account, 'Responder à palavra da live', 'liveWordEnabled', a => a.liveWordEnabled
        ? a.liveWord || 'Aguardando transmissão e jogo.' : 'Lê a palavra na Twitch e envia uma vez por rodada.'),
      autoTierSetting(account),
      setting(account, 'Reconexão automática', 'recoveryEnabled',
        a => a.recovery || 'Tenta novamente a cada 5 minutos em manutenção.'));
    const recovery = settings.lastElementChild.querySelector('input');
    recovery.checked = account.recoveryEnabled !== false;
    content.append(settings);
  } else if (activeTab === 'hunt') {
    content.append(huntPanel(account), bestiaryDecisionPanel(account));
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
  } else if (activeTab === 'legacy') {
    content.append(legacyPanel(account));
  } else if (activeTab === 'skills') {
    content.append(skillsPanel(account));
  } else if (activeTab === 'logs') {
    content.className += ' logs-content';
    content.append(terminalPanel);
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
const dropSounds = [
  { counter: 'legendaryAlerts', file: 'assets/legendary.mp3', counts: new Map() },
  { counter: 'luckyStoneAlerts', file: 'assets/lucky-stone.mp3', counts: new Map() }
];
let dropPlayback = Promise.resolve();
function playDropAlerts(accounts) {
  for (const account of accounts) {
    for (const { counter, file, counts } of dropSounds) {
      const count = account[counter] || 0;
      const previous = counts.get(account.id) ?? 0;
      counts.set(account.id, count);
      for (let i = previous; i < count; i++) {
        dropPlayback = dropPlayback.then(() => new Promise(resolve => {
          const sound = new Audio(file);
          sound.onended = sound.onerror = resolve;
          sound.play().catch(resolve);
        }));
      }
    }
  }
}
async function refresh() {
  const [accounts, discovery] = await Promise.all([api('accounts'), api('discovery')]);
  playDropAlerts(accounts);
  latestAccounts = accounts;
  const discoveryStatus = document.querySelector('#discovery-status');
  discoveryStatus.hidden = !discovery.status?.startsWith('Falha na busca:');
  discoveryStatus.textContent = discoveryStatus.hidden ? '' : discovery.status;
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
document.querySelector('#jump-terminal').onclick = () => openTab('logs');
void refresh().catch(showError);
setInterval(() => void refresh().catch(showError), 3000);
setInterval(() => {
  if (activeTab === 'hunt' && currentAccount) liveBindings.forEach(update => update(currentAccount));
}, 1000);
let historyRefreshTimer;
window.rubiniManager.onHistoryChanged?.(() => {
  if (tierHistoryDialog.open) void refreshTierHistory();
  void refreshTerminal();
  if (historyDialog.open) void refreshHistory();
  clearTimeout(historyRefreshTimer);
  historyRefreshTimer = setTimeout(() => void refresh().catch(showError), 250);
});
setInterval(() => void refreshHistory(), 3000);
void refreshTerminal();
setInterval(() => void refreshTerminal(), 3000);

