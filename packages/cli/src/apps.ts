import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * `ulabase app new`: an app downloaded from a template, into a new folder.
 *
 * A template is a repository of the `ulabase` organization that GitHub marks as one (the
 * "Template repository" setting, `is_template` in its API), named as it is: `--from
 * starter-react`, `--from yoga-studio`. No list is written here: a template published tomorrow
 * works with the command of today. The option takes a name and never an address, so the code
 * `npm install` then runs comes from the `ulabase` organization only.
 *
 * `--starter x` is the older form, kept as a shortcut: the repository `starter-x`.
 */

/** The GitHub organization the templates live in. */
export const TEMPLATES_OWNER = 'ulabase';

/** @deprecated Use {@link TEMPLATES_OWNER}. */
export const STARTERS_OWNER = TEMPLATES_OWNER;

/** What the name of a base app's repository begins with, as `--starter` adds it. */
export const STARTER_PREFIX = 'starter-';

/** A starter's name: what follows `starter-` in the name of its repository. */
export function isStarterName(name: string): boolean {
  return /^[a-z0-9][a-z0-9-]{0,62}$/.test(name);
}

/** The name of a repository of the organization: a name, never an owner or an address. */
export function isRepoName(name: string): boolean {
  return /^[a-z0-9][a-z0-9._-]{0,99}$/.test(name) && !name.includes('..');
}

/** The name of an app: a folder and an npm package name at once. */
export function isAppName(name: string): boolean {
  return /^[a-z0-9][a-z0-9._-]{0,99}$/.test(name);
}

/** The repository `--starter x` names: `starter-x`. */
export function starterRepo(starter: string): string {
  if (!isStarterName(starter)) {
    throw new Error(`not a starter name: ${starter}`);
  }
  return `${STARTER_PREFIX}${starter}`;
}

/** Where a template is cloned from. */
export function templateRepoUrl(repo: string): string {
  if (!isRepoName(repo)) {
    throw new Error(`not a repository name: ${repo}`);
  }
  return `https://github.com/${TEMPLATES_OWNER}/${repo}.git`;
}

/** The page of a template's repository, for who wants to download it by hand. */
export function templateRepoPage(repo: string): string {
  return `https://github.com/${TEMPLATES_OWNER}/${repo}`;
}

/** Where a starter is cloned from: the template `starter-<name>`. */
export function starterRepoUrl(starter: string): string {
  return templateRepoUrl(starterRepo(starter));
}

/** The page of a starter's repository. */
export function starterRepoPage(starter: string): string {
  return templateRepoPage(starterRepo(starter));
}

/** A template as the list shows it: the repository's name and its one-line description. */
export interface Template {
  name: string;
  description: string;
}

type Transport = (url: string, init?: RequestInit) => Promise<Response>;

const GITHUB_HEADERS = { Accept: 'application/vnd.github+json', 'User-Agent': 'ulabase-cli' };

interface GithubRepo {
  name?: string;
  description?: string | null;
  archived?: boolean;
  is_template?: boolean;
}

/**
 * The templates that exist now: the public repositories of the organization that GitHub marks
 * as templates, not archived. Read from GitHub when asked, so the list is never written in this
 * package.
 *
 * @returns the templates, sorted by name, or `null` when GitHub could not be asked
 */
export async function listTemplates(transport: Transport = fetch): Promise<Template[] | null> {
  try {
    const res = await transport(`https://api.github.com/orgs/${TEMPLATES_OWNER}/repos?type=public&per_page=100`, {
      headers: GITHUB_HEADERS,
    });
    if (!res.ok) return null;
    const repos = (await res.json()) as GithubRepo[];
    return repos
      .filter(r => typeof r.name === 'string' && r.is_template === true && !r.archived && isRepoName(r.name))
      .map(r => ({ name: r.name!, description: r.description ?? '' }))
      .sort((a, b) => a.name.localeCompare(b.name));
  } catch {
    return null;
  }
}

/**
 * What GitHub says of a repository of the organization: whether it exists and whether it is a
 * template. A renamed repository answers with its new name, as GitHub redirects the old one.
 *
 * @returns `null` when GitHub could not be asked
 */
export async function templateStatus(
  repo: string,
  transport: Transport = fetch
): Promise<{ exists: boolean; template: boolean } | null> {
  try {
    const res = await transport(`https://api.github.com/repos/${TEMPLATES_OWNER}/${repo}`, { headers: GITHUB_HEADERS });
    if (res.status === 404) return { exists: false, template: false };
    if (!res.ok) return null;
    const r = (await res.json()) as GithubRepo;
    return { exists: true, template: r.is_template === true && !r.archived };
  } catch {
    return null;
  }
}

/**
 * @deprecated Use {@link listTemplates}. The starters by the old rule: the public repositories
 * whose name begins with `starter-`, by the name that follows.
 */
