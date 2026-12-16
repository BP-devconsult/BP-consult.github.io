// The hub: checks every message of the room and hands it to the service of the connection's world.
// It holds no socket: the bridge hands it connections and messages. It imports only the shared description.
import { PROTOCOL, checkMessage, typesFrom } from '../shared/protocol.js';

/** The two worlds: the person's real rooms and the try-out world that runs on the stand-in agent. */
export const WORLDS = Object.freeze(['real', 'tryout']);

/** The room id that `ready` carries until the rooms service hands in a real one. */
export const HOME_PLACEHOLDER = 'rm_home000000';

const COULD_NOT = 'The bridge could not do that. Try again, and restart the bridge on the PC if it keeps happening.';

/**
 * Which world a first message asks for.
 * @param {{ type?: string, agent?: string }} message
 * @returns {'real' | 'tryout'} 'tryout' for a hello or pair with agent fake
 */
export function worldOf(message) {
  const first = message !== null && typeof message === 'object' && (message.type === 'hello' || message.type === 'pair');
  return first && message.agent === 'fake' ? 'tryout' : 'real';
}

/**
 * The message that tells an older room to update.
 * @param {unknown} message
 * @returns {{ type: 'upgrade', have: number, want: number } | null} null for a room of this protocol or newer, or any other message
 */
export function upgradeFor(message) {
  if (checkMessage(message, 'room') !== null) return null;
  if (message.type !== 'hello' && message.type !== 'pair') return null;
  const have = message.protocol === undefined ? 1 : message.protocol;
  return have < PROTOCOL ? { type: 'upgrade', have, want: PROTOCOL } : null;
}

const isAsk = (message) => message !== null && typeof message === 'object' && !Array.isArray(message)
  && typeof message.rid === 'string' && message.rid.length >= 1 && message.rid.length <= 100;

/**
 * Makes a hub.
 * @param {{ log?: (line: string) => void, homeRoomId?: (world: string) => string }} [options]
 * @returns {object} hub with outFor, use, connect, message, close, connections and homeRoomId
 */
export function createHub({ log = () => {}, homeRoomId = () => HOME_PLACEHOLDER } = {}) {
  const worlds = new Map(WORLDS.map((name) => [name, { byType: new Map(), services: [], conns: new Map() }]));
  const roomTypes = new Set(typesFrom('room'));
  let nextId = 1;

  const outFor = (world) => {
    const { conns } = worlds.get(world);
    const reach = (conn) => conns.get(conn.id) === conn;
    return {
      toConn(conn, message) {
        const reason = checkMessage(message, 'bridge');
        if (reason) { log(`The bridge held back a message to connection ${conn && conn.id}: ${reason}`); return false; }
        if (!conn || !reach(conn)) return false;
        conn.send(message);
        return true;
      },
      toRoom(roomId, message) {
        const reason = checkMessage(message, 'bridge');
        if (reason) { log(`The bridge held back a message for room ${roomId}: ${reason}`); return 0; }
        let n = 0;
        for (const conn of [...conns.values()]) if (conn.roomId === roomId) { conn.send(message); n += 1; }
        return n;
      },
      toAll(message) {
        const reason = checkMessage(message, 'bridge');
        if (reason) { log(`The bridge held back a message for every connection: ${reason}`); return 0; }
        let n = 0;
        for (const conn of [...conns.values()]) { conn.send(message); n += 1; }
        return n;
      },
      inRoom: (roomId) => [...conns.values()].filter((conn) => conn.roomId === roomId),
    };
  };
  const outs = new Map(WORLDS.map((name) => [name, outFor(name)]));

  const refuse = (conn, message, reason) => {
    if (isAsk(message)) outs.get(conn.world).toConn(conn, { type: 'refused', rid: message.rid, reason });
  };

  return {
    outFor: (world) => outs.get(world),
    use(world, service) {
      const w = worlds.get(world);
      if (!w) throw new TypeError('The world is not known.');
      for (const type of service.types) {
        if (!roomTypes.has(type)) throw new TypeError(`The message type "${type}" is not one the room sends.`);
        if (w.byType.has(type)) throw new TypeError(`The message type "${type}" already has a service.`);
      }
      for (const type of service.types) w.byType.set(type, service);
      w.services.push(service);
    },
    connect({ device, world, send }) {
      const w = worlds.get(world);
      const conn = { id: nextId, device, world, roomId: null, sessionId: null, send };
      nextId += 1;
      w.conns.set(conn.id, conn);
      for (const service of w.services) {
        try { if (service.connected) service.connected(conn); } catch { log(`The part of the bridge for connection ${conn.id} failed while it connected.`); }
      }
      return conn;
    },
    message(conn, message) {
      if (!conn || worlds.get(conn.world).conns.get(conn.id) !== conn) return;
      const reason = checkMessage(message, 'room');
      if (reason) {
        log(`Connection ${conn.id} sent a message the bridge refused: ${reason}`);
        refuse(conn, message, reason);
        return;
      }
      const service = worlds.get(conn.world).byType.get(message.type);
      if (!service) {
        log(`No part of the bridge takes the message "${message.type}" from connection ${conn.id}.`);
        refuse(conn, message, `The bridge does not take the message "${message.type}" yet. Update the bridge on the PC, then try again.`);
        return;
      }
      const failed = () => {
        log(`The part of the bridge for "${message.type}" failed on connection ${conn.id}.`);
        refuse(conn, message, COULD_NOT);
      };
      try {
        const answer = service.handle(conn, message);
        if (answer && typeof answer.then === 'function') answer.then(undefined, failed);
      } catch { failed(); }
    },
    close(conn) {
      const w = worlds.get(conn && conn.world);
      if (!w || w.conns.get(conn.id) !== conn) return;
      for (const service of w.services) {
        try { if (service.closed) service.closed(conn); } catch { log(`The part of the bridge for connection ${conn.id} failed while it closed.`); }
      }
      w.conns.delete(conn.id);
    },
    connections: (world) => [...worlds.get(world).conns.values()],
    homeRoomId: (world) => homeRoomId(world),
  };
}
