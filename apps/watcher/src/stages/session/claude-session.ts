import { ClaudeCodeNotFoundError, readClaudeCodeResult, runClaudeCode, type ClaudeCodeProcessResult } from '@studio/core/agents';
import { toStageFailure } from '@studio/core/providers';
import type { StageFailure } from '@studio/shared/ports';
import { z } from 'zod';

/**
 * One turn of the Claude Code session (ADR 0013 decisions 4 and 5): `claude -p` in the package
 * folder, on the account signed in on the Mac, with closed permissions. The first turn starts a
 * session; later turns resume it by id, so the model keeps everything it read.
 *
 * The flags were chosen from the Claude Code CLI reference; confirm them with `claude --help` on
 * the installed version before relying on a new one.
 */

/** Built-in tools the session may use. Writes stay inside the working folder (`acceptEdits`). */
export const SESSION_ALLOWED_TOOLS = ['Read', 'Write', 'Edit', 'MultiEdit', 'Glob', 'Grep', 'TodoWrite', 'Bash(ffmpeg:*)', 'Bash(ffprobe:*)'] as const;
/** Denied outright, whatever a skill or a prompt asks: no network, no sub-agents, no notebooks. */
export const SESSION_DENIED_TOOLS = ['WebFetch', 'WebSearch', 'Task', 'NotebookEdit'] as const;
/** Upper bound of model turns per CLI call; a video needs many tool calls. */
export const SESSION_MAX_TURNS = 200;

export interface SessionTurnRequest {
  binary: string;
  packageDirectory: string;
  prompt: string;
  /** Null on the first turn; the id the first turn reported on the later ones. */
  resumeSessionId: string | null;
  signal: AbortSignal;
  deadlineMs: number;
}

export interface SessionUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number | null;
  cacheWriteTokens: number | null;
}

/** A tool call the CLI refused under the closed list (D2): which tool, and what it tried, cut short. */
export interface SessionDenial {
  tool: string;
  attempt: string;
}

/** The most of one denied call kept for the timeline; enough to see what was tried, never a whole file. */
const DENIAL_TEXT_MAX = 160;

export type SessionTurnOutcome =
  | { status: 'done'; sessionId: string; usage: SessionUsage; turns: number | null; denials: SessionDenial[] }
  /** The CLI could not be started: not installed, not on PATH, or not executable. */
  | { status: 'not-installed' }
  | { status: 'failed'; failure: StageFailure };

/** The argument list of one turn; an array, never a shell line (ADR 0011 decision 5). */
export function sessionArguments(resumeSessionId: string | null): string[] {
  return [
    '-p',
    '--output-format',
    'json',
    // The package's CLAUDE.md and .claude/skills load; the owner's user settings, hooks and memory do not.
    '--setting-sources',
    'project',
    '--strict-mcp-config',
    '--permission-mode',
    'acceptEdits',
    '--allowedTools',
    SESSION_ALLOWED_TOOLS.join(','),
    '--disallowedTools',
    SESSION_DENIED_TOOLS.join(','),
    '--max-turns',
    String(SESSION_MAX_TURNS),
    ...(resumeSessionId === null ? [] : ['--resume', resumeSessionId]),
  ];
}

const count = z.number().int().nonnegative();

const EnvelopeSchema = z
  .object({
    session_id: z.string().min(1).max(128).regex(/^[A-Za-z0-9-]+$/),
    num_turns: count.optional(),
    usage: z
      .object({
        input_tokens: count.optional(),
        output_tokens: count.optional(),
        cache_read_input_tokens: count.nullable().optional(),
        cache_creation_input_tokens: count.nullable().optional(),
      })
      .passthrough()
      .optional(),
    // Tool calls refused by the permission rules. The field may be missing on older CLIs.
    permission_denials: z
      .array(z.object({ tool_name: z.string().max(200), tool_input: z.unknown().optional() }).passthrough())
      .max(500)
      .optional(),
  })
  .passthrough();

function readEnvelope(result: ClaudeCodeProcessResult): z.infer<typeof EnvelopeSchema> | null {
  try {
    const parsed = EnvelopeSchema.safeParse(JSON.parse(result.stdout));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/**
 * Runs one turn. A turn that reached its turn limit still counts as done: what it wrote is
 * checked by the executor, which knows what each turn must leave behind.
 */
export async function runSessionTurn(request: SessionTurnRequest): Promise<SessionTurnOutcome> {
  let result: ClaudeCodeProcessResult;
  try {
    result = await runClaudeCode({
      binary: request.binary,
      args: sessionArguments(request.resumeSessionId),
      stdin: request.prompt,
      workingDirectory: request.packageDirectory,
      signal: request.signal,
      deadlineMs: request.deadlineMs,
    });
  } catch (error) {
    if (error instanceof ClaudeCodeNotFoundError) return { status: 'not-installed' };
    throw error;
  }
  const envelope = readEnvelope(result);
  const reachedTurnLimit = envelope !== null && envelope['subtype'] === 'error_max_turns';
  if (envelope === null || (!reachedTurnLimit && (result.exitCode !== 0 || envelope['is_error'] === true))) {
    const outcome = readClaudeCodeResult(result);
    const failure = outcome.status === 'failed' ? toStageFailure(outcome.failure) : toStageFailure({ class: 'transient', provider: 'claude', reason: 'server-error' });
    return { status: 'failed', failure };
  }
  const usage = envelope.usage;
  return {
    status: 'done',
    sessionId: envelope.session_id,
    turns: envelope.num_turns ?? null,
    usage: {
      inputTokens: usage?.input_tokens ?? 0,
      outputTokens: usage?.output_tokens ?? 0,
      cacheReadTokens: usage?.cache_read_input_tokens ?? null,
      cacheWriteTokens: usage?.cache_creation_input_tokens ?? null,
    },
    denials: (envelope.permission_denials ?? []).map((denial) => ({ tool: denial.tool_name.slice(0, 60), attempt: attemptOf(denial.tool_input) })),
  };
}

/** A denied call's command or path, cut to `DENIAL_TEXT_MAX`; other inputs are named, not shown. */
function attemptOf(input: unknown): string {
  const field = (key: string): unknown => (typeof input === 'object' && input !== null ? Reflect.get(input, key) : undefined);
  const text = [field('command'), field('file_path'), field('url'), field('pattern')].find((value): value is string => typeof value === 'string');
  if (text === undefined) return '';
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > DENIAL_TEXT_MAX ? `${line.slice(0, DENIAL_TEXT_MAX)}…` : line;
}
