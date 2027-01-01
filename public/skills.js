const skillViews = new Map();
const skillProfiles = {
  'boss-damage': 'Boss – Dano', 'boss-defense': 'Boss – Defesa',
  'hunt-damage': 'Hunt – Dano', 'hunt-defense': 'Hunt – Defesa',
  sustain: 'Sustain', 'hunt-hybrid': 'Personalizar por fase'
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
    ['DPS total', 'dps', number], ['Dano em área', 'area', number], ['Resistência estimada', 'resistance', number],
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
  const episodeLabel = el('label', 'Episódio');
  const stageLabel = el('label', 'Fase');
  const episode = el('select');
  const stage = el('select');
  episodeLabel.append(episode);
  stageLabel.append(stage);
  let maximum, perEpisode, currentPhase;
  let initializedPhase = false;
  let automaticHunt = account.huntMode;
  let revision = 0;
  function fillOptions(select, count, selected) {
    select.replaceChildren();
    for (let n = 1; n <= count; n++) {
      const option = el('option', String(n));
      option.value = String(n);
      select.append(option);
    }
    select.value = count ? String(Math.min(count, Math.max(1, selected))) : '';
  }
  function fillStages(selected) {
    const count = Math.min(perEpisode, maximum - (Number(episode.value) - 1) * perEpisode);
    fillOptions(stage, count, selected);
  }
  function targetPhase() {
    return (Number(episode.value) - 1) * perEpisode + Number(stage.value);
  }
  function selectPhase(phase) {
    if (!(maximum > 0 && perEpisode > 0)) return;
    const selected = Math.min(maximum, Math.max(1, phase || 1));
    fillOptions(episode, Math.ceil(maximum / perEpisode), Math.ceil(selected / perEpisode));
    fillStages((selected - 1) % perEpisode + 1);
    view.targetPhase = selected;
  }
  let lineup = [];
  let lastBerserk = account.identity?.berserk;
  let simulated = false;
  let simulating = false;
  function updateSelection() {
    revision++;
    simulated = false;
    view.build = build.value;
    const hybrid = view.build === 'hunt-hybrid';
    controls.replaceChildren(label);
    if (hybrid) controls.append(episodeLabel, stageLabel);
    if (hybrid && stage.value) view.targetPhase = targetPhase();
    output.replaceChildren();
    status.textContent = !lineup.length ? 'Conecte a conta para carregar a party.' :
      hybrid ? (stage.value ? 'Busca o menor tempo de clear com vida restante durante a recarga da Fury. Usa os pontos livres do Legacy nas três montagens.' :
        'Aguardando as fases liberadas no jogo.') :
      view.build === 'sustain' ? 'Distribuição de defesa e cura para Knight, Druid e Sorcerer com pelo menos 14 pontos cada.' :
      view.build === 'hunt-damage' ? 'A simulação minimiza o tempo de clear do episódio 13, fase 1, com o Berserker atual.' :
      view.build.endsWith('defense') ? 'A resistência considera a vida, a redução de dano e a cura da party durante o combate.' :
      'A simulação busca o maior DPS da party contra o boss.';
    simulate.disabled = simulating || !lineup.length || (hybrid && !stage.value);
  }
  build.onchange = () => {
    if (build.value === 'hunt-hybrid') selectPhase(currentPhase);
    updateSelection();
  };
  episode.onchange = () => {
    fillStages(Number(stage.value));
    updateSelection();
  };
  stage.onchange = updateSelection;
  function update(a) {
    automaticHunt = a.huntMode;
    const identity = a.identity || {};
    currentPhase = Number.isSafeInteger(identity.currentPhase) && identity.currentPhase > 0
      ? identity.currentPhase : identity.hunts?.current;
    const changedPhases = maximum !== identity.maximum || perEpisode !== identity.perEpisode;
    if (changedPhases) {
      maximum = identity.maximum;
      perEpisode = identity.perEpisode;
      if (maximum > 0 && perEpisode > 0) {
        selectPhase(!initializedPhase && view.build === 'hunt-hybrid' ? currentPhase :
          view.targetPhase || currentPhase);
        if (currentPhase > 0) initializedPhase = true;
      } else {
        fillOptions(episode, 0, 0);
        fillOptions(stage, 0, 0);
      }
    }
    if (!initializedPhase && currentPhase > 0 && maximum > 0 && perEpisode > 0) {
      if (view.build === 'hunt-hybrid') selectPhase(currentPhase);
      initializedPhase = true;
    }
    const names = a.identity?.connected ? (a.identity.characters || []).map(item => item.name) : [];
    const berserk = a.identity?.berserk;
    const changedBerserk = lastBerserk !== berserk;
    lastBerserk = berserk;
    if (changedBerserk && simulated) {
      output.replaceChildren();
      status.textContent = 'Berserker mudou. Atualizando a simulação…';
      if (!simulating && names.length) void simulate.onclick();
    }
    if (JSON.stringify(names) === JSON.stringify(lineup) && status.textContent &&
        !(changedPhases && view.build === 'hunt-hybrid')) return;
    lineup = names;
    updateSelection();
  }
  function render(result) {
    if (!result.levels) return renderDistribution(result, output);
    const slider = el('input');
    slider.type = 'range';
    const left = -Math.min(...result.levels.map(item => item.level));
    const right = Math.max(...result.levels.map(item => item.level));
    const steps = Math.max(left, right);
    slider.min = String(-steps);
    slider.max = String(steps);
    slider.step = '1';
    slider.value = '0';
    slider.disabled = steps === 0;
    slider.setAttribute('aria-label', 'Equilíbrio entre Sustain e Ofensivo');
    const center = el('strong');
    const labels = el('div');
    labels.append(el('span', 'Sustain'), center, el('span', 'Ofensivo'));
    const control = el('div', null, 'skill-balance');
    const preview = el('div');
    control.append(labels, slider);
    output.replaceChildren(control, preview);
    slider.oninput = () => {
      const position = Number(slider.value);
      const available = position < 0 ? left : right;
      if (!available) slider.value = '0';
      const level = steps ? Math.round(position * available / steps) : 0;
      const choice = result.levels.find(item => item.level === level);
      if (!choice) return;
      const label = level === 0 ? 'Simulação' : (level < 0 ? 'Sustain ' : 'Ofensivo ') + Math.abs(level);
      center.textContent = label;
      slider.setAttribute('aria-valuetext', label);
      status.textContent = !available && position ? 'A simulação já está no limite desta direção.' : choice.after.safe ? 'Simulação da party ativa.' :
        'Este nível ultrapassa a margem de segurança da simulação.';
      const opened = Array.from(preview.querySelectorAll('details'), item => item.open);
      renderDistribution({ ...result, level, after: choice.after,
        heroes: result.heroes.map((hero, index) => ({ ...hero, target: choice.targets[index] })),
        suggestion: level === 0 ? result.suggestion : null }, preview);
      preview.querySelectorAll('details').forEach((item, index) => { item.open = !!opened[index]; });
    };
    slider.oninput();
  }
  function renderDistribution(result, preview) {
    const legacy = result.legacy?.length ? result.legacy.map(item =>
      'Montagem ' + item.montage + ' · +' + item.points + (item.points === 1 ? ' ponto' : ' pontos')).join(' | ') : '';
    if (result.unavailable) {
      status.textContent = 'Nenhuma distribuição manteve vida suficiente na estimativa para esta fase.';
      preview.replaceChildren(el('p', phaseLabel(result.referencePhase, result.perEpisode) +
        ' · ' + legacyNumber.format(result.tested) + ' distribuições avaliadas'));
      if (Number.isFinite(result.minimumLife))
        output.append(el('p', 'Faltaram pelo menos ' + legacyNumber.format(Math.ceil(-result.minimumLife)) +
          ' de vida na estimativa. Escolha uma fase anterior para simular.'));
      if (legacy) output.append(el('p', 'Legacy atualizado · ' + legacy));
      return;
    }
    const summary = el('div', null, 'legacy-summary');
    const apply = el('button', 'Aplicar à party');
    apply.disabled = !result.legacyNeedsSwitch && result.heroes.every(item => item.rows.every(branch =>
      item.current[branch.name] === item.target[branch.name]));
    const points = result.heroes.reduce((sum, item) => sum + item.points, 0);
    summary.append(el('strong', points + ' pontos · ' + result.lineup.join(' · ')),
      el('span', result.build === 'sustain' ? skillProfiles[result.build] : legacyNumber.format(result.tested) + ' distribuições avaliadas'), apply);
    const hybrid = result.build === 'hunt-hybrid';
    preview.replaceChildren(summary, el('p', phaseLabel(hybrid ? result.referencePhase : result.phase, result.perEpisode)), skillComparison(result));
    if (result.legacyMontage != null)
      summary.after(el('p', 'Simulação com a montagem Legacy ' + (result.legacyMontage + 1) + '.'));
    if (hybrid) {
      const seconds = value => legacyNumber.format(value) + ' s';
      const life = stats => Number.isFinite(stats.minimumLife) ? legacyNumber.format(Math.max(0, stats.minimumLife)) + ' de vida' : 'indeterminada';
      const change = (result.after.clearSeconds / result.before.clearSeconds - 1) * 100;
      const comparison = 'Clear estimado · Atual ' + seconds(result.before.clearSeconds) + ' → ' +
        seconds(result.after.clearSeconds) + ' · ' + legacyNumber.format(Math.abs(change)) +
        (change > 0 ? '% mais tempo' : '% menos tempo') + (result.calibration?.seconds > 0
          ? ' · Referência medida ' + seconds(result.calibration.seconds) : '');
      summary.after(el('p', comparison),
        el('p', 'Sem Fury · ' + seconds(result.after.cooldownSeconds) + ' por clear · Vida mínima estimada na recarga · ' +
          life(result.before) + ' → ' + life(result.after)),
        el('p', 'Recarga da Fury · ' + seconds(result.cooldown) + (result.calibration
          ? ' · Risco estimado calibrado pela referência. Referência ' +
            (result.calibration.source === 'live-combat' ? 'da party observada em combate.' :
              result.calibration.source === 'recorded-build' ? 'do histórico com habilidades e Legacy registrados.' :
              result.calibration.source === 'assumed-sustain' ? 'Sustain presumida, sem registro completo da build.' :
              result.calibration.source === 'session' ? 'da sessão atual.' : 'do histórico da fase.')
          : ' · Estimativa com ondas cheias, campeão e chefe.')));
      if (result.calibration?.combat) {
        const { fury, cooldown } = result.calibration.combat;
        summary.after(el('p', 'Menor vida observada · Fury ' + legacyNumber.format(fury * 100) +
          '% · Recarga ' + legacyNumber.format(cooldown * 100) + '% · Margem ofensiva limitada pela observação.'));
      }
      if (result.calibration?.skills) {
        const reference = el('details');
        reference.append(el('summary', 'Distribuição de referência' + (result.calibration.legacy?.montage != null
          ? ' · Montagem ' + (result.calibration.legacy.montage + 1) : '')));
        for (const [hero, branches] of Object.entries(result.calibration.skills))
          reference.append(el('p', hero + ' · ' + Object.entries(branches).map(([name, count]) => name + ' ' + count).join(' · ')));
        summary.after(reference);
      }
    }
    if (legacy) summary.after(el('p', 'Legacy atualizado · ' + legacy));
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
      const request = { simulation: result.simulation, swap, ...(hybrid && { level: result.level }) };
      try {
        const quote = await api(route, { action: 'quote', ...request });
        const target = hybrid ? ' para ' + phaseLabel(result.referencePhase, result.perEpisode) : '';
        const warning = hybrid && ['exp', 'gold', 'upgrade'].includes(automaticHunt)
          ? ' A hunt automática pode substituir a build durante o farm.' : '';
        const level = result.level ? ' · ' + (result.level > 0 ? 'Ofensivo ' : 'Sustain ') + Math.abs(result.level) : '';
        const risk = hybrid && !result.after.safe ? ' Este nível ultrapassa a margem de segurança da simulação.' : '';
        if (!await ask(message + skillProfiles[result.build] + level + target + ' em ' + names + '? Custo de 0 gold.' + risk + warning)) return;
        status.textContent = 'Aplicando habilidades…';
        await api(route, { action: 'apply', ...request, quote: quote.quote });
        output.replaceChildren();
        await refresh();
        status.textContent = 'Build aplicada em ' + names + target + ' · 0 gold.';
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
      preview.append(box);
    }
    const boards = el('div', null, 'legacy-priorities');
    for (const item of result.heroes) {
      const details = el('details');
      details.append(el('summary', item.hero + ' · ' + item.points + ' pontos'), skillBoard(item));
      boards.append(details);
    }
    preview.append(boards);
  }
  simulate.onclick = async event => {
    if (simulating) return;
    simulating = true;
    simulated = true;
    const berserkAtStart = lastBerserk;
    const selectionRevision = revision;
    const selection = { action: 'simulate', build: build.value };
    if (selection.build === 'hunt-hybrid') {
      selection.targetPhase = targetPhase();
      selection.prepareLegacy = !!event;
    }
    simulate.disabled = true;
    output.replaceChildren();
    status.textContent = selection.build === 'sustain' ? 'Simulando Sustain…' : 'Comparando distribuições da party…';
    try {
      const result = await api(route, selection);
      if (selectionRevision !== revision || selection.build !== build.value || result.lineup.join() !== lineup.join() ||
          berserkAtStart !== lastBerserk) return;
      status.textContent = 'Simulação da party ativa.';
      render(result);
    } catch (error) {
      if (selectionRevision === revision)
        status.textContent = error.message.replace(/^Error invoking remote method 'manager:request': Error: /, '');
    }
    finally {
      simulating = false;
      simulate.disabled = !lineup.length || (view.build === 'hunt-hybrid' && !stage.value);
      if (berserkAtStart !== lastBerserk && panel.isConnected && lineup.length) void simulate.onclick();
    }
  };
  panel.append(el('h3', 'Habilidades'), controls, simulate, status, output);
  liveBindings.push(update);
  update(account);
  return panel;
}
