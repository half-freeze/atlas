// In-process event bus. The web page listens through /api/events (Server-Sent Events).
import { EventEmitter } from 'node:events';

export const bus = new EventEmitter();
bus.setMaxListeners(200);

/** Send something to every open browser tab. */
export function broadcast(type, data) {
  bus.emit('client', { type, data });
}
