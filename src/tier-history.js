import { randomUUID } from 'node:crypto';
import { appendFile, mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';

// Separate from the rotating manager log. Each account keeps every tier record.
export class TierHistoryStore {
  constructor(directory, onChange = () => {}) {
    this.directory = directory;
    this.onChange = onChange;
    this.writes = new Map();
  }
  file(id) {
    if (!/^[a-f0-9-]+$/.test(id)) throw new Error('Conta inválida.');
    return path.join(this.directory, id + '.jsonl');
  }
  add(id, action) {
    const file = this.file(id);
    const { candidate: c, outcome, reason, spent, powerAfter, tierAfter, uncertain } = action;
    const number = value => Number.isFinite(value) ? value : null;
    const amounts = values => ({ moedas: number(values?.moedas), po: number(values?.po) });
    const entry = {
      id: randomUUID(), at: new Date().toISOString(),
      hero: c.hero, slot: c.slot, itemId: c.id, itemName: c.name || null,
      donorId: c.gasta, tierBefore: number(c.tier), tierAfter: number(tierAfter),
      powerBefore: number(c.power), powerAfter: number(powerAfter),
      chance: number(c.chance), cost: amounts(c.cost), spent: amounts(spent),
      status: outcome || (uncertain ? 'incerto' : action.ok ? 'enviado' : 'recusado'),
      reason: typeof reason === 'string' ? reason : null
    };
    const write = (this.writes.get(id) || Promise.resolve()).catch(() => {}).then(async () => {
      await mkdir(this.directory, { recursive: true });
      await appendFile(file, JSON.stringify(entry) + '\n', 'utf8');
      this.onChange(id);
      return entry;
    });
    this.writes.set(id, write);
    return write;
  }
  async list(id) {
    const file = this.file(id);
    await (this.writes.get(id) || Promise.resolve()).catch(() => {});
    let data;
    try { data = await readFile(file, 'utf8'); }
    catch (error) { if (error.code === 'ENOENT') return []; throw error; }
    return data.split('\n').filter(Boolean).flatMap(line => {
      try { return [JSON.parse(line)]; } catch { return []; }
    }).reverse();
  }
}
