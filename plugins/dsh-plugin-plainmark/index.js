/** Host half of the Plainmark bundle.
 *
 * Hooks up the container save backend when the plugin activates: registers
 * the `/plainmark-save` command with the Harness command runtime, which the
 * client editor invokes through `ctx.remote.commands.execute()`. The handler
 * writes the document text back into the Harness container filesystem with
 * the process's own `node:fs` (the same primitive the shipped directory
 * picker backend uses), so no sandbox-policy or fs-provider entanglement is
 * involved. The command payload is a single-line JSON `{ path, text }`;
 * `recordInput: false` keeps document content out of the session log.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, resolve } from 'node:path';

export const name = 'plainmark';
export const inject = ['commands'];

/** Refuse absurd payloads before touching the filesystem. */
const MAX_SAVE_BYTES = 32 * 1024 * 1024;

/**
 * Settle one `/plainmark-save` invocation.
 * @param invocation - command runtime invocation carrying `rawInput` and `signal`.
 * @returns the command result the runtime logs as `command/done`.
 */
async function handleSave(invocation) {
  let payload;
  try {
    payload = JSON.parse(invocation.rawInput);
  } catch {
    return { kind: 'error', text: 'Plainmark save: expected a JSON { path, text } payload.' };
  }
  const text = payload && typeof payload.text === 'string' ? payload.text : null;
  const rawPath = payload && typeof payload.path === 'string' ? payload.path.trim() : '';
  if (text === null) return { kind: 'error', text: 'Plainmark save: the payload is missing the document text.' };
  if (rawPath === '') return { kind: 'error', text: 'Plainmark save: the payload is missing a target path.' };
  if (!isAbsolute(rawPath)) return { kind: 'error', text: `Plainmark save: "${rawPath}" is not an absolute container path.` };
  if (rawPath.includes('\0')) return { kind: 'error', text: 'Plainmark save: the target path contains a NUL byte.' };
  const target = resolve(rawPath);
  const bytes = Buffer.byteLength(text, 'utf8');
  if (bytes > MAX_SAVE_BYTES) {
    return { kind: 'error', text: `Plainmark save: the document is ${bytes} bytes, over the ${MAX_SAVE_BYTES}-byte limit.` };
  }
  try {
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, text, 'utf8');
  } catch (err) {
    return { kind: 'error', text: `Plainmark save: ${err && err.message ? err.message : String(err)}` };
  }
  return { kind: 'success', text: `Saved ${target} (${bytes} bytes).` };
}

/**
 * Register the save command for every session; the runtime unregisters it
 * when this plugin is disposed.
 * @param ctx - host context.
 */
export function apply(ctx) {
  ctx.commands.register({
    name: 'plainmark-save',
    description: 'Save the Plainmark editor document to a file in the Harness container',
    recordInput: false,
    handler: handleSave,
  });
}