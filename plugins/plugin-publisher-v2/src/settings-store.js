/**
 * Persistent panel state for plugin-publisher-v2.
 *
 * Remembers the settings and user inputs of the last publish together with
 * its status, saved twice around every publish attempt:
 *
 * - BEFORE publishing (the `prepare` RPC): the inputs are stored with status
 *   `preparing`, so a flow that dies midway still leaves the panel able to
 *   reopen with the latest settings instead of a blank form. The `publish`
 *   RPC re-stores them with status `publishing` when it starts.
 * - AFTER publishing: status `published` carries the full publish result,
 *   status `failed` carries the error message.
 *
 * Storage is best-effort, following the same convention as the game bundles
 * that persist next to their package: the file lives under the DeepSeek
 * Harness home — `<DSH_HOME>/plugin-state/plugin-publisher-v2.json`,
 * `~/.dsh/...` when the environment variable is unset — and can be overridden
 * with `PLUGIN_PUBLISHER_V2_STATE`. A missing, unreadable, or read-only
 * location simply means "no saved state"; the panel keeps working in memory.
 *
 * SECURITY: the GitHub credential is never part of the saved state. The
 * snapshot below whitelists the known input fields, so a token supplied by
 * any caller can never reach the disk through this module.
 */

import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

/** Bumped when the on-disk shape changes; readers ignore other versions. */
export const STATE_VERSION = 1;

/** Status phases, in the order a publish attempt moves through them. */
export const PHASES = Object.freeze(['preparing', 'publishing', 'published', 'failed']);

/**
 * Resolve the state file. An explicit `PLUGIN_PUBLISHER_V2_STATE` wins; else
 * the DeepSeek Harness home (`DSH_HOME`, default `~/.dsh`) holds the state
 * under `plugin-state/`.
 * @returns {string} absolute path of the state file
 */
export function resolveStateFile() {
  const override = typeof process.env.PLUGIN_PUBLISHER_V2_STATE === 'string' ? process.env.PLUGIN_PUBLISHER_V2_STATE.trim() : '';
  if (override !== '') return override;
  const dshHome = typeof process.env.DSH_HOME === 'string' && process.env.DSH_HOME.trim() !== '' ? process.env.DSH_HOME.trim() : '';
  const home = dshHome !== '' ? dshHome : join(homedir(), '.dsh');
  return join(home, 'plugin-state', 'plugin-publisher-v2.json');
}

/**
 * Read the saved state. Never throws: a missing, unreadable, corrupted, or
 * wrongly shaped file all mean "no saved state".
 * @param {string} [file] - state file path (default: resolveStateFile())
 * @returns {object | null} the parsed state, or null
 */
export function loadState(file = resolveStateFile()) {
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'));
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Write the state atomically (temp file + rename) after creating the parent
 * directory. Never throws: a read-only location just means the panel runs
 * without persistence for this session.
 * @param {object} state - the state object to persist
 * @param {string} [file] - state file path (default: resolveStateFile())
 * @returns {boolean} whether the write succeeded
 */
export function saveState(state, file = resolveStateFile()) {
  try {
    mkdirSync(dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(state, null, 2));
    renameSync(tmp, file);
    return true;
  } catch {
    return false;
  }
}

/**
 * Snapshot the settings and user inputs of one publish request. Whitelists
 * the known fields so nothing unexpected — and never the GitHub credential —
 * is written to disk.
 * @param {object} args - the RPC arguments of a prepare/publish call
 * @returns {object} the plain-JSON input snapshot
 */
export function snapshotInputs(args) {
  const source = args !== null && typeof args === 'object' && !Array.isArray(args) ? args : {};
  const text = (value) => (typeof value === 'string' ? value : '');
  const paths = Array.isArray(source.paths) ? source.paths.filter((item) => typeof item === 'string' && item.startsWith('/')) : [];
  return {
    paths,
    owner: text(source.owner),
    repo: text(source.repo),
    description: text(source.description),
    isPrivate: source.isPrivate === true,
    license: typeof source.license === 'string' && source.license !== '' ? source.license : 'none',
    branch: text(source.branch),
    pages: source.pages === true,
    readme: source.readme !== false,
    gitignore: source.gitignore !== false,
    update: source.update === true,
  };
}

/**
 * Wrap inputs plus a status into the on-disk state shape.
 * @param {object} inputs - snapshotInputs() result
 * @param {object} status - { phase, startedAt, finishedAt, error, result, warnings }
 * @returns {object} the state object to hand to saveState()
 */
export function buildState(inputs, status) {
  return {
    version: STATE_VERSION,
    updatedAt: new Date().toISOString(),
    inputs: inputs !== null && typeof inputs === 'object' ? inputs : snapshotInputs({}),
    status: {
      phase: typeof status.phase === 'string' ? status.phase : 'preparing',
      startedAt: typeof status.startedAt === 'string' ? status.startedAt : null,
      finishedAt: typeof status.finishedAt === 'string' ? status.finishedAt : null,
      error: typeof status.error === 'string' ? status.error : null,
      result: status.result !== null && typeof status.result === 'object' ? status.result : null,
      warnings: Array.isArray(status.warnings) ? status.warnings : [],
    },
  };
}