export async function listStarters(transport: Transport = fetch): Promise<string[] | null> {
  try {
    const res = await transport(`https://api.github.com/orgs/${TEMPLATES_OWNER}/repos?type=public&per_page=100`, {
      headers: GITHUB_HEADERS,
    });
    if (!res.ok) return null;
    const repos = (await res.json()) as GithubRepo[];
    return repos
      .filter(r => typeof r.name === 'string' && r.name.startsWith(STARTER_PREFIX) && !r.archived)
      .map(r => r.name!.slice(STARTER_PREFIX.length))
      .filter(isStarterName)
      .sort();
  } catch {
    return null;
  }
}

/** Whether a folder can receive a new app: it does not exist, or it is empty. */
export function folderIsFree(dir: string): boolean {
  return !existsSync(dir) || readdirSync(dir).length === 0;
}

/** Whether git is on this machine. `app new` clones, so it needs it. */
export function hasGit(): boolean {
  return spawnSync('git', ['--version'], { stdio: 'ignore' }).status === 0;
}

/**
 * Clone a template's default branch into a folder, without its history.
 *
 * `git clone` and not the archive of the repository, by decision: GitHub counts clones in the
 * traffic of a repository and does not count downloads of the archive, so each new app shows in
 * the statistics of its template.
 *
 * @returns whether the clone succeeded
 */
export function cloneTemplate(repo: string, dir: string): boolean {
  const res = spawnSync('git', ['clone', '--depth', '1', '--quiet', templateRepoUrl(repo), dir], {
    stdio: ['ignore', 'ignore', 'pipe'],
    // never stop to ask for a GitHub user: a repository that does not exist must fail, not prompt
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
  });
  if (res.status !== 0) {
    // a failed clone may leave the folder behind, and it was free when we started
    if (existsSync(dir) && readdirSync(dir).every(f => f === '.git')) {
      rmSync(dir, { recursive: true, force: true });
    }
    return false;
  }
  rmSync(join(dir, '.git'), { recursive: true, force: true });
  removeRepositoryFiles(dir);
  return true;
}

/** @deprecated Use {@link cloneTemplate}: the starter `x` is the template `starter-x`. */
export function cloneStarter(starter: string, dir: string): boolean {
  return cloneTemplate(starterRepo(starter), dir);
}

/** What a template's repository holds for itself: its CI and its generated wiki. */
const REPOSITORY_FOLDERS = ['.github', 'openwiki'];

/** The files that tell a coding agent about that wiki, between these two markers. */
const WIKI_BLOCK = /<!-- OPENWIKI:START -->[\s\S]*?<!-- OPENWIKI:END -->\n?/g;

/**
 * Take out of a new app what belongs to the template's repository and not to the app.
 *
 * `.github` is the template's own CI: one of its workflows refuses a commit that carries the
 * address of a service, which is exactly what the user's app must have. `openwiki` is a wiki
 * generated from the template's code, kept current by that CI: in the user's project nothing
 * updates it, and it would describe code that has moved on. `AGENTS.md` and `CLAUDE.md` lose the
 * block that points a coding agent at that wiki, and go when nothing else is in them.
 */
export function removeRepositoryFiles(dir: string): void {
  for (const folder of REPOSITORY_FOLDERS) {
    rmSync(join(dir, folder), { recursive: true, force: true });
  }
  for (const name of ['AGENTS.md', 'CLAUDE.md']) {
    const file = join(dir, name);
    if (!existsSync(file)) continue;
    const rest = readFileSync(file, 'utf8').replace(WIKI_BLOCK, '');
    if (rest.trim() === '') rmSync(file, { force: true });
    else writeFileSync(file, rest.replace(/^\n+/, ''));
  }
}

/**
 * Write the app's name into the `package.json` the template came with.
 *
 * Only the `name` value is replaced, in the text: the rest of the file keeps its order and its
 * spacing, so the first commit of the new project is not a reformatting of it.
 *
 * @returns whether there was a `package.json` with a name to replace
 */
export function nameThePackage(dir: string, name: string): boolean {
  const file = join(dir, 'package.json');
  if (!existsSync(file)) return false;

  const text = readFileSync(file, 'utf8');
  const named = /^(\s*"name"\s*:\s*)"[^"]*"/m;
  if (!named.test(text)) return false;

  writeFileSync(file, text.replace(named, `$1${JSON.stringify(name)}`));
  return true;
}

/** `npm install` in the new folder, with its output on the terminal. */
export function installPackages(dir: string): boolean {
  const res = spawnSync('npm', ['install'], {
    cwd: dir,
    stdio: 'inherit',
    // npm is npm.cmd on Windows, which only a shell resolves
    shell: process.platform === 'win32',
  });
  return res.status === 0;
}

/** The script that starts the app, read from its `package.json`: `dev`, else `start`. */
export function startCommand(dir: string): string {
  try {
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as {
      scripts?: Record<string, string>;
    };
    if (pkg.scripts?.['dev']) return 'npm run dev';
    if (pkg.scripts?.['start']) return 'npm start';
  } catch {
    // no package.json, or not JSON: fall through to the usual name
  }
  return 'npm run dev';
}
