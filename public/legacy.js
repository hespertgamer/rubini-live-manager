const legacyViews = new Map();
const legacyStats = {
  dano: ['Dano', 'Dano'], vida: ['Vida', 'Vida'], xp: ['XP', 'XP'], sorte: ['Loot Luck', 'Luck'],
  slot: ['Chance de item com slot', 'Slot'], moedas: ['Moedas', 'Ouro'], po: ['Mystic Dust', 'Pó'],
  valioso: ['Chance de loot de valor', 'Valor'], bag_dupla: ['Chance de duas bags', '2 bags'],
  valioso_degrau: ['Degraus do loot de valor', 'Grau', ' degrau'], andar: ['Velocidade de andar', 'Andar'],
  alcance: ['XP de heróis atrasados', 'XP +'], fora: ['Ganhos offline', 'Offline'],
  fora_horas: ['Limite de tempo offline', 'Tempo', ' h'], bau: ['Redução do tempo do baú', 'Baú'],
  lucky: ['Chance de Lucky Stone', 'Stone'], sorteio_barato: ['Desconto no sorteio de status', 'Roll'],
  levanta: ['Redução do tempo caído', 'Voltar'], rally_dura: ['Duração da Fúria', 'Fúria', ' s']
};
const legacyNumber = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 2 });
function legacyValue(stat, value) {
  const unit = legacyStats[stat]?.[2];
  return legacyNumber.format(unit ? value : value * 100) + (unit || '%');
}

const legacyGold = value => legacyNumber.format(value) + ' gold';

