import { randomBytes } from "node:crypto";

const CODE_TTL_MS = 60_000;
const MAX_ENTRIES = 5000; // Schutz gegen Speicherfüllung

/**
 * Speicher im RAM für einmalige Austausch-Codes (code → angemeldeter Nutzer).
 * Einträge entstehen erst nach erfolgreicher Anmeldung beim Provider; laufende
 * Anmeldungen stehen in einem signierten Cookie und belegen hier keinen Platz.
 * Der Server läuft mit genau einer Instanz, ein gemeinsamer Speicher ist daher nicht nötig.
 */
export class ExchangeCodeStore {
  #codes = new Map();
  #timer;

  constructor() {
    this.#timer = setInterval(() => this.cleanup(), 5 * 60_000);
    this.#timer.unref();
  }

  createExchangeCode(result) {
    const code = randomBytes(32).toString("hex");
    if (this.#codes.size >= MAX_ENTRIES) this.#codes.delete(this.#codes.keys().next().value); // ältesten verdrängen
    this.#codes.set(code, { result, expiresAt: Date.now() + CODE_TTL_MS });
    return code;
  }

  /** Liefert und löscht den Code (einmalig verwendbar). */
  consumeExchangeCode(code) {
    const e = this.#codes.get(code);
    this.#codes.delete(code);
    return e && e.expiresAt > Date.now() ? e.result : null;
  }

  cleanup() {
    const now = Date.now();
    for (const [k, v] of this.#codes) if (v.expiresAt <= now) this.#codes.delete(k);
  }

  close() {
    clearInterval(this.#timer);
  }
}
