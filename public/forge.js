// Fórmulas de poder e efeito do motor do Rubinidle.
globalThis.RubiniForge = (() => {
  function parsePower(value) {
    const match = /^\s*(\d[\d.,\s]*?)([kmbt]?)\s*$/i.exec(String(value));
    if (!match) return null;
    let number = match[1].replace(/\s/g, '');
    if (number.includes(',') && number.includes('.')) {
      const decimal = number.lastIndexOf(',') > number.lastIndexOf('.') ? ',' : '.';
      number = number.replaceAll(decimal === ',' ? '.' : ',', '').replace(decimal, '.');
    } else if (!match[2] && /^\d{1,3}(?:[.,]\d{3})+$/.test(number) && !number.startsWith('0')) {
      number = number.replace(/[.,]/g, '');
    } else number = number.replace(',', '.');
    if (!/^\d+(?:\.\d+)?$/.test(number)) return null;
    const power = Number(number) * ({ k: 1e3, m: 1e6, b: 1e9, t: 1e12 }[match[2].toLowerCase()] || 1);
    return Number.isFinite(power) && power > 0 ? power : null;
  }

  function simulate(catalog, item, power, current, target) {
    const max = catalog.maxByGrade[item?.[3]];
    if (!Number.isFinite(power) || power <= 0 || !Number.isSafeInteger(max) ||
        !Number.isInteger(current) || !Number.isInteger(target) ||
        current < 0 || target < 0 || current > max || target > max) return null;
    const base = power / (1 + catalog.strengthPerTier * current);
    const result = base * (1 + catalog.strengthPerTier * target);
    if (!Number.isFinite(result)) return null;
    const effect = catalog.effects[item[2]];
    return { base, power: result, difference: result - power, max,
      effect: effect ? { name: effect.nome, chance: catalog.effectPerTier * target } : null };
  }

  function search(catalog, query) {
    const normalize = value => String(value).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
    const needle = normalize(query);
    if (needle.length < 2) return [];
    return catalog.items.filter(item => normalize(item[1]).includes(needle) || normalize(item[0]).includes(needle))
      .sort((a, b) => Number(normalize(b[1]) === needle) - Number(normalize(a[1]) === needle))
      .slice(0, 100);
  }
  return { parsePower, simulate, search };
})();

