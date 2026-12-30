const skillViews = new Map();
const skillProfiles = {
  'boss-damage': 'Boss – Dano', 'boss-defense': 'Boss – Defesa',
  'hunt-damage': 'Hunt – Dano', 'hunt-defense': 'Hunt – Defesa',
  sustain: 'Sustain'
};
const skillEffects = {
  dano: 'Dano', defesa: 'Defesa', grupo_dano: 'Dano do grupo', grupo_defesa: 'Defesa do grupo',
  grupo_velocidade: 'Velocidade de ataque do grupo', grupo_cura: 'Cura do grupo', cura: 'Cura',
  cura_fora: 'Cura fora da luta', andar: 'Velocidade de andar', velocidade: 'Velocidade de ataque',
  moedas: 'Moedas', critico: 'Crítico', critico_x: 'Dano crítico', area: 'Dano em área', sorte: 'Sorte',
  protege: 'Proteção', esquiva: 'Esquiva', dano_com_frenesi: 'Dano com frenesi', levanta: 'Recuperação'
};

function skillBoard(result) {
  const board = el('div', null, 'legacy-board');
  const grid = el('div', null, 'legacy-grid skill-grid');
  const details = el('p', 'Selecione uma habilidade para ver os efeitos.');
  details.setAttribute('role', 'status');
  grid.style.setProperty('--columns', result.rows.length);
  for (const branch of result.rows) {
    const column = el('div', null, 'skill-branch');
    const name = branch.name[0].toUpperCase() + branch.name.slice(1);
    const count = result.target[branch.name];
    column.append(el('strong', name), el('small', result.current[branch.name] + ' → ' + count + ' pontos'));
    branch.nodes.forEach((node, index) => {
      const active = index < result.current[branch.name];
      const chosen = index < count;
      const cell = el('button', null, 'legacy-cell ' + (chosen ? active ? 'kept' : 'planned' : ''));
      const effects = Object.entries(node.effects).map(([key, value]) =>
        (skillEffects[key] || key) + ' ' + legacyNumber.format(value * 100) + '%').join(' · ');
      const status = chosen ? active ? 'Mantida' : 'Adicionar' : active ? 'Remover' : 'Livre';
      cell.title = [node.name, status, effects].join(' · ');
      cell.setAttribute('aria-label', cell.title);
      cell.onclick = () => { details.textContent = cell.title; };
      cell.append(el('span', node.name), el('small', status));
      column.append(cell);
    });
    grid.append(column);
  }
  board.append(grid, details);
  return board;
}

function skillComparison(result, labels = ['Atual', 'Simulado']) {
  const table = el('table', null, 'legacy-comparison');
  const header = el('tr');
  for (const title of ['Party', ...labels]) header.append(el('th', title));
  table.append(header);
  const number = value => legacyNumber.format(value);
  const percent = value => number(value * 100) + '%';
  const rows = [
    ['DPS total', 'dps', number], ['Bônus de dano em área', 'area', percent], ['Resistência estimada', 'resistance', number],
    ['Vida', 'life', number], ['Redução de dano', 'reduction', percent],
    ['Cura por segundo', 'healing', number], ['Velocidade de andar', 'walk', value => number(value) + '×'],
    ['Bônus total de XP', 'xp', value => percent(value - 1)],
    ['Bônus de moedas da party', 'partyCoins', percent],
    ['Bônus de moedas do Legacy', 'legacyCoins', percent],
    ['Bônus de moedas total', 'coins', value => percent(value - 1)]
  ];
  for (const [label, key, format] of rows) {
    const row = el('tr');
    row.append(el('td', label), el('td', format(result.before[key])), el('td', format(result.after[key])));
    table.append(row);
  }
  return table;
}

