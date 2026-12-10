import { t } from './messages';

/** A wrong command line or script file: exit code 2. `reason` is its stable code in the JSON output. */
export class CliUsageError extends Error {
  readonly code = 2;
  constructor(message: string, readonly reason = 'usage') { super(message); }
}

/** An operation refused: `code` is stable (documented in docs/command-line.md), `message` one sentence in the language of the run,
 *  `details` the values the sentence was made of (the key, the field, the row...), for scripts and agents. */
export type OpOutcome = { ok: true } | { ok: false; message: string; code: string; details?: Record<string, string | number> };

/** A refusal with a ready sentence (English only) and a generic code. */
export const refuse = (message: string, code = 'refused'): OpOutcome => ({ ok: false, message, code });
/** A refusal from the message catalogue: the sentence is in the language of the run. */
export const fail = (code: string, params: Record<string, string | number> = {}): OpOutcome => ({ ok: false, code, message: t(code, params), details: params });
