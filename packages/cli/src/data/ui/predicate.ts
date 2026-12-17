/**
 * The predicate of a permission: which requests it is about. What can be written where the cursor is,
 * and the mistakes that can be seen without asking. Whether it is right is for the service to say:
 * see `checkPredicate` in `services.ts`.
 */
import type { Suggestion } from './assist.js';

/** `write` has the cursor where `|` is. */
const list = (all: Record<string, [about: string, write: string]>): Suggestion[] =>
  Object.entries(all).map(([name, [about, write]]) => ({ name, about, value: '', write }));

const COMMON = list({
  'path-prefix': ['the path starts with', "path-prefix('/|')"],
  path: ['the path is', "path('/|')"],
  'path-template': ['the path has variables: /users/{id}', "path-template('/|')"],
  method: ['the method is', 'method(|)'],
  equals: ['two values are the same', "equals(|, '')"],
  in: ['a value is in a list', "in(value='|', array=@user.roles)"],
  'bson-request-whitelist': ['the body has only these fields', 'bson-request-whitelist(|)'],
  'bson-request-blacklist': ['the body has none of these fields', 'bson-request-blacklist(|)'],
  'bson-request-contains': ['the body has all of these fields', 'bson-request-contains(|)'],
});

const OTHERS = list({
  'path-suffix': ['the path ends with', "path-suffix('|')"],
  regex: ['a value matches a pattern', "regex(pattern='|', value=%R)"],
  contains: ['a value has a text in it', "contains(value=|, search='')"],
  exists: ['a value is there', 'exists(|)'],
  gte: ['a number is greater than or equal to another', 'gte(|, 0)'],
  lte: ['a number is less than or equal to another', 'lte(|, 0)'],
  'bson-request-prop-equals': ['a field of the body has a value', "bson-request-prop-equals(key=|, value='')"],
  'bson-request-is-document': ['the body is one document', 'bson-request-is-document()|'],
  'bson-request-is-array': ['the body is a bulk write', 'bson-request-is-array()|'],
  'bson-request-array-contains': ['an array of the body has these values', 'bson-request-array-contains(key=|, values={})'],
  'bson-request-array-is-subset': ['an array of the body has only these values', 'bson-request-array-is-subset(key=|, values={})'],
  'qparams-whitelist': ['the query has only these parameters', 'qparams-whitelist(|)'],
  'qparams-blacklist': ['the query has none of these parameters', 'qparams-blacklist(|)'],
  'qparams-contain': ['the query has all of these parameters', 'qparams-contain(|)'],
  'qparams-size': ['how many parameters the query has', 'qparams-size(|)'],
  secure: ['the request came over HTTPS', 'secure|'],
  idempotent: ['the method can be repeated safely', 'idempotent|'],
  'auth-required': ['the request needs a sign-in', 'auth-required|'],
  'max-content-size': ['the body is not larger than', 'max-content-size(|)'],
  'min-content-size': ['the body is not smaller than', 'min-content-size(|)'],
  'request-larger-than': ['the body is larger than', 'request-larger-than(|)'],
  'request-smaller-than': ['the body is smaller than', 'request-smaller-than(|)'],
});

const NOT = list({ not: ['the opposite of a condition', 'not |'] });
const JOINS = list({ and: ['both conditions', 'and |'], or: ['at least one of them', 'or |'] });

const METHOD_NAMES = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];
const METHODS = list(Object.fromEntries(METHOD_NAMES.slice(0, 5).map(m => [m, ['', `${m}|`]])));