async function confirmLegacy(route, simulation, accountName) {
  const data = await api(route, { action: 'quote', simulation });
  const dialog = document.querySelector('#legacy-apply');
  const title = el('h2', 'Aplicar Legacy Board · ' + accountName);
  title.id = 'legacy-apply-title';
  const balance = el('p', 'Saldo disponível · ' + legacyGold(data.balance));
  const savings = el('p', '', 'legacy-saving');
  const price = el('p', 'Custo por nó removido · ' + legacyGold(data.price));
  const options = el('div', null, 'legacy-methods');
  const status = el('p');
  status.setAttribute('role', 'status');
  const actions = el('div', null, 'row');
  const cancel = el('button', 'Cancelar', 'secondary');
  const confirm = el('button', 'Confirmar e aplicar');
  actions.append(cancel, confirm);
  const continuing = data.previousSpend != null;
  const destinations = data.destinations;
  const picker = el('label', 'Em qual montagem aplicar? ', 'legacy-destination');
  const select = el('select');
  picker.append(select);
  let destination, method;
  function showMethods(choice, selectedMethod) {
    destination = choice;
    method = undefined;
    options.replaceChildren();
    savings.textContent = status.textContent = '';
    confirm.disabled = true;
    price.hidden = !choice;
    if (!choice) return;
    const unchanged = !choice.nodes.removed && !choice.nodes.added;
    let methods = continuing ? { nodes: 'Continuar por nós' } :
      { nodes: 'Redistribuir por nós', reset: 'Reset completo' };
    if (unchanged && choice.switchBoard) {
      methods = { switchBoard: 'Usar montagem ' + (choice.number + 1) };
    } else if (unchanged) {
      status.textContent = 'Esta montagem já corresponde à simulação.';
      return;
    }
    const switching = choice.number !== data.montage;
    if (switching) status.textContent = 'A montagem ' + (choice.number + 1) + ' ficará ativa. A troca é gratuita.';
    if (!unchanged) savings.textContent = 'Economia por nós · ' + legacyGold(choice.savings);
    for (const [key, name] of Object.entries(methods)) {
      const option = choice[key];
      const label = el('label');
      const input = el('input');
      input.type = 'radio';
      input.name = 'legacy-method';
      input.disabled = option.cost > data.balance || (key === 'reset' && !option.removed);
      const content = el('div');
      const detail = key === 'switchBoard' ? 'Tabuleiro salvo com as mesmas casas da simulação' :
        option.removed + (option.removed === 1 ? ' nó removido' : ' nós removidos') +
        ' · ' + option.added + (option.added === 1 ? ' nó aceso' : ' nós acesos');
      content.append(el('strong', name), el('p', detail));
      if (input.disabled) content.append(el('p', option.cost > data.balance ? 'Saldo insuficiente' : 'Nenhum nó para resetar'));
      label.append(input, content, el('strong', legacyGold(option.cost)));
      options.append(label);
      input.onchange = () => { method = key; };
      if (!input.disabled && (selectedMethod ? key === selectedMethod : !method || option.cost < choice[method].cost)) {
        method = key;
        input.checked = true;
      }
    }
    confirm.disabled = !method;
    if (!method) status.textContent = 'Saldo insuficiente para aplicar a distribuição.';
  }
  if (continuing) balance.textContent += ' · Já pago nesta distribuição · ' + legacyGold(data.previousSpend);
  if (destinations.length > 1) {
    const placeholder = el('option', 'Selecione a montagem');
    placeholder.value = '';
    select.append(placeholder);
    for (const choice of destinations.sort((a, b) => a.number - b.number)) {
      const option = el('option', 'Montagem ' + (choice.number + 1) + (choice.number === data.montage ? ' · em uso' : ''));
      option.value = String(choice.number);
      select.append(option);
    }
    select.onchange = () => showMethods(destinations.find(choice => String(choice.number) === select.value));
    showMethods();
  } else {
    picker.hidden = true;
    if (data.montage != null) title.textContent += ' · Montagem ' + (data.montage + 1);
    showMethods(destinations[0]);
  }
  dialog.replaceChildren(title, balance, picker, price, options, savings, status, actions);
  cancel.onclick = () => dialog.close();
  dialog.oncancel = event => { if (cancel.disabled) event.preventDefault(); };
  return new Promise((resolve, reject) => {
    dialog.onclose = () => resolve(null);
    confirm.onclick = async () => {
      if (confirm.disabled || !method || !destination) return;
      const choice = destination[method];
      const request = { action: 'apply', quote: data.quote, method, montage: destination.number };
      cancel.disabled = confirm.disabled = select.disabled = true;
      for (const input of options.querySelectorAll('input')) input.disabled = true;
      try {
        if (choice.cost > 0) {
          const operation = method === 'reset' ? 'Reset completo' : 'Redistribuição por nós';
          const message = 'Confirmar gasto de ' + legacyGold(choice.cost) + ' em ' + accountName + '? ' +
            operation + ' · Montagem ' + (destination.number + 1) + ' · Saldo após a aplicação ' +
            legacyGold(data.balance - choice.cost) + '.';
          if (!await ask(message)) {
            cancel.disabled = select.disabled = false;
            showMethods(destination, method);
            status.textContent = 'Gasto cancelado. Escolha como aplicar ou feche esta janela.';
            return;
          }
          request.confirmedCost = choice.cost;
        }
        status.textContent = 'Aplicando a distribuição…';
        resolve(await api(route, request));
        dialog.close();
      } catch (error) { reject(error); dialog.close(); }
    };
    dialog.showModal();
  });
}

