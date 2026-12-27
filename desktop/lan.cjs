// The Windows app's door to the home network: other machines come in through a socket, and find the game by a shout every second.
// It only passes messages on. The game itself does all the thinking (src/net).
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const dgram = require('node:dgram');
const { WebSocketServer } = require('ws');

const PORT = 5210, SHOUT = 5209, MOST = 12;

/** This machine's addresses on its networks, the likeliest one first. */
function addresses() {
  const all = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) for (const a of list ?? []) {
    if (a.family !== 'IPv4' || a.internal || a.address.startsWith('169.254.')) continue;
    const pretend = /virtual|vethernet|vmware|vbox|docker|wsl|hyper-v|br-|tailscale|zerotier|vpn|tun|tap/i.test(name);
    all.push({ address: a.address, netmask: a.netmask, rank: (pretend ? 10 : 0) + (a.address.startsWith('192.168.') ? 0 : a.address.startsWith('10.') ? 1 : 2) });
  }
  return all.sort((a, b) => a.rank - b.rank);
}
const broadcastOf = (a) => { const ip = a.address.split('.').map(Number), m = a.netmask.split('.').map(Number); return ip.map((n, i) => (n & m[i]) | (~m[i] & 255)).join('.'); };

/** `page` is the game file, also handed to browsers on the network. `tell` gets everything that happens. */
function createLan(page, tell, o = {}) {
  const port = o.port ?? PORT, shout = o.shout ?? SHOUT;
  let server = null, wss = null, clients = new Map(), next = 1, info = null, mouth = null, timer = null, ear = null, games = new Map(), sweeper = null, turn = 0;

  const say = () => {
    if (!mouth || !info) return;
    const m = Buffer.from(JSON.stringify({ g: 'clonez', id: info.id, name: info.name, players: info.players, version: info.version, port: info.port }));
    for (const to of new Set(['255.255.255.255', ...addresses().map(broadcastOf), ...(o.also ?? [])])) mouth.send(m, shout, to, () => {});
  };

  async function open(i) {
    shut();
    const mine = ++turn;
    const s = http.createServer((q, r) => {
      const path = (q.url ?? '/').split('?')[0];
      if (q.method !== 'GET' || path !== '/') { r.writeHead(404).end(); return; }
      if (!q.url.includes('?join')) { r.writeHead(302, { location: '/?join' }).end(); return; }
      fs.readFile(page, (e, b) => { if (e) r.writeHead(500).end(); else r.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(b); });
    });
    let got = 0;
    for (let p = port; p < port + 10 && !got; p++) got = await new Promise((ok) => {
      const no = () => ok(0);
      s.once('error', no);
      s.listen(p, '0.0.0.0', () => { s.off('error', no); ok(p); });
    });
    if (!got || mine !== turn) { s.close(); return null; }
    s.on('error', () => {});
    server = s;
    wss = new WebSocketServer({ server: s, path: '/play', maxPayload: 64 * 1024, perMessageDeflate: false });
    wss.on('error', () => {});
    wss.on('connection', (ws, q) => {
      if (clients.size >= MOST) { ws.close(); return; }
      q.socket.setNoDelay(true);
      const id = next++;
      clients.set(id, ws);
      tell({ t: 'open', id });
      ws.on('message', (d, binary) => { if (!binary) tell({ t: 'data', id, s: d.toString() }); });
      ws.on('error', () => {});
      ws.on('close', () => { if (clients.delete(id)) tell({ t: 'close', id }); });
    });
    info = { ...i, id: Math.random().toString(36).slice(2), port: got };
    mouth = dgram.createSocket('udp4');
    mouth.on('error', () => {});
    mouth.bind(0, () => { try { mouth?.setBroadcast(true); say(); } catch { /* no network */ } });
    timer = setInterval(say, 1000);
    return { addresses: addresses().map((a) => a.address), port: got };
  }
  function update(i) { if (info) Object.assign(info, i); }
  function shut() {
    turn++;
    clearInterval(timer);
    for (const ws of clients.values()) ws.close();
    const old = [...clients.values()];
    setTimeout(() => old.forEach((ws) => ws.terminate()), 500).unref();
    clients = new Map();
    wss?.close(); server?.close(); mouth?.close();
    wss = server = mouth = info = null;
  }
  function send(id, s) { const ws = clients.get(id); if (ws?.readyState === 1) ws.send(s); }
  function kick(id) { const ws = clients.get(id); clients.delete(id); ws?.close(); }

  function search(on) {
    if (on === !!ear) return;
    clearInterval(sweeper);
    if (!on) { ear.close(); ear = null; return; }
    games = new Map();
    const report = () => tell({ t: 'games', games: [...games.values()].map(({ at, ...g }) => g) });
    ear = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    ear.on('error', () => {});
    ear.on('message', (b, from) => {
      try {
        const m = JSON.parse(b.toString());
        if (m.g !== 'clonez' || !Number.isInteger(m.port) || m.port < 1 || m.port > 65535) return;
        const key = String(m.id).slice(0, 40), was = games.get(key);
        if (!was && games.size > 30) return;
        const g = { name: String(m.name).slice(0, 20), players: Number(m.players) || 1, version: String(m.version).slice(0, 20), address: was?.address ?? `${from.address}:${m.port}`, at: Date.now() };
        games.set(key, g);
        if (!was || was.players !== g.players || was.name !== g.name) report();
      } catch { /* somebody else's shout */ }
    });
    ear.bind(shout);
    sweeper = setInterval(() => { let gone = false; for (const [k, g] of games) if (Date.now() - g.at > 3500) { games.delete(k); gone = true; } if (gone) report(); }, 1000);
  }
  return { open, update, shut, send, kick, search };
}
module.exports = { createLan, addresses };
