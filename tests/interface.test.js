import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { gradeCatalog } from '../src/loot.js';
import { offlineBoard } from '../src/legacy.js';
import { accountView } from '../src/accounts.js';

class Element {
  constructor(tag = 'div') { this.tag = tag; this.children = []; this.dataset = {}; this.attributes = {}; }
  append(...nodes) {
    for (const node of nodes) node.parentElement = this;
    this.children.push(...nodes);
  }
  replaceChildren(...nodes) { this.children = []; this.append(...nodes); }
  after(...nodes) {
    const siblings = this.parentElement.children;
    siblings.splice(siblings.indexOf(this) + 1, 0, ...nodes);
  }
  setAttribute(key, value) { this.attributes[key] = value; }
  removeAttribute(key) { delete this.attributes[key]; }
  get lastElementChild() { return this.children.at(-1); }
  get childElementCount() { return this.children.length; }
  querySelector(tag) {
    for (const child of this.children) {
      if (child.tag === tag) return child;
      const nested = child.querySelector?.(tag);
      if (nested) return nested;
    }
    return null;
  }
  querySelectorAll(tag) {
    return this.children.flatMap(child => [
      ...(child.tag === tag ? [child] : []), ...(child.querySelectorAll?.(tag) ?? [])
    ]);
  }
  matches() { return false; }
  showModal() { this.open = true; }
  close() { this.open = false; }
  focus() {}
  scrollIntoView(options) { this.scrollOptions = options; }
  get isConnected() { return true; }
  style = { setProperty() {} };
}

test('enfileira os sons de Legendary e Lucky Stone sem repetir a mesma contagem', async () => {
  const played = [];
  const context = vm.createContext({ Audio: class {
    constructor(file) { this.file = file; }
    async play() { played.push(this.file); this.onended(); }
  } });
  const app = await readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  vm.runInContext(app.slice(app.indexOf('const dropSounds ='), app.indexOf('async function refresh()')), context);
  const accounts = [{ id: 'a', legendaryAlerts: 1, luckyStoneAlerts: 1 }, { id: 'b', luckyStoneAlerts: 1 }];
  context.playDropAlerts(accounts);
  context.playDropAlerts(accounts);
  await vm.runInContext('dropPlayback', context);
  assert.deepEqual(played, ['assets/legendary.mp3', 'assets/lucky-stone.mp3', 'assets/lucky-stone.mp3']);
});

