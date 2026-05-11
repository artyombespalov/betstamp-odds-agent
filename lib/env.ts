/**
 * Centralized environment variable access with fail-fast validation.
 *
 * Import `env` anywhere; missing required vars throw at first read.
 */

const REQUIRED = ["ANTHROPIC_API_KEY"] as const;

function read(name: string, fallback?: string): string {
  const value = process.env[name] ?? fallback;
  if (value === undefined || value === "") {
    throw new Error(
      `Missing required environment variable: ${name}. ` +
        `Copy .env.local.example to .env.local and fill in.`
    );
  }
  return value;
}

export const env = {
  get ANTHROPIC_API_KEY() {
    return read("ANTHROPIC_API_KEY");
  },
  get BRIEF_MODEL() {
    return read("BRIEF_MODEL", "claude-sonnet-4-6");
  },
  get CHAT_MODEL() {
    return read("CHAT_MODEL", "claude-sonnet-4-6");
  },
  get EVAL_MODEL() {
    return read("EVAL_MODEL", "claude-haiku-4-5-20251001");
  },
  get JUDGE_MODEL() {
    return read("JUDGE_MODEL", "claude-sonnet-4-6");
  },
};

export function assertEnv(): void {
  for (const key of REQUIRED) {
    void env[key];
  }
}