const VARIABLES: Record<string, [about: string, write: string]> = {
  '@user._id': ['the id of who makes the request', '@user._id|'],
  '@user.roles': ['their roles', '@user.roles|'],
  '@team._id': ['their active team', '@team._id|'],
  '@team.role': ['their role in it', '@team.role|'],
  '@team.appRoles': ['their roles of the app in it', '@team.appRoles|'],
  '@team.licensed': ['whether they hold a seat in it', '@team.licensed|'],
  '@teams._id': ['all their teams', '@teams._id|'],
  '@teams.owner': ['the teams they own', '@teams.owner|'],
  '@teams.licensed': ['the teams where they hold a seat', '@teams.licensed|'],
  '@subscription.plan': ['the plan they pay for', '@subscription.plan|'],
  '@subscription.status': ['whether it is active', '@subscription.status|'],
  '@subscription.licensed': ['whether they hold a seat of it', '@subscription.licensed|'],
  '@request.body.': ['a field of the body', '@request.body.|'],
  '@qparams': ['a parameter of the query', "@qparams['|']"],
};

/** The variables, with the fields that the users of the service have. */
const variables = (userFields: string[]): Suggestion[] =>
  list({ ...VARIABLES, ...Object.fromEntries(userFields.map(f => [`@user.${f}`, ['a field of theirs', `@user.${f}|`]])) });

const IN_MONGO = list({
  '@now': ['the current date', '@now|'],
  '@request.path': ['the path of the request', '@request.path|'],
});

const KNOWN = new Set([...COMMON, ...OTHERS].map(p => p.name));
/** Those that need no brackets. */
const BARE = new Set(['true', 'false', 'secure', 'idempotent', 'auth-required']);

// ── Where the cursor is ──────────────────────────────────────────────────────

interface Spot {
  /** The predicates whose brackets are open, from the outside. `''` for the brackets of a group. */
  calls: string[];
  quoted: boolean;
  /** A condition ended, and what follows is `and` or `or`. */
  after: boolean;
}

function spotOf(before: string): Spot {
  const calls: string[] = [];
  let quote = '';
  let after = false;
  // the last name read: brackets after it are its own
  let name = '';
  for (const [token] of before.matchAll(/['"]|[()[\]]|\$\{[^}]*\}?|[\w@%.-]+|[^\s]/g)) {
    if (quote) {
      if (token === quote) quote = '';
    } else if (token === "'" || token === '"') quote = token;
    else if (token === '(' || token === '[') {
      calls.push(name);
      after = false;
    } else if (token === ')' || token === ']') {
      calls.pop();
      after = !calls.some(call => call !== '');
    } else if (!calls.some(call => call !== '')) after = !['and', 'or', 'not'].includes(token) && BARE.has(token);
    name = /^[\w-]+$/.test(token) && !['and', 'or', 'not'].includes(token) ? token : '';
  }
  return { calls, quoted: quote !== '', after };
}

/** What is typed of a name, at the end of what comes before the cursor. */
export const typedIn = (before: string) => /(?:[@$][\w.{]*|[A-Za-z][\w-]*)$/.exec(before)?.[0] ?? '';

/** What can be written at a place of a predicate. */
export function inPredicate(text: string, at: number, userFields: string[] = []): Suggestion[] {
  const typed = typedIn(text.slice(0, at));
  const { calls, quoted, after } = spotOf(text.slice(0, at - typed.length));
  if (quoted) return [];
  const call = calls.findLast(c => c !== '');
  let all: Suggestion[];
  if (call === undefined) all = after ? JOINS : [...COMMON, ...NOT, ...OTHERS];
  else if (call === 'method') all = METHODS;
  else if (/^(path|bson-request-(white|black)list|bson-request-contains|qparams)/.test(call)) return [];
  else {
    const declared = [...text.matchAll(/path-template\(([^)]*)\)/g)].flatMap(([, t = '']) => [...t.matchAll(/\{(\w+)\}/g)].map(m => m[1]!));
    all = [...list(Object.fromEntries(declared.map(v => [`\${${v}}`, ['the variable of the path', `\${${v}}|`]]))), ...variables(userFields)];
  }
  return matching(all, typed);
}

/** The variables that fit in a text of `mongo`: a variable is the whole text. */
export function inMongo(text: string, at: number, userFields: string[] = []): Suggestion[] {
  const typed = typedIn(text.slice(0, at));
  // any other text is a value like the others
  return text === '' || (typed.startsWith('@') && typed === text.slice(0, at)) ? matching([...variables(userFields), ...IN_MONGO], typed) : [];
}

function matching(all: Suggestion[], typed: string): Suggestion[] {
  const wanted = typed.toLowerCase();
  const starts = all.filter(s => s.name.toLowerCase().startsWith(wanted));
  const holds = wanted === '' ? [] : all.filter(s => !starts.includes(s) && s.name.toLowerCase().includes(wanted));
  const found = [...starts, ...holds];
  return found.length === 1 && found[0]!.name === typed ? [] : found;
}

// ── Mistakes ─────────────────────────────────────────────────────────────────

export interface PredicateMistake {
  message: string;
  /** Where, in the predicate. */
  at: number;
}

class Found extends Error {
  readonly at: number;

  constructor(message: string, at: number) {
    super(message);
    this.at = at;
  }
}

/** How many letters to change to go from a name to another. */
function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      next.push(Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1)));
    }
    row = next;
  }
  return row[b.length]!;
}

