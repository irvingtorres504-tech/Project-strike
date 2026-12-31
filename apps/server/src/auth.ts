import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';

export interface Identity {
  /** Stable id that match statistics are stored under. */
  id: string;
  /** Token the client keeps and presents next time. */
  token: string;
  kind: 'guest';
}

/**
 * Turns a handshake into an identity. Guests are the only implementation today;
 * an account system plugs in here without touching rooms or gameplay.
 */
export interface AuthProvider {
  authenticate(token: unknown): Promise<Identity>;
}

/** Anonymous but persistent: a random id signed by the server, kept in the browser. */
export class GuestAuth implements AuthProvider {
  constructor(private readonly secret: string) {}

  private sign(id: string): string {
    return createHmac('sha256', this.secret).update(id).digest('base64url');
  }

  async authenticate(token: unknown): Promise<Identity> {
    if (typeof token === 'string' && token.length < 200) {
      const [id, sig] = token.split('.');
      if (id && sig) {
        const want = Buffer.from(this.sign(id)), got = Buffer.from(sig);
        if (want.length === got.length && timingSafeEqual(want, got)) return { id, token, kind: 'guest' };
      }
    }
    const id = randomUUID();
    return { id, token: `${id}.${this.sign(id)}`, kind: 'guest' };
  }
}
