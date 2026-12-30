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
  const savings = el('p', 'Economia por nós · ' + legacyGold(data.savings), 'legacy-saving');
  const price = el('p', 'Custo por nó removido · ' + legacyGold(data.price));
  const options = el('div', null, 'legacy-methods');
  const status = el('p');
  status.setAttribute('role', 'status');
  const actions = el('div', null, 'row');
  const cancel = el('button', 'Cancelar', 'secondary');
  const confirm = el('button', 'Confirmar e aplicar');
  actions.append(cancel, confirm);
  const continuing = data.previousSpend != null;
  const methods = continuing ? { nodes: 'Continuar por nós' } : { nodes: 'Redistribuir por nós', reset: 'Reset completo' };
  if (data.montage != null) title.textContent += ' · Montagem ' + (data.montage + 1);
  if (data.switchBoard) methods.switchBoard = 'Usar montagem ' + (data.switchBoard.number + 1);
  if (continuing) balance.textContent += ' · Já pago nesta distribuição · ' + legacyGold(data.previousSpend);
  let method;
  for (const [key, name] of Object.entries(methods)) {
    const option = data[key];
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
    const cost = el('strong', legacyGold(option.cost));
    label.append(input, content, cost);
    options.append(label);
    input.onchange = () => { method = key; };
    if (!input.disabled && (!method || option.cost < data[method].cost || key === 'switchBoard')) {
      method = key;
      input.checked = true;
    }
  }
  const unchanged = !data.nodes.removed && !data.nodes.added;
  confirm.disabled = !method || unchanged;
  if (unchanged) status.textContent = 'O tabuleiro já corresponde à simulação.';
  else if (!method) status.textContent = 'Saldo insuficiente para aplicar a distribuição.';
  dialog.replaceChildren(title, balance, price, options, savings, status, actions);
  cancel.onclick = () => dialog.close();
  dialog.oncancel = event => { if (cancel.disabled) event.preventDefault(); };
  return new Promise((resolve, reject) => {
    dialog.onclose = () => resolve(null);
    confirm.onclick = async () => {
      cancel.disabled = confirm.disabled = true;
      for (const input of options.querySelectorAll('input')) input.disabled = true;
      status.textContent = 'Aplicando a distribuição…';
      try {
        resolve(await api(route, { action: 'apply', quote: data.quote, method }));
      } catch (error) { reject(error); }
      finally { dialog.close(); }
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
  panel.append(heading, receipt, resume, budget, help, choices, preferences, actions, output);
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
    view.saveError = '';
    view.showSaveStatus();
    try {
      while (view.pending) {
        view.pending = false;
        const priorities = structuredClone(view.priorities);
        await api(route, { action: 'priorities', priorities });
      }
      view.saved = true;
    } catch (error) {
      view.saveError = 'Falha ao salvar as prioridades. ' + error.message;
    } finally {
      view.saving = false;
      view.showSaveStatus();
    }
  }
  let running = false, loading = false;
  function canSimulate() {
    return !running && view.priorities.some(group => group.length) &&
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
      details.open = index === 0 && !view.priorities.some(items => items.length);
      const summary = el('summary');
      const list = el('div', null, 'legacy-options');
      const title = 'Prioridade ' + (index + 1);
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
  function drawBoard(result) {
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
      const kept = view.keep && tile.active;
      const cell = el('button', null, 'legacy-cell');
      if (step) cell.classList.add('planned');
      if (kept) cell.classList.add('kept');
      const label = Object.entries(tile.effects).map(([key, value]) =>
        (legacyStats[key]?.[0] || key) + ' +' + legacyValue(key, value)).join(' · ');
      const text = (step ? 'Passo ' + step + ' · ' : kept ? 'Mantida · ' : '') + label +
        ' · ' + tile.cost + (tile.cost === 1 ? ' ponto' : ' pontos') + ' · Linha ' + (y + 1) + ', coluna ' + (x + 1);
      cell.title = text;
      cell.setAttribute('aria-label', text);
      cell.onclick = () => { details.textContent = text; };
      cell.append(el('span', legacyStats[stat]?.[1] || stat), el('small', legacyValue(stat, tile.effects[stat])));
      if (step) cell.append(el('b', String(step)));
      grid.append(cell);
    }
    const boardPanel = el('div', null, 'legacy-board');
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
        receipt.textContent = 'Distribuição aplicada · ' + legacyGold(applied.spent) + ' gastos · ' +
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
    const requested = view.priorities.flat();
    const extras = Object.keys(result.maxima).filter(stat => !requested.includes(stat) && (result.totals[stat] || current[stat]));
    for (const stat of [...requested, ...extras]) {
      const row = el('tr');
      const priority = view.priorities.findIndex(group => group.includes(stat));
      const name = legacyStats[stat]?.[0] || stat;
      row.append(el('td', (priority >= 0 ? 'P' + (priority + 1) + ' · ' : '') + name));
      if (board.points != null) row.append(el('td', legacyValue(stat, Math.min(current[stat] || 0, result.maxima[stat]))));
      row.append(el('td', legacyValue(stat, result.totals[stat] || 0)), el('td', legacyValue(stat, result.maxima[stat])));
      comparison.append(row);
    }
    const instructions = el('p', 'Siga os números das casas a partir do centro.' + (view.keep
      ? ' As casas verdes já estão acesas.'
      : board.points > board.free ? ' Refazer o tabuleiro no jogo custa moedas.' : ''));
    const layout = el('div', null, 'legacy-layout');
    layout.append(drawBoard(result), comparison);
    output.replaceChildren(summary, instructions, layout);
    message.textContent = result.optimal ? 'Prioridades otimizadas' : 'Sugestão parcial · limite de tempo atingido';
  }
  function showBoard(next) {
    const key = JSON.stringify(next);
    if (signature === key) return;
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
      budget.append(el('strong', board.points + ' pontos da conta · ' + board.free + ' livres'), label);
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
    const previousResult = view.resultKey === key && view.lastResult;
    invalidate();
    if (previousResult) {
      view.lastResult = previousResult;
      drawResult(previousResult);
    }
  }
  simulate.disabled = true;
  simulate.onclick = async () => {
    resume.hidden = true;
    receipt.textContent = '';
    const key = signature;
    const options = { priorities: structuredClone(view.priorities), keep: view.keep, points: Number(view.points) };
    running = true;
    simulate.disabled = true;
    message.textContent = 'Calculando caminhos…';
    output.replaceChildren();
    try {
      const result = await api(route, options);
      if (key !== signature || JSON.stringify(options.priorities) !== JSON.stringify(view.priorities) ||
          options.keep !== view.keep || options.points !== Number(view.points)) return;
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
