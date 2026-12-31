// Keep a DevTools session attached while a managed game is running. Focus
// emulation keeps Chromium's page visibility/animation scheduling active
// without activating its window or tab.
export class BackgroundSessions {
  constructor(Socket = globalThis.WebSocket) {
    this.Socket = Socket;
    this.sessions = new Map();
  }

  ensure(address) {
    let url;
    try { url = new URL(address); } catch { return Promise.resolve(false); }
    if (url.protocol !== 'ws:' || url.hostname !== '127.0.0.1' ||
        !url.pathname.startsWith('/devtools/page/')) return Promise.resolve(false);
    const existing = this.sessions.get(address);
    if (existing) return existing.ready;
    let socket;
    try { socket = new this.Socket(address); } catch { return Promise.resolve(false); }
    let complete;
    const session = { socket, ready: new Promise(resolve => { complete = resolve; }), nextId: 2, pending: new Map() };
    this.sessions.set(address, session);
    const discard = () => {
      if (this.sessions.get(address) === session) this.sessions.delete(address);
      clearTimeout(timer);
      complete(false);
      for (const { reject } of session.pending.values()) reject(new Error('Conexão DevTools encerrada.'));
      session.pending.clear();
      try { socket.close(); } catch { /* Already closed. */ }
    };
    const timer = setTimeout(discard, 5000);
    socket.addEventListener('open', () => {
      try {
        socket.send(JSON.stringify({ id: 1, method: 'Page.setWebLifecycleState', params: { state: 'active' } }));
        socket.send(JSON.stringify({ id: 2, method: 'Emulation.setFocusEmulationEnabled', params: { enabled: true } }));
      } catch { discard(); }
    });
    socket.addEventListener('message', event => {
      try {
        const message = JSON.parse(event.data);
        if (message.method === 'Runtime.bindingCalled' && message.params?.name === session.binding &&
            message.params.payload === 'history') {
          session.notify?.();
          return;
        }
        const pending = session.pending.get(message.id);
        if (pending) {
          session.pending.delete(message.id);
          if (message.error || message.result?.exceptionDetails) pending.reject(new Error('Falha na consulta DevTools.'));
          else pending.resolve(message.result);
          return;
        }
        if (message.id !== 2) return;
        if (message.error) { discard(); return; }
        clearTimeout(timer);
        complete(true);
      } catch { discard(); }
    });
    socket.addEventListener('error', discard);
    socket.addEventListener('close', discard);
    return session.ready;
  }

  async command(session, method, params = {}) {
    const id = ++session.nextId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        session.pending.delete(id);
        reject(new Error('Tempo limite do DevTools.'));
      }, 5000);
      session.pending.set(id, {
        resolve: result => { clearTimeout(timer); resolve(result); },
        reject: error => { clearTimeout(timer); reject(error); }
      });
      try { session.socket.send(JSON.stringify({ id, method, params })); }
      catch (error) {
        session.pending.delete(id);
        clearTimeout(timer);
        reject(error);
      }
    });
  }

  async observeHistory(address, notify) {
    const session = this.sessions.get(address);
    if (!session || !await session.ready) return null;
    session.notify = notify;
    if (!session.subscription) {
      session.binding = '__rubiniHistoryWake_' + Math.random().toString(36).slice(2);
      session.subscription = this.command(session, 'Runtime.enable')
        .then(() => this.command(session, 'Runtime.addBinding', { name: session.binding }))
        .then(() => session.binding)
        .catch(() => { session.subscription = null; return null; });
    }
    return session.subscription;
  }

  async evaluate(address, expression, { awaitPromise = false } = {}) {
    const session = this.sessions.get(address);
    if (!session || !await session.ready) throw new Error('Sessão DevTools indisponível.');
    const result = await this.command(session, 'Runtime.evaluate', { expression, returnByValue: true, awaitPromise });
    return result?.result?.value;
  }

  release(address) {
    const session = this.sessions.get(address);
    if (!session) return;
    this.sessions.delete(address);
    try { session.socket.close(); } catch { /* Already closed. */ }
  }

  close() { for (const address of this.sessions.keys()) this.release(address); }
}
