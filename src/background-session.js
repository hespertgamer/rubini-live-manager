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
    const session = { socket, ready: new Promise(resolve => { complete = resolve; }) };
    this.sessions.set(address, session);
    const discard = () => {
      if (this.sessions.get(address) === session) this.sessions.delete(address);
      clearTimeout(timer);
      complete(false);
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

  release(address) {
    const session = this.sessions.get(address);
    if (!session) return;
    this.sessions.delete(address);
    try { session.socket.close(); } catch { /* Already closed. */ }
  }

  close() { for (const address of this.sessions.keys()) this.release(address); }
}
