import type { CopyAttempt } from './clipboard';

/** Lo que el botón de la cinta envía a la ventana. */
export interface DialogPayload {
  mode: 'done' | 'copy' | 'error';
  text?: string;
  html?: string;
  summary?: Array<{ label: string; count: number }>;
  warnings?: string[];
  message?: string;
}

/** Lo que la ventana responde al botón. */
export type DialogReply =
  | { type: 'ready' }
  | { type: 'close'; copied: boolean; attempts?: CopyAttempt[]; auto?: boolean };

interface Chunk {
  type: 'chunk';
  id: number;
  i: number;
  n: number;
  data: string;
}

const CHUNK = 24000;
let nextId = 1;

/** El canal hacia la ventana tiene límite de tamaño: el informe va en trozos. */
export function sendChunked(send: (msg: string) => void, payload: DialogPayload): void {
  const json = JSON.stringify(payload);
  const n = Math.max(1, Math.ceil(json.length / CHUNK));
  const id = nextId++;
  for (let i = 0; i < n; i++) {
    const chunk: Chunk = { type: 'chunk', id, i, n, data: json.slice(i * CHUNK, (i + 1) * CHUNK) };
    send(JSON.stringify(chunk));
  }
}

export class ChunkReceiver {
  private parts = new Map<number, string[]>();

  /** Devuelve el mensaje completo cuando ha llegado el último trozo. */
  push(raw: string): DialogPayload | null {
    let msg: Chunk;
    try {
      msg = JSON.parse(raw) as Chunk;
    } catch {
      return null;
    }
    if (msg.type !== 'chunk') return null;
    const list = this.parts.get(msg.id) ?? new Array<string>(msg.n);
    list[msg.i] = msg.data;
    this.parts.set(msg.id, list);
    if (list.filter(p => p !== undefined).length < msg.n) return null;
    this.parts.delete(msg.id);
    return JSON.parse(list.join('')) as DialogPayload;
  }
}
