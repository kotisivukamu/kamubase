import type { DatabaseSync } from "node:sqlite";
import type { Env } from "./env.ts";

// An instance's secrets are host environment variables, set by the hosting
// platform on the instance, Doppler style: secret NAME is the variable
// KB_SECRET_NAME. The prefix keeps a customer's secret from ever shadowing a
// variable the platform or the library reads (KAMUBASE_URL, PORT, ...). They
// are read once when the app is made, so a change takes effect at the next
// start, which is when the platform's change reaches the machine anyway.

/** Env variable prefix of a secret: secret `NAME` is `KB_SECRET_NAME`. */
export const SECRET_ENV_PREFIX = "KB_SECRET_";

const NAME = /^[A-Z][A-Z0-9_]{0,63}$/;

/** What app code sees: read by name only. Nothing writes. */
export interface Secrets {
  /** The value, or an error naming the secret when it is not set. */
  get(name: string): string;
  /** The value, or undefined when it is not set. For optional integrations. */
  find(name: string): string | undefined;
  /** The names that are set, sorted. */
  names(): string[];
}

export function isValidSecretName(name: unknown): name is string {
  return typeof name === "string" && NAME.test(name);
}

/** The env variable that holds secret `name`. */
export const secretEnvName = (name: string): string => `${SECRET_ENV_PREFIX}${name}`;

function checkName(name: string): void {
  // A bad name in app code is a typo that would otherwise read as "not set".
  if (!isValidSecretName(name)) throw new Error(`Bad secret name: ${String(name)} (A-Z, 0-9 and _, starting with a letter)`);
}

/**
 * The secrets in `env`, copied now. A variable with the prefix but a name
 * outside the rule, or an empty value, is not a secret (an empty value is
 * how a host "unsets" a variable it cannot remove).
 */
export function secretsFromEnv(env: Env): Secrets {
  const values = new Map<string, string>();
  for (const [key, value] of Object.entries(env)) {
    if (!key.startsWith(SECRET_ENV_PREFIX) || !value) continue;
    const name = key.slice(SECRET_ENV_PREFIX.length);
    if (isValidSecretName(name)) values.set(name, value);
  }
  const names = [...values.keys()].sort();
  const find = (name: string) => {
    checkName(name);
    return values.get(name);
  };
  return {
    get(name) {
      const value = find(name);
      if (value === undefined) {
        throw new Error(`Secret ${name} is not set. It is the environment variable ${secretEnvName(name)}, set from the Kotisivukamu dashboard.`);
      }
      return value;
    },
    find,
    names: () => [...names],
  };
}

/**
 * Instances made before the secrets moved to env kept them in plaintext in
 * this table. It is dropped at boot with secure_delete on and the WAL
 * checkpointed, so the values do not linger in free pages or the WAL.
 */
export function dropLegacySecretsTable(db: DatabaseSync): void {
  const table = "_kamubase_secrets";
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table)) return;
  const before = (db.prepare("PRAGMA secure_delete").get() as { secure_delete: number }).secure_delete;
  db.exec("PRAGMA secure_delete = ON");
  try {
    db.exec(`DROP TABLE ${table}`);
  } finally {
    db.exec(`PRAGMA secure_delete = ${before}`);
  }
  db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
}