test('interface alterna contas e seções sem reconstruir controles a cada atualização', async () => {
  const nodes = new Map();
  const rootClasses = new Set();
  const document = {
    documentElement: { classList: { toggle(name, enabled) {
      if (enabled) rootClasses.add(name);
      else rootClasses.delete(name);
    } } },
    querySelector: selector => {
      if (!nodes.has(selector)) nodes.set(selector, new Element());
      return nodes.get(selector);
    },
    createElement: tag => new Element(tag),
    createTextNode: text => ({ textContent: text }),
    activeElement: null
  };
  const accounts = ['a', 'b'].map(id => ({ id, displayName: id, furyEnabled: true,
    identity: { connected: true, nickname: id, characters: [], tierCatalog: [] } }));
  const calls = [];
  let search;
  let liveRows = [];
  let failUpdate = false;
  const context = vm.createContext({ document, Intl, Date, Map, Set, JSON, structuredClone, setInterval() {},
    setTimeout: task => { search = task; }, clearTimeout() {},
    window: { rubiniManager: {
      updateInfo: async () => ({ version: '1.0.2', canInstall: false }),
      onUpdate() {},
      request: async (route, body) => {
        calls.push(route);
        if (route === 'accounts/b/legacy' && body.action === 'presetDefaults') {
          return [['dano', 'xp'], ['slot'], ['po']];
        }
        if (route === 'history/live') return liveRows;
        if (route === 'accounts/b/legacy' && body.action === 'priorities') {
          accounts[1].legacyPriorities = structuredClone(body.priorities);
          return { ok: true };
        }
        if (route === 'accounts/b/loot') {
          if (body.catalog) return body.grade
            ? { items: [{ id: 'shield', name: 'Soulbastion' }, { id: 'other', name: 'Outro' }] }
            : { grades: gradeCatalog(), slots: [{ id: 'escudo', name: 'Escudo' }] };
          if (body.itemId) return { item: { id: body.itemId, name: 'Soulbastion' }, heroes: [], sources: [] };
          return body.grades ? { grades: gradeCatalog() } : { items: [boots] };
        }
        if (route === 'accounts/b/update') {
          if (failUpdate) throw new Error('Erro de gravação');
          Object.assign(accounts[1], structuredClone(body));
        }
        return route === 'accounts' ? accounts : route === 'discovery' ? { status: 'Ativo' } : [];
      }
    } } });
  vm.runInContext(await readFile(new URL('../public/app.js', import.meta.url), 'utf8'), context);
  await vm.runInContext('refresh()', context);
  accounts[0].identity.berserk = 2;
  await vm.runInContext('refresh()', context);
  assert.equal(rootClasses.has('berserk-mode'), true);
  accounts[0].identity.berserk = 1;
  await vm.runInContext('refresh()', context);
  assert.equal(rootClasses.has('berserk-mode'), false);
  const automationPanel = nodes.get('#accounts').children[0];
  assert.equal(automationPanel.children.some(item => item.className === 'hunt-indicator'), false);
  automationPanel.children[1].children[1].onclick();
  const panel = nodes.get('#accounts').children[0];
  accounts[0].clicks = 12;
  accounts[0].identity.hunts = {
    current: 2, seconds: 120, clears: 2, deaths: 0, safe: true,
    session: { average: { exp: 5520, gold: 4800, bag: 30, clearSeconds: 12 } },
    exp: { phase: 66, rate: 72030, currentRate: 5520, instantRate: 5000, measured: true, margin: 0.15 },
    gold: { phase: 41, rate: 15000, currentRate: 4800, instantRate: 4500, margin: 0.15 }, bag: { phase: 12, rate: 75, currentRate: 30, instantRate: 25, margin: 0.15 }
  };
  await vm.runInContext('refresh()', context);
  assert.equal(nodes.get('#accounts').children[0], panel);
  const indicator = nodes.get('#account-analyzer').children[0];
  const descendants = node => [node, ...(node.children || []).flatMap(descendants)];
  assert.equal(indicator.className, 'account-analyzer');
  const values = () => descendants(indicator).filter(node => node.tag === 'strong').map(node => node.textContent);
  assert.deepEqual(values(), ['5.000', '5.520', '4.500', '4.800', '25', '30']);
  accounts[0].identity.berserk = 2;
  await vm.runInContext('refresh()', context);
  assert.equal(rootClasses.has('berserk-mode'), true);
  accounts[0].identity.berserk = 1;
  await vm.runInContext('refresh()', context);
  assert.equal(rootClasses.has('berserk-mode'), false);
  accounts[0].huntMode = 'bag';
  accounts[0].owlEnabled = true;
  accounts[0].identity.owl = { available: true, seconds: 10500, price: 56000 };
  accounts[0].identity.clover = { available: true, seconds: 0, price: 56000 };
  accounts[0].cloverEnabled = true;
  await vm.runInContext('refresh()', context);
  const blessings = nodes.get('#account-analyzer').children[0].children.slice(-3);
  assert.match(blessings[0].textContent, /Coruja.*1h ao expirar/);
  assert.match(blessings[1].textContent, /Trevo.*1h ao expirar/);
  accounts[0].huntMode = 'off';
  await vm.runInContext('refresh()', context);
  assert.match(nodes.get('#account-analyzer').children[0].children.at(-3).textContent, /1h ao expirar/);
  assert.equal(vm.runInContext('phaseLabel(12, 5)', context), 'Episódio 3 · Fase 2');
  assert.match(vm.runInContext("terminalLine({ type: 'action', action: 'bags_drop', details: { bagId: 41927, items: [{ name: 'Cobra Hood', power: 4500, slots: 2 }] } })", context),
    /Bag #41927 · Itens · Cobra Hood · 4.500 de poder · 2 slots/);
  assert.match(vm.runInContext("terminalLine({ type: 'action', action: 'bags_improvement', details: { phase: 114, perEpisode: 10, remaining: 1, available: true } })", context),
    /Contador de melhoria.*Episódio 12 · Fase 4.*Falta 1 bag/);
  assert.match(vm.runInContext("terminalLine({ type: 'action', action: 'hunt_exp', details: { phase: 10, perEpisode: 5 } })", context),
    /Episódio 2 · Fase 5/);
  assert.match(vm.runInContext("terminalLine({ type: 'action', action: 'live_word', status: 'ok', details: { text: 'Golden Boots', confidence: 94, elapsed: 251, points: 50 } })", context),
    /Palavra da live · Acerto confirmado · Palavra · Golden Boots · Confiança OCR · 94% · Envio em 251 ms · \+50 pontos/);
  assert.match(vm.runInContext("terminalLine({ type: 'action', action: 'live_word', status: 'erro de leitura', details: { reason: 'Confiança insuficiente.' } })", context),
    /erro de leitura · Confiança insuficiente/);
  assert.doesNotMatch(vm.runInContext("terminalLine({ type: 'action', action: 'live_word', status: 'errou', details: { text: 'Teste', elapsed: 100, points: 0 } })", context),
    /pontos/);
  nodes.get('#accounts').children[0].children[1].children[1].onclick();
  const hunt = nodes.get('#accounts').children[0].children[2].children[0];
  assert.deepEqual(hunt.children[1].children.map(choice => choice.textContent), ['Hunt por XP', 'Hunt por Gold', 'Hunt por Bag', 'Por Bestiário', 'Por Melhoria', 'Baús X-10']);
  assert.equal(hunt.lastElementChild.querySelector('input').type, 'checkbox');
  context.restoredAccount = accountView({ ...accounts[0], farmImprovement: true, clearPhase: 'won' },
    { farmImprovement: { active: true, status: 'Aguardando bag' } });
  const restoredPhaseCard = vm.runInContext('farmImprovementSetting(restoredAccount)', context);
  assert.deepEqual(descendants(restoredPhaseCard).filter(node => node.tag === 'input').map(input => input.checked), [false, true]);
  const phaseCard = vm.runInContext("farmImprovementSetting({ ...currentAccount, farmImprovement: true, clearPhase: 'latest' })", context);
  const phaseChecks = descendants(phaseCard).filter(node => node.tag === 'input');
  assert.equal(phaseChecks.length, 2);
  assert.deepEqual(phaseChecks.map(input => input.checked), [true, false]);
  phaseChecks[1].checked = true;
  const switching = phaseChecks[1].onchange();
  assert.deepEqual(phaseChecks.map(input => input.checked), [false, true]);
  assert.equal(phaseChecks.some(input => input.disabled), false);
  await switching;
  phaseChecks[0].checked = true;
  await phaseChecks[0].onchange();
  assert.deepEqual(phaseChecks.map(input => input.checked), [true, false]);
  phaseChecks[1].checked = true;
  await phaseChecks[1].onchange();
  phaseChecks[1].checked = false;
  await phaseChecks[1].onchange();
  assert.deepEqual(phaseChecks.map(input => input.checked), [false, false]);
  assert.equal(phaseCard.lastElementChild.tag, 'p');
  hunt.children[1].children[1].onclick();
  assert.equal(hunt.lastElementChild.querySelector('input').type, 'checkbox');
  assert.equal(hunt.lastElementChild.lastElementChild.textContent, 'Ativar Hunt por Gold');
  hunt.children[1].children[2].onclick();
  assert.equal(hunt.lastElementChild.querySelector('input'), null);
  assert.equal(hunt.lastElementChild.lastElementChild.textContent, 'Ativar Hunt por Bag');
  hunt.children[1].children[3].onclick();
  assert.equal(hunt.lastElementChild.lastElementChild.textContent, 'Ativar Por Bestiário');
  assert.equal(hunt.lastElementChild.querySelector('input'), null);
  hunt.children[1].children[4].onclick();
  const upgrade = hunt.lastElementChild.querySelector('form');
  assert.equal(upgrade.children[0].lastElementChild.placeholder, 'Wand of Defiance');
  assert.equal(upgrade.children[1].lastElementChild.placeholder, 'Cobra Wand');
  assert.equal(upgrade.children[2].lastElementChild.placeholder, '7-5');
  assert.equal(upgrade.children[4].lastElementChild.placeholder, 'Última fase liberada');
  assert.equal(upgrade.lastElementChild.textContent, 'Ativar Por Melhoria');
  accounts[0].identity.locked = [{ name: 'Cobra Wand', hero: 'Sorcerer', power: '1.880', family: 'arma' }];
  accounts[0].identity.equipment = [
    { name: 'Lion Spangenhelm', family: 'capacete' },
    { name: 'Cobra Wand', family: 'arma' }
  ];
  accounts[0].identity.maximum = 78;
  accounts[0].identity.perEpisode = 10;
  await vm.runInContext('refresh()', context);
  const catalog = upgrade.children.find(child => child.id === 'upgrade-equipment');
  assert.equal(upgrade.children[0].lastElementChild.attributes.list, catalog.id);
  assert.equal(upgrade.children[1].lastElementChild.attributes.list, catalog.id);
  assert.deepEqual(catalog.children.map(item => item.value), ['Lion Spangenhelm', 'Cobra Wand']);
  assert.equal(catalog.children[0].label, 'capacete');
  assert.match(catalog.children[1].label, /arma.*Travado/);
  assert.equal(upgrade.children[6].children[0].value, '8-8');
  assert.equal(upgrade.children[6].children[5].value, '8-3');
  nodes.get('#account-nav').children[1].onclick();
  assert.notEqual(nodes.get('#accounts').children[0], panel);
  assert.equal(nodes.get('#account-analyzer').children[0].children[1].textContent, 'Aguardando jogo');
  const tabs = nodes.get('#accounts').children[0].children[1];
  tabs.children[2].onclick();
  assert.equal(tabs.children[2].textContent, 'Personagens');
  assert.equal(vm.runInContext('selectedId', context), 'b');
  assert.equal(vm.runInContext('activeTab', context), 'heroes');
  await vm.runInContext("openBrowser('b')", context);
  assert.equal(calls.at(-1), 'accounts/b/open');
  tabs.children[1].onclick();
  const nextHunt = nodes.get('#accounts').children[0].children[2].children[0];
  nextHunt.children[1].children[4].onclick();
  const settings = nextHunt.querySelector('form');
  settings.children[0].lastElementChild.value = ' Wand of Defiance ';
  settings.children[1].lastElementChild.value = 'Cobra Wand';
  await settings.onsubmit({ preventDefault() {} });
  assert.equal(accounts[1].huntMode, 'upgrade');
  assert.deepEqual(accounts[1].upgrade, { food: 'Wand of Defiance', target: 'Cobra Wand' });
  assert.equal(accounts[0].huntMode, 'off');
  const activeHunt = nodes.get('#accounts').children[0].children[2].children[0];
  const activeForm = activeHunt.querySelector('form');
  assert.equal(activeForm.lastElementChild.textContent, 'Salvar alterações');
  activeForm.children[2].lastElementChild.value = '6-4';
  activeForm.children[4].lastElementChild.value = '8-3';
  await activeForm.onsubmit({ preventDefault() {} });
  assert.equal(accounts[1].upgrade.phase, '8-3');
  assert.equal(accounts[1].upgrade.farmPhase, '6-4');
  const savedForm = nodes.get('#accounts').children[0].children.find(item => item.className === 'workspace-content').querySelector('form');
  assert.equal(savedForm.children[2].lastElementChild.value, '6-4');
  assert.equal(savedForm.children[4].lastElementChild.value, '8-3');
  savedForm.children[2].lastElementChild.value = '';
  savedForm.children[4].lastElementChild.value = '';
  await savedForm.onsubmit({ preventDefault() {} });
  assert.equal(accounts[1].upgrade.phase, undefined);
  assert.equal(accounts[1].upgrade.farmPhase, undefined);
  const automatic = nodes.get('#accounts').children[0].children.find(item => item.className === 'workspace-content').querySelector('form');
  for (const index of [3, 5]) {
    const check = automatic.children[index].children[0];
    check.checked = true;
    check.onchange();
    assert.equal(automatic.children[index - 1].lastElementChild.disabled, true);
  }
  await automatic.onsubmit({ preventDefault() {} });
  assert.equal(accounts[1].upgrade.farmPhase, 'gold');
  assert.equal(accounts[1].upgrade.phase, 'latest');
  const restored = nodes.get('#accounts').children[0].children.find(item => item.className === 'workspace-content').querySelector('form');
  assert.equal(restored.children[3].children[0].checked, true);
  assert.equal(restored.children[5].children[0].checked, true);
  await activeHunt.children[3].onclick();
  assert.equal(accounts[1].huntMode, 'off');

  const boots = { id: 'boots', name: 'Botas' };
  const helmet = { id: 'helmet', name: 'Capacete' };
  accounts[1].inventoryRules = {
    sell: { allow: [boots], deny: [helmet], tier10: true },
    dismantle: { allow: [helmet], deny: [boots], tier10: false }
  };
  await vm.runInContext("openInventoryRules(currentAccount, 'sell')", context);
  const dialog = nodes.get('#inventory-dialog');
  const copy = dialog.children[1].lastElementChild;
  assert.equal(copy.textContent, 'Copiar lista para Desmanchar');
  await copy.onclick();
  assert.deepEqual(accounts[1].inventoryRules.dismantle.deny, [helmet]);
  assert.equal(copy.textContent, 'Copiar lista para Vender');
  const content = dialog.children[3];
  const section = content.children[2].children[0];
  const rows = section.children[1];
  assert.equal(rows.lastElementChild.children[0].textContent, 'Capacete');
  const form = section.lastElementChild;
  const input = form.querySelector('input');
  input.value = 'Botas';
  input.oninput();
  await search();
  form.lastElementChild.querySelector('button').onclick();
  await form.onsubmit({ preventDefault() {} });
  assert.deepEqual(accounts[1].inventoryRules.dismantle.deny, [helmet, boots]);
  const footer = dialog.lastElementChild;
  assert.equal(footer.children[0].textContent, 'Regras salvas');
  failUpdate = true;
  await rows.lastElementChild.lastElementChild.onclick();
  assert.equal(footer.children[1].hidden, false);
  failUpdate = false;
  await footer.children[1].onclick();
  assert.deepEqual(accounts[1].inventoryRules.dismantle.deny, [helmet]);
  assert.equal(footer.children[1].hidden, true);
  const grades = () => content.children[1].lastElementChild.children;
  assert.equal(grades()[4].textContent, 'Legendary');
  await grades()[4].onclick();
  assert.deepEqual(accounts[1].inventoryRules.dismantle.deny, [helmet, { grade: 'dourado' }]);
  await copy.onclick();
  assert.deepEqual(accounts[1].inventoryRules.sell.deny, [helmet, { grade: 'dourado' }]);
  await grades()[3].onclick();
  assert.deepEqual(accounts[1].inventoryRules.sell.deny, [helmet, { grade: 'epico' }]);
  assert.equal(grades().filter(button => button.attributes['aria-pressed'] === 'true').length, 1);
  await grades()[3].onclick();
  assert.deepEqual(accounts[1].inventoryRules.sell.deny, [helmet]);
  const legacySource = await readFile(new URL('../public/legacy.js', import.meta.url), 'utf8');
  vm.runInContext(legacySource, context);
  accounts[1].identity.legacy = { ...structuredClone(offlineBoard), points: 42, free: 41 };
  accounts[1].identity.legacy.tiles[3].active = true;
  const legacy = vm.runInContext('legacyPanel(currentAccount)', context);
  const priorities = legacy.children.find(node => node.className === 'legacy-priorities');
  const check = (group, index) => priorities.children[group].lastElementChild.children[index].querySelector('input');
  check(0, 0).checked = true;
  const saving = check(0, 0).onchange();
  check(0, 2).checked = true;
  check(0, 2).onchange();
  check(2, 3).checked = true;
  check(2, 3).onchange();
  await saving;
  assert.deepEqual(accounts[1].legacyPriorities, [['dano', 'xp'], [], ['sorte'], []]);
  vm.runInContext('legacyViews.clear()', context);
  const reopened = vm.runInContext('legacyPanel(currentAccount)', context);
  const groups = reopened.children.find(node => node.className === 'legacy-priorities');
  assert.equal(groups.children[0].children[0].lastElementChild.textContent, 'Dano · XP');
  assert.equal(groups.children[2].children[0].lastElementChild.textContent, 'Loot Luck');
  const selected = [2, 3, 7, 8, 9, 10, 12, 13, 15, 18, 27, 31, 32, 35, 38, 39, 40, 46, 50, 59, 61, 70];
  accounts[1].identity.legacy.tiles.forEach(tile => { tile.active = selected.includes(tile.id); });
  accounts[1].identity.legacy.free = 13;
  accounts[1].legacyPriorities = [[], [], [], []];
  vm.runInContext('legacyViews.clear()', context);
  const empty = vm.runInContext('legacyPanel(currentAccount)', context);
  const suggest = empty.children.flatMap(node => node.children).find(node => node.textContent === 'Sugerir pelas casas acesas');
  assert.equal(suggest.hidden, false);
  await suggest.onclick();
  assert.deepEqual(accounts[1].legacyPriorities, [
    ['dano'], ['xp'], ['slot', 'valioso', 'sorte', 'bag_dupla', 'rally_dura'], ['andar']
  ]);
  assert.equal(suggest.hidden, true);
  const distribution = empty.querySelector('select');
  assert.deepEqual(distribution.children.map(option => option.value), ['custom', 'xp', 'gold', 'boss']);
  distribution.value = 'boss';
  await distribution.onchange();
  assert.equal(empty.children.find(node => node.className === 'legacy-priorities').hidden, false);
  const simulate = descendants(empty).find(node => node.textContent === 'Simular distribuição');
  assert.equal(simulate.disabled, false);
  distribution.value = 'custom';
  distribution.onchange();
  assert.equal(empty.children.find(node => node.className === 'legacy-priorities').hidden, false);
  const options = { nodes: { cost: 100, removed: 1, added: 1 }, reset: { cost: 300, removed: 3, added: 3 } };
  const request = context.window.rubiniManager.request;
  context.window.rubiniManager.request = async (route, body) => body.action === 'quote' ? {
    quote: 'quote', montage: 0, balance: 500, price: 100,
    destinations: [{ number: 0, ...options }, { number: 2, ...options, nodes: { cost: 0, removed: 0, added: 3 } }]
  } : body;
  const confirmation = vm.runInContext("confirmLegacy('accounts/b/legacy', 'simulation', 'b')", context);
  await new Promise(setImmediate);
  const legacyDialog = nodes.get('#legacy-apply');
  const confirm = legacyDialog.lastElementChild.lastElementChild;
  assert.equal(confirm.disabled, true);
  const destination = legacyDialog.querySelector('select');
  assert.deepEqual(destination.children.map(option => option.value), ['', '0', '2']);
  destination.value = '2';
  destination.onchange();
  assert.equal(confirm.disabled, false);
  await confirm.onclick();
  assert.deepEqual(structuredClone(await confirmation), { action: 'apply', quote: 'quote', method: 'nodes', montage: 2 });
  context.window.rubiniManager.request = request;
  vm.runInContext(await readFile(new URL('../public/skills.js', import.meta.url), 'utf8'), context);
  accounts[1].identity.characters = [{ name: 'Knight' }, { name: 'Paladin' }];
  accounts[1].identity.tierCatalog = [{ hero: 'Monk', slots: [] }];
  await vm.runInContext('refresh()', context);
  const skillsTab = nodes.get('#accounts').children[0].children[1].children.find(tab => tab.textContent === 'Habilidades');
  skillsTab.onclick();
  const skills = nodes.get('#accounts').children[0].children.find(item => item.className === 'workspace-content').children[0];
  assert.equal(skills.children[1].children.length, 1);
  const build = skills.children[1].lastElementChild.lastElementChild;
  assert.deepEqual(build.children.map(option => option.textContent), ['Boss – Dano', 'Boss – Defesa', 'Hunt – Dano', 'Hunt – Defesa', 'Sustain', 'Personalizar por fase']);
  assert.equal(build.value, 'boss-damage');
  context.phaseAccount = { id: 'phase-default-test', identity: { connected: true, maximum: 180,
    perEpisode: 10, currentPhase: 171, characters: [{ name: 'Knight' }] } };
  const phasePanel = vm.runInContext('skillsPanel(phaseAccount)', context);
  const choices = phasePanel.children[1];
  const phaseBuild = choices.children[0].children[0];
  phaseBuild.value = 'hunt-hybrid';
  phaseBuild.onchange();
  const episodeSelect = choices.children[1].children[0];
  const stageSelect = choices.children[2].children[0];
  assert.equal(episodeSelect.value, '18');
  assert.equal(stageSelect.value, '1');
  episodeSelect.value = '16';
  episodeSelect.onchange();
  stageSelect.value = '7';
  stageSelect.onchange();
  context.phaseAccount.identity.currentPhase = 172;
  vm.runInContext('liveBindings.at(-1)(phaseAccount)', context);
  assert.equal(stageSelect.value, '7');
  phaseBuild.value = 'sustain';
  phaseBuild.onchange();
  phaseBuild.value = 'hunt-hybrid';
  phaseBuild.onchange();
  assert.equal(episodeSelect.value, '18');
  assert.equal(stageSelect.value, '2');
  const stats = { clearSeconds: 100, cooldownSeconds: 120, minimumLife: 500, safe: true, dps: 10 };
  const hero = { hero: 'Knight', points: 1, current: { muralha: 1, furia: 0 },
    rows: ['muralha', 'furia'].map(name => ({ name, nodes: [] })) };
  const levels = [
    { level: 0, after: stats, targets: [hero.current] },
    { level: 1, after: { ...stats, clearSeconds: 90, safe: false }, targets: [{ muralha: 0, furia: 1 }] }
  ];
  let simulations = 0;
  context.window.rubiniManager.request = async () => {
    simulations++;
    return { build: 'hunt-hybrid', lineup: ['Knight'], heroes: [hero], levels, before: stats,
      referencePhase: 172, perEpisode: 10, cooldown: 65, tested: 2 };
  };
  await phasePanel.children[2].onclick();
  const slider = phasePanel.querySelector('input');
  assert.equal(slider.value, '0');
  slider.value = '1';
  slider.oninput();
  assert.match(phasePanel.children[3].textContent, /ultrapassa/);
  assert.equal(phasePanel.querySelector('small').textContent, '1 → 0 pontos');
  slider.value = '0';
  slider.oninput();
  assert.equal(phasePanel.querySelector('small').textContent, '1 → 1 pontos');
  assert.equal(simulations, 1);
  context.window.rubiniManager.request = request;
  const loot = vm.runInContext('lootPanel(currentAccount)', context);
  await new Promise(setImmediate);
  const explorer = loot.children.find(node => node.className === 'loot-explorer');
  explorer.children.find(node => node.className === 'inventory-grade-buttons').children[0].onclick();
  explorer.children.find(node => node.className === 'loot-filters').children[0].onclick();
  await new Promise(setImmediate);
  let cards = explorer.children.find(node => node.className === 'loot-grid').children;
  cards[0].onclick();
  await new Promise(setImmediate);
  cards = explorer.children.find(node => node.className === 'loot-grid').children;
  assert.equal(cards[0].attributes['aria-pressed'], 'true');
  assert.equal(cards[1].attributes['aria-pressed'], 'false');
  cards[1].onclick();
  cards = explorer.children.find(node => node.className === 'loot-grid').children;
  assert.equal(cards[0].attributes['aria-pressed'], 'false');
  assert.equal(cards[1].attributes['aria-pressed'], 'true');
  await document.querySelector('#jump-terminal').onclick();
  assert.equal(document.querySelector('.terminal').hidden, false);
  assert.equal(vm.runInContext('activeTab', context), 'logs');
  assert.equal(nodes.get('#accounts').children[0].children[1].children.at(-1).textContent, 'Logs');
  const terminal = document.querySelector('#terminal-output');
  const follow = document.querySelector('#terminal-follow');
  Object.assign(terminal, { clientHeight: 100, scrollHeight: 400, scrollTop: 300 });
  terminal.onscroll();
  assert.equal(follow.checked, true);
  terminal.scrollTop = 140;
  terminal.onscroll();
  assert.equal(follow.checked, false);
  liveRows = [
    { id: '1', accountId: 'a', account: 'Hespert', at: '2026-12-29T10:59:57Z', type: 'clear', phase: 76 },
    { id: '2', accountId: 'a', account: 'Hespert', at: '2026-12-29T11:00:12Z', type: 'clear', phase: 131 }
  ];
  await vm.runInContext('refreshTerminal()', context);
  assert.equal(terminal.scrollTop, 140);
  assert.match(terminal.children[0].textContent, /Episódio 8 · Fase 6/);
  assert.match(terminal.lastElementChild.textContent, /Episódio 14 · Fase 1/);
  await document.querySelector('#jump-terminal').onclick();
  assert.equal(follow.checked, true);
  assert.equal(terminal.scrollTop, terminal.scrollHeight);
  assert.equal(terminal.scrollOptions.block, 'end');
  terminal.scrollTop = 140;
  terminal.onscroll();
  await nodes.get('#accounts').children[0].children[1].children.at(-1).onclick();
  assert.equal(follow.checked, true);
  assert.equal(terminal.scrollTop, terminal.scrollHeight);
  terminal.scrollTop = 300;
  terminal.onscroll();
  assert.equal(follow.checked, true);
  nodes.get('#accounts').children[0].children[1].children[1].onclick();
  assert.equal(document.querySelector('.terminal').hidden, true);
});
