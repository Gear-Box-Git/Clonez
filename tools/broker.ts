/** A tiny MQTT server for play-tests, standing in for the public meeting points in src/config.ts. */
import { WebSocketServer, type WebSocket } from 'ws';
import { frame, unframe } from '../src/net/meeting';
export function broker(port: number): { log: string[]; close: () => void } {
  const topics = new Map<string, Set<WebSocket>>(), log: string[] = [];
  const wss = new WebSocketServer({ port, handleProtocols: () => 'mqtt' });
  wss.on('connection', (ws) => {
    let rest: Uint8Array = new Uint8Array();
    ws.on('message', (d: Buffer) => {
      rest = unframe(new Uint8Array([...rest, ...d]), (type, b) => {
        const n = (o: number) => b[o] * 256 + b[o + 1], word = (o: number) => Buffer.from(b.slice(o + 2, o + 2 + n(o))).toString();
        if (type === 0x10) ws.send(frame(0x20, [0, 0]));
        else if (type === 0x82) { const t = word(2); if (!topics.has(t)) topics.set(t, new Set()); topics.get(t)!.add(ws); ws.send(frame(0x90, [b[0], b[1], 0])); }
        else if (type === 0xc0) ws.send(frame(0xd0, []));
        else if (type === 0x30) { log.push(`${word(0)} ${b.length}`); for (const o of topics.get(word(0)) ?? []) o.send(frame(0x30, b)); }
      });
    });
    ws.on('close', () => { for (const s of topics.values()) s.delete(ws); });
  });
  return { log, close: () => wss.close() };
}
