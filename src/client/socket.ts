import { CLOSE_BAD_REQUEST, CLOSE_FULL, CLOSE_KICKED, CLOSE_REMOVED, CLOSE_REPLACED, CLOSE_SIGNED_OUT, type ClientMessage, type Op, type Requests, type ServerMessage } from "../shared/protocol";

export type Request = <K extends Op>(op: K, args: Requests[K]["in"]) => Promise<Requests[K]["out"]>;

interface Handlers {
  message(msg: ServerMessage): void;
  /** `code` é definido quando não adianta reconectar. */
  closed(code?: number): void;
}

const FATAL = [CLOSE_REPLACED, CLOSE_FULL, CLOSE_BAD_REQUEST, CLOSE_KICKED, CLOSE_REMOVED, CLOSE_SIGNED_OUT];
const PING_EVERY = 25_000;

/** WebSocket da sala com reconexão e pedidos com resposta. */
export class Socket {
  private ws: WebSocket | null = null;
  private pending = new Map<number, { ok(v: any): void; fail(e: Error): void }>();
  private n = 0;
  private attempt = 0;
  private timer = 0;
  private ping = 0;
  private lastPong = 0;
  private done = false;

  constructor(private url: string, private hello: ClientMessage, private on: Handlers) {
    this.open();
    addEventListener("online", this.retryNow);
  }

  request: Request = (op, args) =>
    new Promise((ok, fail) => {
      if (this.ws?.readyState !== WebSocket.OPEN) return fail(new Error("Sem conexão com a sala"));
      const n = ++this.n;
      const timer = setTimeout(() => {
        this.pending.delete(n);
        fail(new Error("A sala demorou para responder"));
      }, 25_000);
      this.pending.set(n, {
        ok: (v) => (clearTimeout(timer), ok(v)),
        fail: (e) => (clearTimeout(timer), fail(e)),
      });
      this.ws.send(JSON.stringify({ t: "req", n, op, args }));
    });

  close() {
    this.done = true;
    removeEventListener("online", this.retryNow);
    clearTimeout(this.timer);
    clearInterval(this.ping);
    this.ws?.close(1000);
    this.ws = null;
  }

  private retryNow = () => {
    if (this.ws) return;
    clearTimeout(this.timer);
    this.open();
  };

  private open() {
    const ws = (this.ws = new WebSocket(this.url));
    ws.onopen = () => {
      ws.send(JSON.stringify(this.hello));
      this.lastPong = Date.now();
      this.ping = window.setInterval(() => {
        // Uma rede que caiu em silêncio não dispara "close"; a falta de pong denuncia.
        if (Date.now() - this.lastPong > PING_EVERY * 2.5) return this.dropped(ws);
        ws.send("ping");
      }, PING_EVERY);
    };
    ws.onmessage = ({ data }) => {
      if (data === "pong") return void (this.lastPong = Date.now());
      const msg = JSON.parse(data) as ServerMessage;
      if (msg.t === "res" || msg.t === "err") {
        const p = this.pending.get(msg.n);
        this.pending.delete(msg.n);
        return msg.t === "res" ? p?.ok(msg.data) : p?.fail(new Error(msg.error));
      }
      if (msg.t === "welcome") this.attempt = 0;
      this.on.message(msg);
    };
    ws.onclose = (e) => this.dropped(ws, e.code);
  }

  private dropped(ws: WebSocket, code?: number) {
    if (this.ws !== ws || this.done) return;
    this.ws = null;
    ws.onclose = ws.onmessage = null;
    ws.close();
    clearInterval(this.ping);
    this.pending.forEach((p) => p.fail(new Error("A conexão com a sala caiu")));
    this.pending.clear();
    if (code && FATAL.includes(code)) {
      this.close();
      return this.on.closed(code);
    }
    this.on.closed();
    const wait = Math.min(10_000, 500 * 2 ** this.attempt++) * (0.75 + Math.random() / 2);
    this.timer = window.setTimeout(() => this.open(), wait);
  }
}
