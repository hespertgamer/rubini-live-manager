// Capture balances around a game command; missing values stay unknown.
export function spendingSnapshot(game) {
  const account = game.e?.conta;
  return Object.fromEntries(['moedas', 'po'].filter(key => Number.isFinite(account?.[key]))
    .map(key => [key, account[key]]));
}

export function spendingResult(before, game) {
  const balance = spendingSnapshot(game), spent = {};
  for (const key of Object.keys(balance)) {
    if (Number.isFinite(before[key])) spent[key] = Math.max(0, before[key] - balance[key]);
  }
  return { spent, balance };
}