function closest(wrong: string): string {
  const [best] = [...KNOWN].map(known => ({ known, far: distance(wrong.toLowerCase(), known) })).sort((a, b) => a.far - b.far);
  return best && best.far <= Math.max(1, Math.floor(wrong.length / 3)) ? `: did you mean ${best.known}?` : '';
}

/** The first mistake of a predicate, or `null`. It knows the shape and the names, not every rule. */
export function predicateMistake(text: string): PredicateMistake | null {
  let i = 0;
  const skip = () => {
    while (/\s/.test(text[i] ?? '')) i++;
  };
  const word = () => /^[A-Za-z][\w-]*/.exec(text.slice(i))?.[0] ?? '';

  function args(call: string, start: number): void {
    const from = ++i;
    let depth = 1;
    let quote = -1;
    for (; i < text.length; i++) {
      const c = text[i]!;
      if (quote >= 0) {
        if (c === text[quote]) quote = -1;
      } else if (c === "'" || c === '"') quote = i;
      else if (c === '(' || c === '[') depth++;
      else if ((c === ')' || c === ']') && --depth === 0) break;
    }
    if (quote >= 0) throw new Found('these quotes are not closed', quote);
    if (i >= text.length) throw new Found(`the brackets of ${call} are not closed`, start);
    const inside = text.slice(from, i++);
    if (inside.trim() === '' && !/-is-(array|document)$|-whitelist$/.test(call) && !BARE.has(call)) throw new Found(`${call} needs a value`, from);
    if (call !== 'method') return;
    for (const value of inside.matchAll(/[^\s,'"{}]+/g)) {
      if (/^[A-Za-z]+$/.test(value[0]) && !METHOD_NAMES.includes(value[0].toUpperCase())) {
        throw new Found(`${value[0]} is not a method`, from + value.index);
      }
    }
  }

  function term(): void {
    skip();
    const start = i;
    if (text[i] === '(') {
      i++;
      level();
      if (text[i] !== ')') throw new Found('this bracket is not closed', start);
      i++;
      return;
    }
    const called = word();
    if (called === 'not') {
      i += 3;
      return term();
    }
    if (!called || called === 'and' || called === 'or') throw new Found('a condition is missing here', start);
    if (!KNOWN.has(called) && !BARE.has(called)) throw new Found(`there is no predicate ${called}${closest(called)}`, start);
    i += called.length;
    skip();
    if (text[i] === '(' || text[i] === '[') args(called, start);
    else if (!BARE.has(called)) throw new Found(`${called} needs its value in brackets`, start);
  }

  function level(): void {
    term();
    for (;;) {
      skip();
      if (i >= text.length || text[i] === ')') return;
      const join = word();
      if (join !== 'and' && join !== 'or') throw new Found('and, or is missing here', i);
      i += join.length;
      term();
    }
  }

  try {
    level();
    if (i < text.length) throw new Found('this bracket closes nothing', i);
    return null;
  } catch (err) {
    if (err instanceof Found) return { message: err.message, at: Math.min(err.at, Math.max(0, text.length - 1)) };
    throw err;
  }
}
