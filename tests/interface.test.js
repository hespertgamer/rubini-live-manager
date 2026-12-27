import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

class Element {
  constructor(tag = 'div') { this.tag = tag; this.children = []; this.dataset = {}; this.attributes = {}; }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = [...nodes]; }
  setAttribute(key, value) { this.attributes[key] = value; }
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
  matches() { return false; }
}

test('interface alterna contas e seções sem reconstruir controles a cada atualização', async () => {
  const nodes = new Map();
  const document = {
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
  const context = vm.createContext({ document, Intl, Date, Map, Set, JSON, setInterval() {},
    window: { rubiniManager: {
      updateInfo: async () => ({ version: '1.0.2', canInstall: false }),
      onUpdate() {},
      request: async route => {
        calls.push(route);
        return route === 'accounts' ? accounts : route === 'discovery' ? { status: 'Ativo' } : [];
      }
    } } });
  vm.runInContext(await readFile(new URL('../public/app.js', import.meta.url), 'utf8'), context);
  await vm.runInContext('refresh()', context);
  const panel = nodes.get('#accounts').children[0];
  accounts[0].clicks = 12;
  await vm.runInContext('refresh()', context);
  assert.equal(nodes.get('#accounts').children[0], panel);
  nodes.get('#account-nav').children[1].onclick();
  assert.notEqual(nodes.get('#accounts').children[0], panel);
  const tabs = nodes.get('#accounts').children[0].children[1];
  tabs.children[1].onclick();
  assert.equal(tabs.children[1].textContent, 'Personagens');
  assert.equal(vm.runInContext('selectedId', context), 'b');
  assert.equal(vm.runInContext('activeTab', context), 'heroes');
  await vm.runInContext("openBrowser('b')", context);
  assert.equal(calls.at(-1), 'accounts/b/open');
});