function skillsPanel(account) {
  const panel = el('section', null, 'legacy-panel');
  const route = 'accounts/' + account.id + '/skills';
  const view = skillViews.get(account.id) || { build: 'boss-damage' };
  skillViews.set(account.id, view);
  const controls = el('div', null, 'legacy-budget skill-choices');
  const status = el('p');
  status.setAttribute('role', 'status');
  const output = el('div', null, 'legacy-output');
  const simulate = el('button', 'Simular distribuição');
  const label = el('label', 'Build');
  const build = el('select');
  for (const [key, title] of Object.entries(skillProfiles)) {
    const option = el('option', title);
    option.value = key;
    build.append(option);
  }
  build.value = view.build;
  label.append(build);
  controls.append(label);
  let lineup = [];
  let lastBerserk = account.identity?.berserk;
  let simulated = false;
  let simulating = false;
  function updateSelection() {
    view.build = build.value;
    output.replaceChildren();
    status.textContent = !lineup.length ? 'Conecte a conta para carregar a party.' :
      view.build === 'sustain' ? 'Distribuição de defesa e cura para Knight, Druid e Sorcerer com pelo menos 14 pontos cada.' :
      view.build === 'hunt-damage' ? 'A simulação minimiza o tempo de clear do episódio 13, fase 1, com o Berserker atual.' :
      view.build.endsWith('defense') ? 'A resistência considera a vida, a redução de dano e a cura da party durante o combate.' :
      'A simulação busca o maior DPS da party contra o boss.';
    simulate.disabled = !lineup.length;
  }
  build.onchange = updateSelection;
  function update(a) {
    const names = a.identity?.connected ? (a.identity.characters || []).map(item => item.name) : [];
    const berserk = a.identity?.berserk;
    const changedBerserk = lastBerserk !== berserk;
    lastBerserk = berserk;
    if (changedBerserk && simulated) {
      output.replaceChildren();
      status.textContent = 'Berserker mudou. Atualizando a simulação…';
      if (!simulating && names.length) void simulate.onclick();
    }
    if (JSON.stringify(names) === JSON.stringify(lineup) && status.textContent) return;
    lineup = names;
    updateSelection();
  }
  function render(result) {
    const summary = el('div', null, 'legacy-summary');
    const apply = el('button', 'Aplicar à party');
    apply.disabled = result.heroes.every(item => item.rows.every(branch =>
      item.current[branch.name] === item.target[branch.name]));
    const points = result.heroes.reduce((sum, item) => sum + item.points, 0);
    summary.append(el('strong', points + ' pontos · ' + result.lineup.join(' · ')),
      el('span', result.build === 'sustain' ? skillProfiles[result.build] : legacyNumber.format(result.tested) + ' distribuições avaliadas'), apply);
    output.replaceChildren(summary, el('p', phaseLabel(result.phase, result.perEpisode)), skillComparison(result));
    if (result.build === 'hunt-damage' && Number.isFinite(result.after.clearSeconds)) {
      const seconds = value => legacyNumber.format(value) + ' s';
      summary.after(el('p', 'Referência ' + phaseLabel(result.referencePhase, result.perEpisode) +
        ' · Clear previsto ' + seconds(result.before.clearSeconds) + ' → ' + seconds(result.after.clearSeconds)));
    }
    if (apply.disabled) status.textContent = 'A party já usa esta distribuição.';
    async function confirm(swap) {
      const suggestion = result.suggestion;
      const selected = swap ? suggestion.heroes : result.heroes;
      const names = selected.map(item => item.hero).join(', ');
      const message = swap ? 'Trocar ' + suggestion.outgoing + ' por ' + suggestion.incoming + ' e aplicar ' :
        'Aplicar ';
      const request = { simulation: result.simulation, swap };
      try {
        const quote = await api(route, { action: 'quote', ...request });
        if (!await ask(message + skillProfiles[result.build] + ' em ' + names + '? Custo de 0 gold.')) return;
        status.textContent = 'Aplicando habilidades…';
        await api(route, { action: 'apply', ...request, quote: quote.quote });
        output.replaceChildren();
        await refresh();
        status.textContent = 'Build aplicada em ' + names + ' · 0 gold.';
      } catch (error) {
        status.textContent = error.message;
        if (!error.message.includes('indisponível durante boss ou raid')) output.replaceChildren();
      }
    }
    apply.onclick = () => confirm(false);
    if (result.suggestion) {
      const suggestion = result.suggestion;
      const box = el('section', null, 'legacy-output skill-suggestion');
      const title = el('div', null, 'legacy-summary');
      const swap = el('button', 'Trocar e aplicar');
      const objective = result.build.endsWith('defense') ? 'resistência' :
        result.build === 'boss-damage' ? 'DPS' : 'resultado da build';
      title.append(el('strong', suggestion.outgoing + ' → ' + suggestion.incoming),
        el('span', '+' + legacyNumber.format(suggestion.improvement * 100) + '% em ' + objective), swap);
      swap.onclick = () => confirm(true);
      box.append(el('h4', 'Sugestão do banco'), title,
        skillComparison({ before: result.after, after: suggestion.after }, ['Party simulada', 'Com a troca']));
      const incoming = suggestion.heroes.find(item => item.hero === suggestion.incoming);
      const tree = el('details');
      tree.append(el('summary', 'Habilidades de ' + incoming.hero), skillBoard(incoming));
      box.append(tree);
      output.append(box);
    }
    const boards = el('div', null, 'legacy-priorities');
    for (const item of result.heroes) {
      const details = el('details');
      details.append(el('summary', item.hero + ' · ' + item.points + ' pontos'), skillBoard(item));
      boards.append(details);
    }
    output.append(boards);
  }
  simulate.onclick = async () => {
    if (simulating) return;
    simulating = true;
    simulated = true;
    const berserkAtStart = lastBerserk;
    const selection = { action: 'simulate', build: build.value };
    simulate.disabled = true;
    output.replaceChildren();
    status.textContent = selection.build === 'sustain' ? 'Simulando Sustain…' : 'Comparando distribuições da party…';
    try {
      const result = await api(route, selection);
      if (selection.build !== build.value || result.lineup.join() !== lineup.join() ||
          berserkAtStart !== lastBerserk) return;
      status.textContent = 'Simulação da party ativa.';
      render(result);
    } catch (error) { status.textContent = error.message; }
    finally {
      simulating = false;
      simulate.disabled = !lineup.length;
      if (berserkAtStart !== lastBerserk && panel.isConnected && lineup.length) void simulate.onclick();
    }
  };
  panel.append(el('h3', 'Habilidades'), controls, simulate, status, output);
  liveBindings.push(update);
  update(account);
  return panel;
}
