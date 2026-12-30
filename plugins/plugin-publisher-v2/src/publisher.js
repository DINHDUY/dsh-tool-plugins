/**
 * Publish orchestration (v2): turn one or more local DSH bundle folders into
 * a single GitHub repository laid out as an official pnpm workspace:
 *
 *   <owner>-dsh-plugins/
 *   ├── pnpm-workspace.yaml
 *   └── plugins/
 *       ├── plugin-one/   package.json + cordis.patch.yml + src/ ...
 *       └── plugin-two/   independent bundle manifest
 *
 * The flow is deliberately split in two so the panel can stage it:
 *
 * - `preparePublish` reads and validates everything (folder compliance,
 *   package-name uniqueness, credential, repository name, generated
 *   documents) and returns the exact plan — no writes happen on GitHub. When
 *   the target branch already exists it pulls the remote workspace tree, so
 *   the plan's generated documents match what an update would render.
 * - `publishPlugin` re-validates through the same local input reader and
 *   plan builder, creates the repository when missing, pulls the branch tree
 *   before building the plan, pushes the workspace through the git data API —
 *   as one commit — then optionally enables GitHub Pages for the generated
 *   `docs/` showcase.
 *
 * Pushing is always a single-commit operation, whatever the repository state:
 *
 * - existing branch: the branch tree is pulled, the selection is merged over
 *   it (unchanged files reuse the remote blob/tree shas), the generated
 *   workspace documents are rendered from the merged plugin inventory — so
 *   publishing a subset keeps every previously published plugin listed — and
 *   the delta lands as one commit whose parent is the current head
 *   (`refreshWorkspaceOnce`).
 * - brand-new empty repository: GitHub answers every git-database call with
 *   409 "Git Repository is empty" until the repository has its first commit,
 *   so one seed file goes through the contents API and the rest of the
 *   workspace is merged over that commit through the git data API — at most
 *   two commits in total instead of one commit per file.
 *
 * Both phases share the same local input reader, repository target resolver,
 * remote tree puller, and plan builder, so the prepared plan and the pushed
 * commit can never diverge. The credential is supplied per call by the Host
 * entry; this module never stores it.
 */

import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import {
  GitHubError,
  verifyToken,
  getRepo,
  branchState,
  createRepo,
  uploadTree,
  createBlob,
  createTree,
  createCommit,
  createRef,
  getBranchSha,
  getCommitTree,
  listTreeRecursive,
  getBlob,
  updateRef,
  putFile,
  enablePages,
} from './github.js';
import { inspectFolder, collectPluginFiles, readManifest, gameHintOf } from './bundle-scan.js';
import {
  renderWorkspaceReadme,
  renderGitignore,
  renderLicense,
  renderPnpmWorkspace,
  renderWorkspacePagesIndex,
  renderPlayableGame,
  licenseLabel,
  installUrl,
  installSpec,
  treeUrl,
  pagesUrl,
  LICENSES,
} from './repo-content.js';

/** Error carrying an optional machine-readable payload for the panel. */
export class PublisherError extends Error {
  constructor(message, info = {}) {
    super(message);
    this.name = 'PublisherError';
    this.status = info.status;
    this.payload = info.payload;
  }
}

export const DEFAULT_BRANCH = 'main';
/** The default repository name is `<owner>` plus this suffix. */
export const REPO_NAME_SUFFIX = '-dsh-plugins';
const MAX_DESCRIPTION = 300;
const MAX_TOKEN_LENGTH = 4096;
const REPO_NAME = /^[A-Za-z0-9._-]{1,100}$/;
const OWNER_NAME = /^[A-Za-z0-9-]{1,39}$/;
const BRANCH_NAME = /^[A-Za-z0-9._/-]{1,200}$/;
/** A safe single path segment under plugins/ in the published workspace. */
const WORKSPACE_DIR_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
const LICENSE_IDS = [...Object.keys(LICENSES), 'none'];

/** The default repository name for a workspace owned by `owner`. */
export function defaultRepoName(owner) {
  return `${owner}${REPO_NAME_SUFFIX}`;
}

// ---------------------------------------------------------------------------
// Input validation
// ---------------------------------------------------------------------------

function bool(value, fallback) {
  if (value === undefined || value === null) return fallback;
  if (typeof value === 'boolean') return value;
  throw new PublisherError('repository options must be booleans');
}

function tokenOf(args) {
  const token = typeof args.token === 'string' ? args.token.trim() : '';
  if (token === '') throw new PublisherError('a GitHub credential is required');
  if (token.length > MAX_TOKEN_LENGTH) throw new PublisherError('the GitHub credential is implausibly long');
  if (/\s/.test(token)) throw new PublisherError('the GitHub credential must not contain whitespace');
  return token;
}

/**
 * The selected plugin folders: `paths` (array) with `path` (single string)
 * accepted as a convenience. Absolute paths only, deduplicated in order.
 */
