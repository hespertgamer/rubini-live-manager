// A short-lived click lease keeps pointer delivery and DOM fallback on the same target.
function prepareClick(resolve, token) {
  if (location.origin !== 'https://rubini.live' || !/^\/jogos\/?$/.test(location.pathname) || globalThis.__rubiniClickLease) return null;
  const target = resolve();
  if (!target) return null;
  const doc = target.ownerDocument;
  const frame = doc.defaultView?.frameElement;
  const rect = target.getBoundingClientRect();
  const frameRect = frame?.getBoundingClientRect();
  const localX = rect.left + rect.width / 2, localY = rect.top + rect.height / 2;
  const x = localX + (frameRect ? frameRect.left + frame.clientLeft : 0);
  const y = localY + (frameRect ? frameRect.top + frame.clientTop : 0);
  const hit = doc.elementFromPoint(localX, localY);
  const outerHit = document.elementFromPoint(x, y);
  const pointerReady = !!hit && (hit === target || target.contains(hit)) &&
    (frame ? outerHit === frame : outerHit === hit || target.contains(outerHit));
  const lease = { token, target, delivered: false, expired: false };
  const guard = event => {
    if (resolve() !== target || !(event.target === target || target.contains(event.target))) {
      event.preventDefault(); event.stopImmediatePropagation(); return;
    }
    if (event.type === 'click') lease.delivered = true;
  };
  const types = ['pointerdown', 'mousedown', 'mouseup', 'click'];
  lease.cleanup = () => {
    types.forEach(type => doc.removeEventListener(type, guard, true));
    clearTimeout(lease.timer);
    if (globalThis.__rubiniClickLease === lease) delete globalThis.__rubiniClickLease;
  };
  lease.finish = () => {
    if (lease.delivered) { lease.cleanup(); return 'pointer'; }
    if (lease.expired) { lease.cleanup(); return 'uncertain'; }
    const current = resolve();
    lease.cleanup();
    if (current !== target || !target.isConnected) return 'unavailable';
    target.click();
    return 'dom-fallback';
  };
  globalThis.__rubiniClickLease = lease;
  types.forEach(type => doc.addEventListener(type, guard, true));
  lease.timer = setTimeout(() => { lease.expired = true; lease.cleanup(); }, 5000);
  return { x, y, pointerReady };
}

export async function clickWithFallback(socketUrl, resolver, dependencies = {}) {
  const socket = new WebSocket(socketUrl);
  let serial = 0;
  const pending = new Map();
  const opened = new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true });
    socket.addEventListener('error', () => reject(new Error('DevTools indisponível.')), { once: true });
  });
  socket.addEventListener('message', event => {
    const message = JSON.parse(event.data), request = pending.get(message.id);
    if (!request) return;
    pending.delete(message.id); clearTimeout(request.timer);
    if (message.error || message.result?.exceptionDetails) request.reject(new Error('Entrega do clique incerta.'));
    else request.resolve(message.result);
  });
  function send(method, params) {
    return new Promise((resolve, reject) => {
      const id = ++serial;
      const timer = setTimeout(() => { pending.delete(id); reject(new Error('Entrega do clique incerta.')); }, 4000);
      pending.set(id, { resolve, reject, timer });
      socket.send(JSON.stringify({ id, method, params }));
    });
  }
  const evaluate = async expression => (await send('Runtime.evaluate', { expression, returnByValue: true })).result?.value;
  const token = crypto.randomUUID();
  const declarations = Object.entries(dependencies).map(([name, fn]) => `const ${name} = ${fn};`).join('\n');
  const prepare = `(() => { ${declarations} const resolve = ${resolver}; return (${prepareClick})(resolve, ${JSON.stringify(token)}); })()`;
  try {
    await Promise.race([opened, new Promise((_, reject) => setTimeout(() => reject(new Error('DevTools indisponível.')), 4000).unref())]);
    const target = await evaluate(prepare);
    if (!target) return null;
    if (target.pointerReady) {
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: target.x, y: target.y });
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: target.x, y: target.y, button: 'left', clickCount: 1 });
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: target.x, y: target.y, button: 'left', clickCount: 1 });
    }
    const method = await evaluate(`(() => { const l = globalThis.__rubiniClickLease; return l?.token === ${JSON.stringify(token)} ? l.finish() : 'uncertain'; })()`);
    if (method === 'uncertain') throw new Error('Entrega do clique incerta; tentativa não repetida.');
    return method === 'unavailable' ? null : method;
  } finally {
    for (const request of pending.values()) { clearTimeout(request.timer); request.reject(new Error('DevTools encerrado.')); }
    socket.close();
  }
}
