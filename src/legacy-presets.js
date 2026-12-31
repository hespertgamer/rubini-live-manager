const presets = {
  xp: [['rally_dura', 'xp', 'alcance', 'dano', 'andar', 'valioso_degrau', 'sorte', 'vida'], ['slot', 'bau']],
  gold: [['rally_dura', 'xp', 'dano', 'slot', 'lucky', 'andar', 'sorte'], ['moedas'], ['bag_dupla', 'valioso'], ['bau']],
  boss: [['rally_dura', 'xp', 'dano', 'vida', 'slot', 'lucky', 'valioso_degrau', 'sorte'], ['levanta', 'andar'], ['po']]
};

export function legacyPreset(preset) {
  if (!Object.hasOwn(presets, preset)) throw new Error('Montagem inválida.');
  return structuredClone(presets[preset]);
}