function pathsOf(args) {
  const raw = Array.isArray(args.paths)
    ? args.paths
    : typeof args.path === 'string'
      ? [args.path]
      : [];
  /** @type {string[]} */
  const paths = [];
  const seen = new Set();
  for (const item of raw) {
    if (typeof item !== 'string') throw new PublisherError('every plugin folder must be given as a path string');
    const path = item.trim();
    if (path === '') throw new PublisherError('a plugin folder path is required');
    if (!path.startsWith('/')) throw new PublisherError('the plugin folder path must be absolute');
    if (seen.has(path)) continue;
    seen.add(path);
    paths.push(path);
  }
  if (paths.length === 0) throw new PublisherError('select at least one plugin folder');
  return paths;
}

function optionsOf(args) {
  const owner = typeof args.owner === 'string' ? args.owner.trim() : '';
  if (owner !== '' && !OWNER_NAME.test(owner)) {
    throw new PublisherError('the owner must be a GitHub user or organization name (alphanumerics and hyphens)');
  }
  const repo = typeof args.repo === 'string' ? args.repo.trim() : '';
  if (repo !== '' && !REPO_NAME.test(repo)) {
    throw new PublisherError('the repository name may only contain letters, digits, ".", "_" and "-"');
  }
  const description = typeof args.description === 'string' ? args.description.trim() : '';
  if (description.length > MAX_DESCRIPTION) {
    throw new PublisherError(`the description must be at most ${MAX_DESCRIPTION} characters`);
  }
  const branch = typeof args.branch === 'string' && args.branch.trim() !== '' ? args.branch.trim() : DEFAULT_BRANCH;
  if (!BRANCH_NAME.test(branch)) throw new PublisherError('the branch name is invalid');
  const license = typeof args.license === 'string' && args.license !== '' ? args.license : 'none';
  if (!LICENSE_IDS.includes(license)) {
    throw new PublisherError(`the license must be one of: ${LICENSE_IDS.join(', ')}`);
  }
  return {
    owner,
    repo,
    description,
    branch,
    license,
    isPrivate: bool(args.isPrivate, false),
    pages: bool(args.pages, false),
    readme: bool(args.readme, true),
    gitignore: bool(args.gitignore, true),
    update: bool(args.update, false),
  };
}

function baseNameOf(folder) {
  return folder.replace(/[/\\]+$/, '').split(/[/\\]/).filter(Boolean).pop() || '';
}

/**
 * The workspace directory one plugin occupies under plugins/. Folder names
 * must be safe single path segments; duplicates get a numeric suffix so two
 * folders from different roots can still share a workspace.
 */
function workspaceDirOf(folder, used) {
  const base = baseNameOf(folder);
  if (base === 'node_modules') {
    throw new PublisherError('the folder name "node_modules" cannot be published into a pnpm workspace');
  }
  if (!WORKSPACE_DIR_NAME.test(base)) {
    throw new PublisherError(
      `the folder name "${base}" cannot be a workspace package directory under plugins/; use letters, digits, ".", "_" and "-", starting with a letter or digit`,
    );
  }
  let dir = base;
  let counter = 2;
  while (used.has(dir)) {
    dir = `${base}-${counter}`;
    counter += 1;
  }
  used.add(dir);
  return dir;
}