function legacyPanel(account) {
  const panel = el('section', null, 'legacy-panel');
  const route = 'accounts/' + account.id + '/legacy';
  const view = legacyViews.get(account.id) || {
    priorities: structuredClone(account.legacyPriorities ?? [[], [], [], []]), keep: false, points: ''
  };
  legacyViews.set(account.id, view);
  let board, signature;
  const heading = el('div', null, 'legacy-summary legacy-heading');
  const savings = el('strong', null, 'legacy-saving');
  heading.append(el('h3', 'Legacy Board'), savings);
  const receipt = el('p', '', 'legacy-receipt');
  const resume = el('button', 'Continuar distribuição', 'secondary');
  resume.hidden = true;
  receipt.setAttribute('role', 'status');
  const budget = el('div', null, 'legacy-budget');
  const choices = el('div', null, 'legacy-priorities');
  const actions = el('div', null, 'row');
  const simulate = el('button', 'Simular distribuição');
  const message = el('p', 'Carregando tabuleiro…');
  message.setAttribute('role', 'status');
  const output = el('div', null, 'legacy-output');
  const help = el('p', 'A prioridade 1 vem primeiro. Escolha um ou mais status por prioridade. Cada status tem o mesmo peso em relação ao seu máximo.');
  const saveStatus = el('p', null, 'legacy-save-status');
  saveStatus.setAttribute('role', 'status');
  const retry = el('button', 'Tentar salvar novamente', 'secondary');
  retry.onclick = savePriorities;
  const preferences = el('div', null, 'row');
  const suggest = el('button', 'Sugerir pelas casas acesas', 'secondary');
  suggest.hidden = true;
  preferences.append(saveStatus, retry, suggest);
  actions.append(simulate, message);
  const presets = el('div', null, 'legacy-budget');
  const presetLabel = el('label', 'Distribuição');
  const preset = el('select');
  for (const [key, name] of Object.entries({ custom: 'Personalizada', xp: 'XP', gold: 'Gold', boss: 'Boss e Sustain' })) {
    const option = el('option', name);
    option.value = key;
    preset.append(option);
  }
  preset.value = view.preset || 'custom';
  presetLabel.append(preset);
  presets.append(presetLabel);
  const hint = el('p');
  const resetPreset = el('button', 'Resetar para sugestão', 'secondary');
  resetPreset.hidden = true;
  presets.append(resetPreset);
  panel.append(heading, receipt, resume, presets, budget, hint, help, choices, preferences, actions, output);
  function updatePreset() {
    const custom = !view.preset;
    help.hidden = preferences.hidden = !custom;
    choices.hidden = false;
    resetPreset.hidden = custom;
    const notes = {
      xp: 'Extras · Chance de item com slot e Baú.',
      gold: 'Extras · Moedas, duas bags, loot de valor e Baú.',
      boss: 'Extras · Redução do tempo caído, velocidade de andar e Mystic Dust.'
    };
    hint.textContent = custom ? '' : 'Os pontos restantes são distribuídos conforme a montagem. ' + notes[view.preset];
    hint.hidden = custom;
    if (board) showBoard(board, true);
  }
  let presetLoad = 0, loadingPreset = false;
  async function loadPreset(reset = false) {
    const key = view.preset;
    const load = ++presetLoad;
    if (!key) {
      loadingPreset = false;
      view.priorities = structuredClone(account.legacyPriorities ?? [[], [], [], []]);
      updatePreset();
      return;
    }
    choices.hidden = true;
    loadingPreset = true;
    simulate.disabled = true;
    resetPreset.disabled = true;
    try {
      const defaults = await api(route, { action: 'presetDefaults', preset: key });
      if (load !== presetLoad) return;
      view.priorities = structuredClone(reset ? defaults : account.legacyPresets?.[key] ?? defaults);
      if (reset) {
        const saved = await api(route, { action: 'presetSave', preset: key, groups: null });
        account.legacyPresets = saved;
        view.saveError = '';
        saveStatus.textContent = 'Sugestão restaurada';
      }
      updatePreset();
    } catch (error) {
      message.textContent = error.message;
    } finally {
      if (load === presetLoad) {
        loadingPreset = false;
        resetPreset.disabled = false;
        if (board) simulate.disabled = !canSimulate();
      }
    }
  }
  resetPreset.onclick = () => loadPreset(true);
  preset.onchange = () => {
    view.preset = preset.value === 'custom' ? undefined : preset.value;
    return loadPreset();
  };
  if (view.preset) void loadPreset();
  else updatePreset();
  view.showSaveStatus = () => {
    retry.hidden = !view.saveError;
    saveStatus.className = view.saveError ? 'warning' : 'legacy-save-status';
    saveStatus.textContent = view.saveError || (view.saving ? 'Salvando prioridades…' :
      view.saved || account.legacyPriorities ? 'Prioridades salvas nesta conta' : 'Salvamento automático por conta');
  };
  view.showSaveStatus();
  suggest.onclick = () => {
    const active = new Set(board.tiles.filter(tile => tile.active).flatMap(tile => Object.keys(tile.effects)));
    // Use the example's damage and XP priorities when present. Keep movement
    // separate from loot bonuses, which can share one priority.
    const take = stat => active.delete(stat) ? [stat] : [];
    const damage = take('dano'), xp = take('xp'), movement = take('andar');
    view.priorities = [damage, xp, [...active], movement];
    drawChoices();
    invalidate();
    message.textContent = 'Sugestão baseada nas casas acesas. Confira as prioridades antes de simular.';
    return savePriorities();
  };
  async function savePriorities() {
    view.pending = true;
    if (view.saving) return;
    view.saving = true;
    preset.disabled = resetPreset.disabled = true;
    view.saveError = '';
    view.showSaveStatus();
    try {
      while (view.pending) {
        view.pending = false;
        const priorities = structuredClone(view.priorities);
        const key = view.preset;
        if (key) account.legacyPresets = await api(route, { action: 'presetSave', preset: key, groups: priorities });
        else await api(route, { action: 'priorities', priorities });
      }
      view.saved = true;
    } catch (error) {
      view.saveError = 'Falha ao salvar as prioridades. ' + error.message;
    } finally {
      view.saving = false;
      preset.disabled = resetPreset.disabled = false;
      view.showSaveStatus();
      if (board) simulate.disabled = !canSimulate();
    }
  }
  let running = false, loading = false;
  function canSimulate() {
    const selected = view.preset ? view.priorities[0]?.length : view.priorities.some(group => group.length);
    return !running && !loadingPreset && !view.saving && !view.saveError && selected &&
      (board.points != null || (view.points !== '' && Number.isInteger(Number(view.points)) &&
        Number(view.points) >= 0 && Number(view.points) <= board.limit));
  }
  function invalidate() {
    view.lastResult = null;
    suggest.hidden = !board.tiles.some(tile => tile.active) || view.priorities.some(group => group.length);
    message.textContent = '';
    output.replaceChildren();
    simulate.disabled = !canSimulate();
  }
  function drawChoices() {
    const stats = Object.keys(legacyStats).filter(stat => board.tiles.some(tile => stat in tile.effects));
    for (const tile of board.tiles) {
      for (const stat of Object.keys(tile.effects)) if (!stats.includes(stat)) stats.push(stat);
    }
    choices.replaceChildren();
    const controls = [];
    for (const [index, group] of view.priorities.entries()) {
      const details = el('details');
      details.open = !!view.preset || (index === 0 && !view.priorities.some(items => items.length));
      const summary = el('summary');
      const list = el('div', null, 'legacy-options');
      const title = view.preset && index === 0 ? 'Bônus principais' : 'Prioridade ' + (index + 1);
      const selected = el('span');
      summary.append(el('strong', title), selected);
      details.append(summary, list);
      choices.append(details);
      for (const stat of stats) {
        const check = el('input');
        check.type = 'checkbox';
        const label = el('label');
        label.append(check, document.createTextNode(legacyStats[stat]?.[0] || stat));
        check.onchange = () => {
          for (const other of view.priorities) {
            const previous = other.indexOf(stat);
            if (previous >= 0) other.splice(previous, 1);
          }
          if (check.checked) group.push(stat);
          controls.forEach(refreshControl => refreshControl());
          invalidate();
          simulate.disabled = true;
          return savePriorities();
        };
        controls.push(() => { check.checked = group.includes(stat); });
        list.append(label);
      }
      controls.push(() => {
        selected.textContent = group.map(stat => legacyStats[stat]?.[0] || stat).join(' · ') || 'Selecionar status';
      });
    }
    controls.forEach(refreshControl => refreshControl());
  }
  let layoutWrites = Promise.resolve(), layoutVersion = 0;
  function drawBoard(result, onEdit) {
    const grid = el('div', null, 'legacy-grid');
    const details = el('p', 'Selecione uma casa para ver o bônus e o custo.');
    details.setAttribute('role', 'status');
    const positions = new Map(board.tiles.map(tile => [tile.x + ',' + tile.y, tile]));
    const steps = new Map(result.order.map((id, index) => [id, index + 1]));
    const width = board.center.x * 2 + 1;
    grid.style.setProperty('--columns', width);
    for (let y = 0; y < width; y++) for (let x = 0; x < width; x++) {
      const tile = positions.get(x + ',' + y);
      if (!tile) {
        const center = x === board.center.x && y === board.center.y;
        grid.append(el('span', center ? 'Centro' : '', center ? 'legacy-center' : ''));
        continue;
      }
      const stat = Object.keys(tile.effects)[0];
      const step = steps.get(tile.id);
      const kept = !view.preset && view.keep && tile.active;
      const cell = el('button', null, 'legacy-cell');
      if (step) cell.classList.add('planned');
      if (kept) cell.classList.add('kept');
      const label = Object.entries(tile.effects).map(([key, value]) =>
        (legacyStats[key]?.[0] || key) + ' +' + legacyValue(key, value)).join(' · ');
      const text = (step ? 'Passo ' + step + ' · ' : kept ? 'Mantida · ' : '') + label +
        ' · ' + tile.cost + (tile.cost === 1 ? ' ponto' : ' pontos') + ' · Linha ' + (y + 1) + ', coluna ' + (x + 1);
      cell.title = text;
      cell.setAttribute('aria-label', text);
      cell.onclick = () => {
        details.textContent = text;
        if (onEdit) onEdit(tile.id, details);
      };
      cell.append(el('span', legacyStats[stat]?.[1] || stat), el('small', legacyValue(stat, tile.effects[stat])));
      if (step) cell.append(el('b', String(step)));
      grid.append(cell);
    }
    const boardPanel = el('div', null, 'legacy-board');
    if (onEdit) boardPanel.append(el('p', 'Clique nas casas para adicionar ou remover bônus.'));
    boardPanel.append(grid, details);
    return boardPanel;
  }
  async function applyPlan(simulation, button) {
    button.disabled = true;
    try {
      const applied = await confirmLegacy(route, simulation, account.displayName);
      if (!applied) return;
      invalidate();
      if (applied.interrupted) {
        receipt.className = 'legacy-receipt warning';
        receipt.textContent = applied.interrupted;
        resume.hidden = false;
        resume.onclick = () => applyPlan(applied.simulation, resume);
      } else {
        resume.hidden = true;
        receipt.className = 'legacy-receipt';
        receipt.textContent = 'Distribuição aplicada' + (applied.montage ? ' · Montagem ' + applied.montage : '') +
          ' · ' + legacyGold(applied.spent) + ' gastos · ' +
          legacyGold(applied.saved) + ' poupados nesta aplicação';
        savings.textContent = 'Economia acumulada · ' + legacyGold(applied.total);
      }
      await refresh();
    } catch (error) {
      invalidate();
      resume.hidden = true;
      receipt.className = 'legacy-receipt warning';
      receipt.textContent = error.message.replace(/^Error invoking remote method '[^']+': Error: /, '');
    } finally { button.disabled = false; }
  }
  function drawResult(result) {
    const total = board.points ?? Number(view.points);
    const summary = el('div', null, 'legacy-summary');
    summary.append(el('strong', result.spent + ' de ' + total + ' pontos usados'),
      el('span', (total - result.spent) + ' livres · ' + result.order.length + ' casas para acender'));
    const apply = el('button', 'Aplicar');
    apply.disabled = !result.simulation;
    apply.onclick = () => applyPlan(result.simulation, apply);
    summary.append(apply);
    if (!result.simulation) summary.append(el('p', 'Conecte a conta e simule novamente para aplicar.'));
    const comparison = el('table', null, 'legacy-comparison');
    const head = el('tr');
    const headers = board.points == null ? ['Status', 'Simulado', 'Máximo'] : ['Status', 'Atual', 'Simulado', 'Máximo'];
    for (const label of headers) head.append(el('th', label));
    comparison.append(head);
    const current = {};
    for (const tile of board.tiles.filter(tile => tile.active)) {
      for (const [stat, value] of Object.entries(tile.effects)) current[stat] = (current[stat] || 0) + value;
    }
    const priorities = result.priorities || view.priorities;
    const requested = result.requested || (view.preset ? view.priorities[0] : priorities.flat());
    const extras = Object.keys(result.maxima).filter(stat => !requested.includes(stat) && result.totals[stat]);
    for (const stat of [...requested, ...extras]) {
      const row = el('tr');
      const priority = priorities.findIndex(group => group.includes(stat));
      const name = legacyStats[stat]?.[0] || stat;
      const prefix = priority >= 0 ? 'P' + (priority + 1) + ' · ' : '';
      const automatic = !!view.preset && !requested.includes(stat) && !!result.totals[stat];
      row.append(el('td', prefix + name + (automatic ? ' *' : '')));
      if (board.points != null) row.append(el('td', legacyValue(stat, Math.min(current[stat] || 0, result.maxima[stat]))));
      row.append(el('td', legacyValue(stat, result.totals[stat] || 0)), el('td', legacyValue(stat, result.maxima[stat])));
      comparison.append(row);
    }
    const instructions = el('p', 'Siga os números das casas a partir do centro.' + (!view.preset && view.keep
      ? ' As casas verdes já estão acesas.'
      : board.points != null ? ' Confira o custo da montagem escolhida em Aplicar.' : ''));
    const layout = el('div', null, 'legacy-layout');
    const right = el('div');
    right.append(comparison);
    if (view.preset) {
      const automaticPoints = board.tiles.filter(tile => result.order.includes(tile.id) &&
        Object.keys(tile.effects).every(stat => !requested.includes(stat)))
        .reduce((sum, tile) => sum + tile.cost, 0);
      right.append(el('p', '* ' + automaticPoints + ' pontos em bônus não escolhidos diretamente, incluindo casas de ligação.'));
    }
    const edit = view.preset ? (id, details) => {
      const ids = new Set(result.order);
      if (ids.has(id)) ids.delete(id);
      else ids.add(id);
      const reached = [board.center], remaining = new Set(board.tiles.filter(tile => ids.has(tile.id))), order = [];
      for (const node of reached) for (const tile of remaining) {
        if (Math.max(Math.abs(node.x - tile.x), Math.abs(node.y - tile.y)) !== 1) continue;
        remaining.delete(tile);
        reached.push(tile);
        order.push(tile);
      }
      const spent = order.reduce((sum, tile) => sum + tile.cost, 0);
      if (remaining.size || spent > total || (view.preset === 'boss' && order.some(tile => tile.effects.moedas))) {
        details.textContent = 'A alteração desconecta o mapa, excede os pontos ou adiciona moedas ao Boss.';
        return;
      }
      const totals = {};
      for (const tile of order) for (const [stat, value] of Object.entries(tile.effects)) {
        totals[stat] = (totals[stat] || 0) + value;
      }
      for (const stat of ['dano', 'vida']) if (stat in totals) totals[stat] = Math.min(board.cap, totals[stat]);
      const next = { ...result, order: order.map(tile => tile.id), spent, totals, simulation: null, manual: true };
      view.lastResult = next;
      drawResult(next);
      const version = ++layoutVersion;
      const preset = view.preset;
      layoutWrites = layoutWrites.catch(() => {}).then(() => api(route, { action: 'layoutSave', preset, ids: next.order }));
      void layoutWrites.then(() => {
        if (version === layoutVersion && view.preset === preset) return simulate.onclick();
      }).catch(error => { message.textContent = 'Falha ao salvar o mapa. ' + error.message; });
    } : null;
    layout.append(drawBoard(result, edit), right);
    output.replaceChildren(summary, instructions, layout);
    message.textContent = result.manual ? 'Mapa personalizado salvo' : result.optimal ? (view.preset ? 'Distribuição simulada' : 'Prioridades otimizadas') :
      'Sugestão parcial · limite de tempo atingido';
  }
  function showBoard(next, force = false) {
    const key = JSON.stringify({ ...next, savedBoards: undefined });
    if (!force && signature === key) return;
    board = next;
    signature = key;
    budget.replaceChildren();
    if (board.points != null) {
      const keep = el('input');
      keep.type = 'checkbox';
      keep.checked = view.keep;
      keep.onchange = () => { view.keep = keep.checked; invalidate(); };
      const label = el('label');
      label.append(keep, document.createTextNode('Manter casas já acesas'));
      budget.append(el('strong', board.points + ' pontos da conta · ' + board.free + ' livres'));
      if (!view.preset) budget.append(label);
    } else {
      view.keep = false;
      const label = el('label', 'Pontos para simular');
      const input = el('input');
      input.type = 'number';
      input.min = '0';
      input.max = String(board.limit);
      input.placeholder = '0–' + board.limit;
      input.value = view.points;
      input.oninput = () => { view.points = input.value; invalidate(); };
      label.append(input);
      budget.append(label, el('p', 'Conecte a conta para usar os pontos do jogo.'));
    }
    const available = new Set(board.tiles.flatMap(tile => Object.keys(tile.effects)));
    view.priorities = view.priorities.map(group => group.filter(stat => available.has(stat)));
    drawChoices();
    const previousResult = !force && view.resultKey === key && view.lastResult;
    invalidate();
    if (previousResult) {
      view.lastResult = previousResult;
      drawResult(previousResult);
    }
  }
  simulate.disabled = true;
  simulate.onclick = async event => {
    resume.hidden = true;
    receipt.textContent = '';
    const key = signature;
    const options = { priorities: structuredClone(view.priorities), keep: view.preset ? false : view.keep, points: Number(view.points),
      preset: view.preset, fill: !!view.preset };
    const version = layoutVersion;
    running = true;
    simulate.disabled = true;
    message.textContent = 'Calculando caminhos…';
    output.replaceChildren();
    try {
      const result = await api(route, { ...options, automatic: !!event });
      if (key !== signature || version !== layoutVersion || options.preset !== view.preset ||
          JSON.stringify(options.priorities) !== JSON.stringify(view.priorities) ||
          (!view.preset && options.keep !== view.keep) || options.points !== Number(view.points)) return;
      view.resultKey = key;
      view.lastResult = result;
      drawResult(result);
    } catch (error) { message.textContent = error.message; }
    finally { running = false; simulate.disabled = !canSimulate(); }
  };
  const update = current => {
    savings.textContent = 'Economia acumulada · ' + legacyGold(current.legacySavings ?? 0);
    if (current.identity?.legacy) showBoard(current.identity.legacy);
    else if (!loading && (!board || board.points != null)) {
      loading = true;
      void api(route, {}).then(showBoard).catch(error => { message.textContent = error.message; })
        .finally(() => { loading = false; });
    }
  };
  liveBindings.push(update);
  update(account);
  return panel;
}