if (typeof document !== 'undefined') {
  const dialog = document.querySelector('#forge-dialog');
  const catalog = globalThis.RubiniForgeCatalog;
  const forge = globalThis.RubiniForge;
  const query = document.querySelector('#forge-query');
  const suggestions = document.querySelector('#forge-options');
  const power = document.querySelector('#forge-power');
  const current = document.querySelector('#forge-current');
  const target = document.querySelector('#forge-target');
  const account = document.querySelector('#forge-account');
  const accountField = document.querySelector('#forge-account-field');
  const output = document.querySelector('#forge-result');
  const grades = { comum: 'Comum', incomum: 'Incomum', raro: 'Raro', epico: 'Épico',
    dourado: 'Lendário', sanguine: 'Sanguine', grand_sanguine: 'Grand Sanguine' };
  const slots = { arma: 'Arma', escudo: 'Escudo', capacete: 'Capacete', armadura: 'Armadura',
    calca: 'Calça', bota: 'Bota', amuleto: 'Amuleto', anel: 'Anel' };
  const format = value => new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 2 }).format(value);
  let matches = [], selected = null, active = -1;
  function closeSuggestions() {
    suggestions.hidden = true; active = -1;
    query.setAttribute('aria-expanded', 'false');
    query.removeAttribute('aria-activedescendant');
  }
  function choose(item) {
    selected = item; query.value = item[1];
    closeSuggestions(); output.replaceChildren();
  }
  function refreshItems() {
    selected = null; active = -1; output.replaceChildren();
    matches = forge.search(catalog, query.value);
    suggestions.replaceChildren();
    matches.forEach((item, index) => {
      const option = document.createElement('div');
      option.className = 'loot-option'; option.id = 'forge-option-' + index;
      option.setAttribute('role', 'option'); option.setAttribute('aria-selected', 'false');
      option.textContent = item[1] + ' · ' + (grades[item[3]] || item[3]) + ' · ' + (slots[item[2]] || item[2]);
      option.onpointerdown = event => event.preventDefault();
      option.onclick = () => choose(item);
      suggestions.append(option);
    });
    suggestions.hidden = !matches.length;
    query.setAttribute('aria-expanded', String(!!matches.length));
    query.removeAttribute('aria-activedescendant');
  }
  function highlight(index) {
    active = index;
    [...suggestions.children].forEach((option, i) => option.setAttribute('aria-selected', String(i === index)));
    query.setAttribute('aria-activedescendant', 'forge-option-' + index);
    suggestions.children[index]?.scrollIntoView({ block: 'nearest' });
  }
  let revision = 0;
  async function loadAccounts() {
    const previous = account.value;
    try {
      const accounts = (await window.rubiniManager.request('accounts')).filter(a => a.identity?.connected);
      account.replaceChildren();
      for (const entry of accounts) {
        const option = document.createElement('option');
        option.value = entry.id; option.textContent = entry.displayName; account.append(option);
      }
      if (accounts.some(a => a.id === previous)) account.value = previous;
      accountField.hidden = accounts.length < 2;
    } catch { account.replaceChildren(); accountField.hidden = true; }
  }
  document.querySelector('#open-forge').onclick = () => {
    dialog.showModal(); query.focus(); void loadAccounts();
  };
  document.querySelector('#close-forge').onclick = () => dialog.close();
  query.oninput = refreshItems;
  query.onblur = closeSuggestions;
  query.onkeydown = event => {
    if (suggestions.hidden) return;
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeSuggestions(); }
    else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      highlight(event.key === 'ArrowDown' ? (active + 1) % matches.length
        : (active <= 0 ? matches.length - 1 : active - 1));
    } else if (event.key === 'Enter' && active >= 0) {
      event.preventDefault(); choose(matches[active]);
    }
  };
  function clearResult() { revision++; output.replaceChildren(); }
  query.addEventListener('input', clearResult);
  for (const field of [power, current, target, account]) field.oninput = clearResult;
  document.querySelector('#forge-form').onsubmit = async event => {
    event.preventDefault();
    const version = ++revision;
    output.replaceChildren();
    const item = selected;
    const value = forge.parsePower(power.value);
    const result = item && forge.simulate(catalog, item, value, current.valueAsNumber, target.valueAsNumber);
    function line(tag, text) {
      const node = document.createElement(tag); node.textContent = text; output.append(node);
    }
    if (!result) {
      line('p', 'Selecione um item e informe um poder positivo e tiers válidos para a raridade.');
      return;
    }
    line('h3', item[1] + ' · Tier ' + target.value);
    line('p', 'Poder projetado: ' + format(result.power));
    if (!account.value) {
      line('small', 'Conecte uma conta para comparar com o item equipado na classe compatível.');
      return;
    }
    line('small', 'Consultando o equipamento atual…');
    const note = output.lastElementChild;
    try {
      const response = await window.rubiniManager.request('accounts/' + account.value + '/forge', {
        itemId: item[0], power: value, current: Number(current.value), target: Number(target.value)
      });
      if (version !== revision) return;
      note.remove();
      const labels = { dano_por_s: 'Dano / s', resistencia: 'Resistência', vida: 'Vida', critico: 'Crítico',
        critico_x: 'Multiplicador crítico', velocidade: 'Velocidade', area: 'Área', cura: 'Cura',
        andar: 'Movimento', furia_espera_s: 'Recarga de Fury' };
      const display = (n, unit) => unit === 'parte' ? format(n * 100) + '%' :
        format(n) + (unit === 'vezes' ? '×' : unit === 'segundos' ? ' s' : '');
      for (const comparison of response.comparisons) {
        line('h3', comparison.hero);
        const damage = comparison.changes.find(change => change.status === 'dano_por_s');
        const delta = damage?.before > 0 ? (damage.after / damage.before - 1) * 100 : null;
        const summary = document.createElement('strong');
        summary.className = 'forge-damage-change ' + (delta > 0 ? 'gain' : delta < 0 ? 'loss' : '');
        summary.textContent = delta === null ? (damage ? 'Dano/s sem referência percentual' : 'Dano/s indisponível') :
          delta === 0 ? 'Dano/s sem alteração' :
          (delta > 0 ? '+' : '') + format(delta) + '% de dano/s';
        output.append(summary);
        const table = document.createElement('table'); table.className = 'forge-comparison';
        function row(values, header = false) {
          const tr = document.createElement('tr');
          for (const value of values) {
            const cell = document.createElement(header ? 'th' : 'td');
            cell.textContent = value; tr.append(cell);
          }
          table.append(tr);
        }
        row(['Atributo', 'Equipado', 'Alvo · T' + target.value], true);
        row(['Item', comparison.equipped?.name || 'Espaço vazio', item[1]]);
        row(['Poder', comparison.equipped ? format(comparison.equipped.power) : '—', format(result.power)]);
        const changes = new Map(comparison.changes.map(change => [change.status, change]));
        for (const status of new Set(['dano_por_s', 'resistencia', ...changes.keys()])) {
          const change = changes.get(status);
          row([labels[status] || status, change ? display(change.before, change.unit) : '—',
            change ? display(change.after, change.unit) : '—']);
        }
        output.append(table);
      }
      line('small', 'O cálculo desconsidera os modificadores dos slots das duas peças comparadas.');
    } catch (error) {
      if (version === revision) note.textContent = 'Comparação indisponível. ' + error.message;
    }
  };
}