/** Read a plugin's icon.svg (from its exports map) for the Pages pages, or ''. */
async function readIconSvg(entry) {
  const exports = entry.manifest.exports !== null && typeof entry.manifest.exports === 'object' ? entry.manifest.exports : null;
  const rel = exports !== null && typeof exports['./icon'] === 'string' ? exports['./icon'].replace(/^\.\//, '') : 'icon.svg';
  try {
    const content = await readFile(join(entry.folder, rel), 'utf8');
    return content.length <= 256 * 1024 ? content : '';
  } catch {
    return '';
  }
}

/** The client entry source of a plugin for the playable page, or ''. */
async function readClientSource(entry) {
  const exports = entry.manifest.exports !== null && typeof entry.manifest.exports === 'object' ? entry.manifest.exports : null;
  const rel = exports !== null && typeof exports['./client'] === 'string' ? exports['./client'].replace(/^\.\//, '') : 'client.js';
  const direct = entry.collected.files.get(rel);
  if (direct !== undefined) return direct.toString('utf8');
  try {
    const content = await readFile(join(entry.folder, rel), 'utf8');
    return content;
  } catch {
    return '';
  }
}

// ---------------------------------------------------------------------------
// Shared plan builder
// ---------------------------------------------------------------------------

/**
 * Validate every local input and read the selected folders. Everything here
 * runs before the first network call, so the panel gets precise errors
 * (folder compliance, package-name uniqueness, workspace directory naming)
 * without spending a rate-limited GitHub request.
 */
async function readLocalInputs(args) {
  const token = tokenOf(args);
  const paths = pathsOf(args);
  const options = optionsOf(args);

  /** @type {Array<{ folder: string, dir: string, manifest: object, collected: object, report: object }>} */
  const entries = [];
  /** @type {string[]} */
  const layoutWarnings = [];
  const usedDirs = new Set();
  const packageOwners = new Map();
  for (const path of paths) {
    const report = await inspectFolder(path);
    if (!report.ok) {
      throw new PublisherError(`the plugin folder ${path} does not comply with the DeepSeek Harness bundle conventions`, {
        payload: { path, report },
      });
    }
    const manifest = await readManifest(path);
    const pkgName = typeof manifest.name === 'string' ? manifest.name : '';
    if (packageOwners.has(pkgName)) {
      throw new PublisherError(
        `two selected plugins declare the same package name "${pkgName}" (${packageOwners.get(pkgName)} and ${path}); a pnpm workspace needs unique package names`,
      );
    }
    packageOwners.set(pkgName, path);
    const dir = workspaceDirOf(path, usedDirs);
    if (dir !== baseNameOf(path)) {
      layoutWarnings.push(`the folder ${path} is published as plugins/${dir}/ because another selected folder already uses that directory name`);
    }
    try {
      await stat(join(path, 'pnpm-workspace.yaml'));
      layoutWarnings.push(`${path} contains its own pnpm-workspace.yaml; inside the published workspace only the repository root file is effective`);
    } catch {
      // No nested workspace file — the normal case.
    }
    const collected = await collectPluginFiles(path, manifest.files);
    entries.push({ folder: path, dir, manifest, collected, report });
  }
  return { token, paths, options, entries, layoutWarnings };
}

/**
 * Resolve the publish target against GitHub: the owner (explicit or the
 * verified account), the repository name, and — when the repository exists —
 * its default branch plus the state of the target branch ('exists', 'missing',
 * or 'empty').
 */
async function resolveRepoTarget({ apiBase, token, account, options, signal }) {
  const owner = options.owner !== '' ? options.owner : account.login;
  const repo = options.repo !== '' ? options.repo : defaultRepoName(owner);
  if (!REPO_NAME.test(repo)) {
    throw new PublisherError(`the repository name "${repo}" is not valid; set one explicitly`);
  }
  const existing = await getRepo({ apiBase, token, owner, repo, signal });
  let defaultBranch = null;
  let branch = null;
  if (existing !== null) {
    if (typeof existing.default_branch === 'string' && existing.default_branch !== '') defaultBranch = existing.default_branch;
    branch = await branchState({ apiBase, token, owner, repo, branch: options.branch, signal });
  }
  return { owner, repo, existing, defaultBranch, branch };
}

/**
 * Pull the remote workspace tree of an existing branch (git-pull semantics):
 * the head commit, the full recursive listing classified into file leaves and
 * subtree shas, and an inventory of the plugin packages the branch already
 * carries. Returns null when the branch has no head commit.
 */
async function pullWorkspaceTree({ apiBase, token, owner, repo, branch, signal }) {
  const headSha = await getBranchSha({ apiBase, token, owner, repo, branch, signal });
  if (headSha === null) return null;
  const remoteTreeSha = await getCommitTree({ apiBase, token, owner, repo, sha: headSha, signal });
  const remoteEntries = await listTreeRecursive({ apiBase, token, owner, repo, tree: remoteTreeSha, signal });
  /** @type {Map<string, { mode: string, type: string, sha: string }>} */
  const remoteLeaves = new Map();
  /** @type {Map<string, string>} */
  const remoteTreeShas = new Map();
  for (const entry of remoteEntries) {
    if (typeof entry.path !== 'string' || typeof entry.sha !== 'string') continue;
    if (entry.type === 'tree') remoteTreeShas.set(entry.path, entry.sha);
    else remoteLeaves.set(entry.path, entry);
  }
  const inventory = await remotePluginInventory({ apiBase, token, owner, repo, remoteLeaves, signal });
  return { headSha, remoteTreeSha, remoteLeaves, remoteTreeShas, inventory };
}

/**
 * Summarize the plugin packages a remote branch already carries under
 * plugins/: read each package.json blob and derive the same summary shape the
 * local scan produces, so the generated documents can merge remote and
 * selected plugins into one inventory. A remote package counts as playable
 * only when the branch actually carries docs/games/<dir>/{index.html,game.js}
 * — those files survive the merge, so the index keeps linking to them.
 */
async function remotePluginInventory({ apiBase, token, owner, repo, remoteLeaves, signal }) {
  const dirs = new Set();
  for (const path of remoteLeaves.keys()) {
    const match = path.match(/^plugins\/([^/]+)\//);
    if (match !== null) dirs.add(match[1]);
  }
  const summaries = [];
  for (const dir of [...dirs].sort()) {
    const pkgLeaf = remoteLeaves.get(`plugins/${dir}/package.json`);
    if (pkgLeaf === undefined) continue; // not a bundle package; its files are still kept
    try {
      const content = await getBlob({ apiBase, token, owner, repo, sha: pkgLeaf.sha, signal });
      const manifest = JSON.parse(content.toString('utf8'));
      if (manifest === null || typeof manifest !== 'object') continue;
      const dsh = manifest.dsh !== null && typeof manifest.dsh === 'object' ? manifest.dsh : null;
      summaries.push({
        dir,
        name: typeof manifest.name === 'string' && manifest.name !== '' ? manifest.name : dir,
        version: typeof manifest.version === 'string' && manifest.version !== '' ? manifest.version : '0.0.0',
        description: typeof manifest.description === 'string' ? manifest.description.trim() : '',
        hasClient: dsh !== null && dsh.client !== null && typeof dsh.client === 'object',
        gameHint: gameHintOf(manifest),
        playable: remoteLeaves.has(`docs/games/${dir}/index.html`) && remoteLeaves.has(`docs/games/${dir}/game.js`),
      });
    } catch {
      // An unreadable or invalid remote manifest: the directory stays in the
      // workspace (the merge keeps its files) but drops out of the summaries.
    }
  }
  return summaries;
}

/**
 * Build the exact workspace file set to push. Purely local: every network
 * phase (credential verification, repository target, remote tree pull)
 * happens before this call, and `remoteState` carries the pulled branch
 * state (null when there is nothing to merge into — a missing repository, a
 * missing branch, or an empty one).
 *
 * When a remote inventory is present, the generated workspace documents are
 * rendered from the MERGED plugin list (git-merge semantics): the selection
 * overrides the same workspace directory — a republished plugin only changes
 * its own files — and every other remote package is kept and listed.
 * Publishing a subset of the workspace therefore never erases previously
 * published plugins from the README or the Pages index.
 */
async function buildWorkspacePlan(local, account, target, remoteState) {
  const { token, options, entries, layoutWarnings } = local;
  const { owner, repo } = target;

  // 1. Workspace file set: pnpm-workspace.yaml + every plugin under plugins/.
  /** @type {Map<string, Buffer>} */
  const files = new Map();
  for (const entry of entries) {
    for (const [rel, buf] of entry.collected.files) {
      files.set(`plugins/${entry.dir}/${rel}`, buf);
    }
  }
  files.set('pnpm-workspace.yaml', Buffer.from(renderPnpmWorkspace(), 'utf8'));
  /** @type {string[]} */
  const generated = ['pnpm-workspace.yaml'];

  const addGenerated = (path, content) => {
    if (files.has(path)) {
      throw new PublisherError(`the workspace already contains "${path}"; disable the matching option or remove the file`);
    }
    files.set(path, Buffer.from(content, 'utf8'));
    generated.push(path);
  };

  const firstDescription = entries[0].report.meta.description;
  const pluginSummaries = [];
  for (const entry of entries) {
    pluginSummaries.push({
      dir: entry.dir,
      name: entry.report.meta.name,
      version: entry.report.meta.version,
      description: entry.report.meta.description,
      hasClient: entry.report.meta.hasClient,
      gameHint: entry.report.meta.gameHint,
      playable: false,
    });
  }

  // 2. Pre-compute which plugins get a playable page (Pages showcase only),
  //    so the README can reference them before the docs files exist.
  const playableSources = [];
  if (options.pages) {
    for (let i = 0; i < entries.length; i += 1) {
      const entry = entries[i];
      const summary = pluginSummaries[i];
      const gameSource = summary.gameHint && summary.hasClient ? await readClientSource(entry) : '';
      summary.playable = gameSource !== '';
      if (summary.playable) playableSources.push({ entry, summary, gameSource });
    }
  }

  // 3. Merge the remote inventory with the selection: a selected folder
  //    overrides the same workspace directory (a republished plugin keeps its
  //    slot), every other remote package stays listed, and a remote playable
  //    page survives the merge, so it keeps its Play link.
  const summariesByDir = new Map();
  if (remoteState !== null) {
    for (const summary of remoteState.inventory) summariesByDir.set(summary.dir, summary);
  }
  for (const summary of pluginSummaries) {
    const existing = summariesByDir.get(summary.dir);
    summariesByDir.set(summary.dir, existing !== undefined ? { ...summary, playable: summary.playable || existing.playable } : summary);
  }
  const mergedSummaries = [...summariesByDir.values()].sort((a, b) => a.dir.localeCompare(b.dir));
  const selectedDirs = new Set(pluginSummaries.map((summary) => summary.dir));
  const keptRemote = mergedSummaries.filter((summary) => !selectedDirs.has(summary.dir));

  // 4. The full planned layout, for the README's workspace tree: every file
  //    the merged workspace will carry — remote files included, so the tree
  //    shows the plugins this publish keeps — plus the generated documents.
  const generatedPaths = [];
  if (options.readme) generatedPaths.push('README.md');
  if (options.license !== 'none') generatedPaths.push('LICENSE');
  if (options.gitignore) generatedPaths.push('.gitignore');
  if (options.pages) {
    for (const { entry } of playableSources) {
      generatedPaths.push(`docs/games/${entry.dir}/game.js`, `docs/games/${entry.dir}/index.html`);
    }
    generatedPaths.push('docs/index.html');
  }
  const plannedPaths = new Set([...files.keys(), ...generatedPaths]);
  if (remoteState !== null) {
    for (const path of remoteState.remoteLeaves.keys()) plannedPaths.add(path);
  }

  if (options.readme) {
    addGenerated(
      'README.md',
      renderWorkspaceReadme({
        owner,
        repo,
        description: options.description !== '' ? options.description : firstDescription,
        licenseLabel: options.license === 'none' ? '' : licenseLabel(options.license),
        pagesUrl: options.pages ? pagesUrl(owner, repo) : null,
        plugins: mergedSummaries,
        filePaths: [...plannedPaths],
      }),
    );
  }
  if (options.license !== 'none') {
    addGenerated('LICENSE', renderLicense(options.license, account.login));
  }
  if (options.gitignore) {
    addGenerated('.gitignore', renderGitignore());
  }

  // 5. GitHub Pages showcase: workspace index + one playable page per
  //    detected game plugin that carries a client. The index lists the merged
  //    inventory, so previously published plugins keep their cards.
  if (options.pages) {
    for (const { entry, summary, gameSource } of playableSources) {
      const iconSvg = await readIconSvg(entry);
      addGenerated(
        `docs/games/${entry.dir}/game.js`,
        gameSource,
      );
      addGenerated(
        `docs/games/${entry.dir}/index.html`,
        renderPlayableGame({
          title: summary.name,
          description: summary.description,
          owner,
          repo,
          dir: entry.dir,
          iconSvg,
        }),
      );
    }
    addGenerated(
      'docs/index.html',
      renderWorkspacePagesIndex({
        owner,
        repo,
        description: options.description !== '' ? options.description : firstDescription,
        pagesUrl: pagesUrl(owner, repo),
        plugins: mergedSummaries,
      }),
    );
  }

  let totalBytes = 0;
  for (const buf of files.values()) totalBytes += buf.length;
  const notes = [];
  if (keptRemote.length > 0) {
    notes.push(`the branch already carries ${keptRemote.length} plugin${keptRemote.length === 1 ? '' : 's'} outside this selection (${keptRemote.map((summary) => summary.dir).join(', ')}); kept in the workspace and listed in the README${options.pages ? ' and the Pages index' : ''}`);
  }
  return { token, options, account, owner, repo, entries, pluginSummaries, mergedSummaries, keptRemote, files, generated, layoutWarnings, notes, totalBytes };
}

// ---------------------------------------------------------------------------
// Prepare phase (panel preview)
// ---------------------------------------------------------------------------

/**
 * Validate everything and return the exact plan without writing to GitHub.
 * When the target branch already exists, the remote workspace tree is pulled
 * so the plan's generated documents match what an update would render: the
 * merged plugin inventory, selection included.
 * @param {object} args - { token, paths|path, owner?, repo?, description?, branch?, license?, isPrivate?, pages?, readme?, gitignore?, update? }
 * @param {{ apiBase: string }} config
 * @param {AbortSignal} [signal]
 */
export async function preparePublish(args, config, signal) {
  const local = await readLocalInputs(args);
  const { token, options } = local;
  const apiBase = config.apiBase;

  // Credential (first network call), then the target repository and — when
  // the target branch already exists — the remote workspace state the
  // generated documents must be merged with.
  let verified;
  try {
    verified = await verifyToken({ apiBase, token, signal });
  } catch (err) {
    if (err instanceof GitHubError) {
      throw new PublisherError(err.message, { status: err.status, payload: { rateResetAt: err.rateResetAt } });
    }
    throw err;
  }
  const target = await resolveRepoTarget({ apiBase, token, account: verified.account, options, signal });
  const remoteState = target.branch === 'exists'
    ? await pullWorkspaceTree({ apiBase, token, owner: target.owner, repo: target.repo, branch: options.branch, signal })
    : null;

  const p = await buildWorkspacePlan(local, verified.account, target, remoteState);
  const skipped = p.entries.flatMap((entry) =>
    entry.collected.skipped.map((item) => ({ path: `plugins/${entry.dir}/${item.path}`, reason: item.reason })),
  );
  return {
    ok: true,
    account: p.account,
    plan: {
      owner: p.owner,
      repo: p.repo,
      name: `${p.owner}/${p.repo}`,
      url: installUrl(p.owner, p.repo),
      branch: p.options.branch,
      isPrivate: p.options.isPrivate,
      description: p.options.description !== '' ? p.options.description : p.pluginSummaries[0].description,
      pages: p.options.pages ? pagesUrl(p.owner, p.repo) : null,
      license: p.options.license === 'none' ? null : { id: p.options.license, label: licenseLabel(p.options.license) },
      plugins: p.entries.map((entry, index) => ({
        folder: entry.folder,
        dir: p.pluginSummaries[index].dir,
        name: p.pluginSummaries[index].name,
        version: p.pluginSummaries[index].version,
        description: p.pluginSummaries[index].description,
        hasClient: p.pluginSummaries[index].hasClient,
        gameHint: p.pluginSummaries[index].gameHint,
        playable: p.pluginSummaries[index].playable,
        installSpec: installSpec(p.owner, p.repo, entry.dir),
        treeUrl: treeUrl(p.owner, p.repo, p.options.branch, entry.dir),
        files: entry.collected.files.size,
        bytes: entry.collected.totalBytes,
      })),
      files: [...p.files.entries()]
        .map(([path, buf]) => ({ path, bytes: buf.length }))
        .sort((a, b) => a.path.localeCompare(b.path)),
      generated: p.generated,
      skipped,
      totalBytes: p.totalBytes,
      keptRemote: p.keptRemote.map((summary) => ({ dir: summary.dir, name: summary.name, version: summary.version })),
    },
    warnings: [
      ...p.layoutWarnings,
      ...p.notes,
      ...p.entries.flatMap((entry) => entry.report.warnings),
      ...p.account.warnings ?? [],
    ],
  };
}

// ---------------------------------------------------------------------------
// Publish phase
// ---------------------------------------------------------------------------

/**
 * Create (when missing) or refresh the workspace repository, push the file
 * set as a single commit, and optionally enable GitHub Pages. Refuses to
 * overwrite a branch that already has commits unless the update option asks
 * for an in-place refresh: the update pulls the branch tree first (git-pull
 * semantics), renders the generated workspace documents from the merged
 * plugin inventory so previously published plugins stay listed (git-merge
 * semantics), merges the selection over the remote tree, and appends one
 * commit through the git data API. A brand-new empty repository receives one
 * seed file through the contents API (the only call GitHub accepts there) and
 * merges the rest the same way.
 * @param {object} args - same shape as preparePublish
 * @param {{ apiBase: string }} config
 * @param {AbortSignal} [signal]
 * @param {(done: number, total: number) => void} [onProgress]
 */
export async function publishPlugin(args, config, signal, onProgress) {
  const local = await readLocalInputs(args);
  const { token, options, entries } = local;
  const apiBase = config.apiBase;
  const branch = options.branch;

  // Credential (first network call), then the target repository.
  let verified;
  try {
    verified = await verifyToken({ apiBase, token, signal });
  } catch (err) {
    if (err instanceof GitHubError) {
      throw new PublisherError(err.message, { status: err.status, payload: { rateResetAt: err.rateResetAt } });
    }
    throw err;
  }
  const account = verified.account;
  const target = await resolveRepoTarget({ apiBase, token, account, options, signal });
  const { owner, repo } = target;

  // Repository: create when missing; leave an existing history alone unless
  // the update option asks for an in-place refresh. An empty repository (no
  // commits at all) cannot be pushed through the git data API: GitHub answers
  // every git-database call on it with 409 "Git Repository is empty". Its
  // first content therefore goes through the contents API, which initializes
  // the repository and creates the branch.
  let defaultBranch = target.defaultBranch;
  let viaContents = false;
  let updateMode = false;
  let remoteState = null;
  if (target.existing !== null) {
    if (target.branch === 'exists') {
      if (!options.update) {
        throw new PublisherError(`the repository ${owner}/${repo} already has commits on "${branch}"; turn on the update option to refresh it in place, or publish to another repository`, {
          payload: { url: installUrl(owner, repo) },
        });
      }
      updateMode = true;
      // Pull the branch tree BEFORE the plan is built: the generated
      // workspace documents (README, Pages index) are rendered from the
      // merged plugin inventory, so publishing a subset of the workspace can
      // never erase previously published plugins from the documents.
      remoteState = await pullWorkspaceTree({ apiBase, token, owner, repo, branch, signal });
      if (remoteState === null) {
        throw new PublisherError(`the branch ${branch} of ${owner}/${repo} disappeared while publishing`);
      }
    }
    viaContents = target.branch === 'empty';
  } else {
    let created = null;
    try {
      created = await createRepo({
        apiBase,
        token,
        owner,
        selfOwner: account.login,
        name: repo,
        description: options.description !== '' ? options.description : entries[0].report.meta.description,
        isPrivate: options.isPrivate,
        signal,
      });
    } catch (err) {
      if (err instanceof GitHubError && err.status === 422) {
        throw new PublisherError(`GitHub refused to create ${owner}/${repo} (422): the name may already exist or the credential lacks permission`, {
          payload: { errors: err.errors },
        });
      }
      throw err;
    }
    if (created !== null && typeof created === 'object' && typeof created.default_branch === 'string' && created.default_branch !== '') {
      defaultBranch = created.default_branch;
    }
    viaContents = true;
  }

  // The exact file set, rendered against the pulled remote state.
  const p = await buildWorkspacePlan(local, account, target, remoteState);
  const { files } = p;

  // Push the workspace — always as a single commit. An update merges the
  // selection into the existing branch tree through the git data API; a
  // brand-new empty repository gets one seed file through the contents API
  // (the only call GitHub accepts on a zero-commit repository) and merges
  // the rest over that commit through the git data API; a missing branch on
  // a non-empty repository gets the whole workspace as one fresh commit.
  const names = p.pluginSummaries.map((plugin) => plugin.name);
  const label = names.length <= 3 ? names.join(', ') : `${names.slice(0, 3).join(', ')} +${names.length - 3} more`;
  const commitMessage = `Publish ${label} to the ${owner}/${repo} workspace via DeepSeek Harness plugin-publisher-v2`;
  let commitSha = null;
  let effectiveBranch = branch;
  let updatedFiles = files.size;
  if (updateMode) {
    // `remoteState` was pulled before the plan was built, so the merged
    // documents and the merged tree come from the same branch snapshot.
    const refresh = await refreshWorkspaceOnce({ apiBase, token, owner, repo, branch, files, message: commitMessage, remoteState, signal, onProgress });
    commitSha = refresh.commitSha;
    updatedFiles = refresh.updated;
  } else if (viaContents) {
    effectiveBranch = defaultBranch !== null ? defaultBranch : branch;
    const sorted = [...files.keys()].sort();
    const seedPath = sorted[0];
    const seed = await putFile({
      apiBase,
      token,
      owner,
      repo,
      path: seedPath,
      content: files.get(seedPath),
      message: commitMessage,
      signal,
    });
    if (seed !== null && typeof seed === 'object' && seed.commit !== null && typeof seed.commit.sha === 'string') {
      commitSha = seed.commit.sha;
    }
    if (sorted.length > 1) {
      // The seed created the branch: pull it back and merge the rest over it.
      const seededState = await pullWorkspaceTree({ apiBase, token, owner, repo, branch: effectiveBranch, signal });
      if (seededState === null) {
        throw new PublisherError(`the branch ${effectiveBranch} of ${owner}/${repo} disappeared while publishing`);
      }
      const refresh = await refreshWorkspaceOnce({
        apiBase,
        token,
        owner,
        repo,
        branch: effectiveBranch,
        files,
        message: `Add the ${owner}/${repo} workspace content via DeepSeek Harness plugin-publisher-v2`,
        remoteState: seededState,
        signal,
        onProgress,
      });
      if (refresh.commitSha !== null) commitSha = refresh.commitSha;
    }
  } else {
    const tree = await uploadTree({
      apiBase,
      token,
      owner,
      repo,
      files,
      signal,
      onProgress: (done, total) => {
        if (onProgress) onProgress(done, total);
      },
    });
    const commit = await createCommit({
      apiBase,
      token,
      owner,
      repo,
      message: commitMessage,
      tree,
      signal,
    });
    await createRef({ apiBase, token, owner, repo, branch, sha: commit.sha, signal });
    commitSha = commit.sha;
  }

  // GitHub Pages for the generated docs/ showcase. A Pages failure must not
  // fail the publish; it is reported alongside the result instead.
  let pages = null;
  if (options.pages) {
    try {
      pages = await enablePages({ apiBase, token, owner, repo, branch: effectiveBranch, path: '/docs', signal });
    } catch (err) {
      pages = { error: err instanceof GitHubError ? err.message : String((err && err.message) || err) };
    }
  }

  return {
    ok: true,
    result: {
      repo: {
        owner,
        name: repo,
        url: installUrl(owner, repo),
        branch: effectiveBranch,
        isPrivate: options.isPrivate,
      },
      commit: { sha: commitSha },
      pages,
      pagesUrl: options.pages ? pagesUrl(owner, repo) : null,
      files: files.size,
      updated: updateMode ? updatedFiles : null,
      totalBytes: p.totalBytes,
      plugins: p.entries.map((entry, index) => ({
        dir: p.pluginSummaries[index].dir,
        name: p.pluginSummaries[index].name,
        version: p.pluginSummaries[index].version,
        installSpec: installSpec(owner, repo, entry.dir),
        treeUrl: treeUrl(owner, repo, effectiveBranch, entry.dir),
      })),
    },
    warnings: [
      ...p.layoutWarnings,
      ...p.notes,
      ...p.entries.flatMap((entry) => entry.report.warnings),
      ...account.warnings ?? [],
    ],
  };
}

// ---------------------------------------------------------------------------
// Push helpers
// ---------------------------------------------------------------------------

/**
 * Refresh an existing branch in place as ONE commit through the git data API:
 * merge the planned workspace files over the pulled branch state, upload only
 * the blobs that actually changed (unchanged files reuse the remote blob and
 * tree shas), create a single commit whose parent is the current head, and
 * fast-forward the branch ref.
 *
 * This is the "pull, add the selection, push once" path: `remoteState` is the
 * branch tree pulled BEFORE the plan was built (git-pull semantics), so the
 * merged documents and the merged tree come from the same branch snapshot;
 * nothing is written until that state has been read, and the whole merge —
 * the selection plus every remote file the selection does not carry — lands
 * as one appended commit. History is never rewritten, and files the current
 * selection does not carry are kept, so a workspace can accumulate plugins
 * across publishes.
 *
 * @param {object} params
 * @param {Map<string, Buffer>} params.files - the planned workspace file set
 * @param {string} params.message - commit message for the merge commit
 * @param {{ headSha: string, remoteLeaves: Map<string, { mode: string, type: string, sha: string }>, remoteTreeShas: Map<string, string> }} params.remoteState - the pulled branch state
 * @param {(done: number, total: number) => void} [params.onProgress]
 * @returns {Promise<{ commitSha: string | null, updated: number, unchanged: number }>}
 *   `commitSha` is null when nothing changed (no commit was created).
 */
async function refreshWorkspaceOnce({ apiBase, token, owner, repo, branch, files, message, remoteState, signal, onProgress }) {
  if (remoteState === null) {
    throw new PublisherError(`the branch ${branch} of ${owner}/${repo} disappeared while publishing`);
  }
  const { headSha, remoteLeaves, remoteTreeShas } = remoteState;

  // Classify: every planned file either matches the branch (the remote
  // entry is kept untouched) or joins the change set.
  const sorted = [...files.keys()].sort();
  const total = sorted.length;
  /** @type {Array<{ path: string, content: Buffer }>} */
  const changed = [];
  let unchanged = 0;
  for (let index = 0; index < total; index += 1) {
    const path = sorted[index];
    const content = files.get(path);
    const remote = remoteLeaves.get(path);
    if (remote !== undefined && remote.sha === gitBlobSha(content)) {
      unchanged += 1;
    } else {
      changed.push({ path, content });
    }
    if (onProgress) onProgress(index + 1, total);
  }
  if (changed.length === 0) {
    return { commitSha: null, updated: 0, unchanged };
  }

  // Upload only the blobs that actually changed.
  /** @type {Map<string, string>} path -> new blob sha */
  const newBlobShas = new Map();
  for (const { path, content } of changed) {
    newBlobShas.set(path, await createBlob({ apiBase, token, owner, repo, content, signal }));
  }

  // Build the merged tree: start from every remote leaf (kept verbatim, so
  //    remote-only files and their modes survive), overlay the change set.
  //    A directory whose subtree holds no change keeps its remote tree sha.
  const root = { dirs: new Map(), files: new Map() };
  /** @type {Set<string>} directory paths that must be recreated ('' = root) */
  const dirtyDirs = new Set(['']);
  const markPathDirty = (filePath) => {
    const segments = filePath.split('/');
    dirtyDirs.add('');
    let prefix = '';
    for (let i = 0; i < segments.length - 1; i += 1) {
      prefix = prefix === '' ? segments[i] : `${prefix}/${segments[i]}`;
      dirtyDirs.add(prefix);
    }
  };
  const dirNodeFor = (filePath) => {
    let node = root;
    for (const segment of filePath.split('/')) {
      // A remote file where the selection needs a directory: the directory wins.
      if (node.files.has(segment)) node.files.delete(segment);
      if (!node.dirs.has(segment)) node.dirs.set(segment, { dirs: new Map(), files: new Map() });
      node = node.dirs.get(segment);
    }
    return node;
  };
  for (const [path, leaf] of remoteLeaves) {
    const segments = path.split('/');
    const name = segments.pop();
    const parent = segments.length === 0 ? root : dirNodeFor(segments.join('/'));
    parent.files.set(name, leaf);
  }
  for (const { path } of changed) {
    const segments = path.split('/');
    const name = segments.pop();
    const parent = segments.length === 0 ? root : dirNodeFor(segments.join('/'));
    // A remote subtree where the selection needs a file: the file wins.
    if (parent.dirs.has(name)) parent.dirs.delete(name);
    parent.files.set(name, { mode: '100644', type: 'blob', sha: newBlobShas.get(path) });
    markPathDirty(path);
  }

  // Upload bottom-up: directories present on the remote with no change
  //    anywhere inside reuse their remote tree sha; the rest are recreated
  //    from their merged children.
  const mustRecreate = (dirPath) => {
    for (const dirty of dirtyDirs) {
      if (dirty === dirPath || dirty.startsWith(`${dirPath}/`)) return true;
    }
    return false;
  };
  async function buildTree(node, dirPath) {
    /** @type {Array<{ path: string, mode: string, type: string, sha: string }>} */
    const entries = [];
    for (const [name, child] of node.dirs) {
      const childPath = dirPath === '' ? name : `${dirPath}/${name}`;
      const sha = !mustRecreate(childPath) && remoteTreeShas.has(childPath)
        ? remoteTreeShas.get(childPath)
        : await buildTree(child, childPath);
      entries.push({ path: name, mode: '040000', type: 'tree', sha });
    }
    for (const [name, leaf] of node.files) {
      entries.push({ path: name, mode: leaf.mode, type: leaf.type, sha: leaf.sha });
    }
    if (entries.length === 0) throw new GitHubError('the merged tree is empty: nothing to commit');
    return createTree({ apiBase, token, owner, repo, entries, signal });
  }
  const tree = await buildTree(root, '');

  // One commit on top of the current head, then fast-forward the branch.
  const commit = await createCommit({ apiBase, token, owner, repo, message, tree, parents: [headSha], signal });
  await updateRef({ apiBase, token, owner, repo, branch, sha: commit.sha, signal });
  return { commitSha: commit.sha, updated: changed.length, unchanged };
}

/** Git blob object id (sha1) of a buffer — the value `git hash-object` reports. */
function gitBlobSha(content) {
  return createHash('sha1').update(`blob ${content.length}\u0000`).update(content).digest('hex');
}
