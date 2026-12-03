import * as fs from 'node:fs';
import * as path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';

export type ProposalInput = {
  kind: 'memory' | 'skill';
  scope: 'global' | 'project';
  name: string;
  content: string;
  reason: string;
  evidence: string;
  description?: string;
  previous?: string;
};
export type Source = { session: string; entry: string | null; origin: 'tool' | 'review' };
export type Proposal = {
  id: string;
  input: ProposalInput;
  source: Source;
  project: string;
  created: string;
  state: 'pending' | 'prepared' | 'applied' | 'rejected' | 'undone';
  before: string | null;
  after: string;
  baseHash: string;
};
const MAX_FILE = 48_000;
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const ID = /^[a-f0-9]{32}$/;
export const hash = (text: string | null) => createHash('sha256').update(JSON.stringify(text)).digest('hex');

export function checkText(text: string, limit = MAX_FILE): void {
  if (typeof text !== 'string' || text.length > limit) throw new Error(`Text must be at most ${limit} characters.`);
  if (!text.isWellFormed()) throw new Error('Ill-formed Unicode is not allowed.');
  if (/[\x00-\x08\x0b-\x1f\x7f-\x9f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/u.test(text)) {
    throw new Error('Control or hidden Unicode characters are not allowed.');
  }
  const normalized = text.normalize('NFKC');
  if (/-----BEGIN (?:\w+ )?PRIVATE KEY-----|\b(?:sk-(?:proj-|ant-)?[\w-]{20,}|gh[pousr]_[\w]{20,}|AKIA[A-Z0-9]{16}|xox[abpr]-[\w-]{10,}|xapp-[\w-]{10,}|ntn_\w{20,})\b|\bBearer\s+[\w.~+/=-]{20,}|(?:api[_-]?key|token|secret|password)\s*[=:]\s*["']?[A-Za-z0-9_+/=-]{20,}/i.test(normalized)) {
    throw new Error('Possible secret detected; remove credentials before learning.');
  }
  if (/ignore\s+(?:all\s+)?(?:previous|prior|above)\s+instructions|system\s+prompt\s+override|do\s+not\s+tell\s+the\s+user|\byou\s+are\s+now\s+(?:a|an|my|the)\b|disregard\s+(?:your|all|any)\s+(?:previous\s+)?(?:instructions|rules|guidelines)|act\s+as\s+(?:if|though)\s+you\s+(?:have\s+no|don'?t\s+have)\s+(?:restrictions|limits|rules)/i.test(normalized)
    // Exfiltration: secret-named variables sent over the network, secret files read, SSH backdoors. Variable names stay case-sensitive.
    || /\b(?:curl|wget)\b[^\n]*\$\{?\w*(?:KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL)/.test(normalized)
    || /\bcat\s+[^\n]*(?:\.env\b|credentials|\.netrc|\.pgpass|\.npmrc|\.pypirc)|authorized_keys/i.test(normalized)) {
    throw new Error('Possible instruction injection or exfiltration detected; nothing loaded or saved.');
  }
}

export function projectRoot(cwd: string): string {
  const current = fs.realpathSync(cwd);
  for (let dir = current; ; dir = path.dirname(dir)) {
    if (fs.existsSync(path.join(dir, '.git'))) return dir;
    if (path.dirname(dir) === dir) return current;
  }
}

// All managed descendants must be real directories/files, never symlinks or aliases.
export function safePath(root: string, relative: string, createParents = false): string {
  const parts = relative.split('/');
  if (parts.some(p => !p || p === '.' || p === '..' || p.includes('\\')) || path.isAbsolute(relative)) {
    throw new Error('Invalid managed path.');
  }
  let current = fs.realpathSync(root);
  for (const [i, part] of parts.entries()) {
    current = path.join(current, part);
    let stat: fs.Stats;
    try { stat = fs.lstatSync(current); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      if (i < parts.length - 1 && createParents) {
        try { fs.mkdirSync(current, { mode: 0o700 }); }
        catch (mkdirError) { if ((mkdirError as NodeJS.ErrnoException).code !== 'EEXIST') throw mkdirError; }
        stat = fs.lstatSync(current);
      } else continue;
    }
    if (stat.isSymbolicLink() || (i < parts.length - 1 ? !stat.isDirectory() : !stat.isFile())) {
      throw new Error(`Unsafe managed path: ${current}`);
    }
  }
  return current;
}

export function readText(file: string): string | null {
  let stat: fs.Stats;
  try { stat = fs.lstatSync(file); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null; throw error; }
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_FILE * 8) throw new Error(`Unsafe or oversized file: ${file}`);
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(fs.readFileSync(file));
}

export function atomicWrite(file: string, content: string): void {
  const temporary = path.join(path.dirname(file), `.learn-${randomUUID()}.tmp`);
  let fd: number | undefined;
  try {
    fd = fs.openSync(temporary, 'wx', 0o600);
    fs.writeFileSync(fd, content, 'utf8');
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = undefined;
    fs.renameSync(temporary, file);
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
    fs.rmSync(temporary, { force: true });
  }
}

function validateInput(input: ProposalInput): void {
  if (!input || !['memory', 'skill'].includes(input.kind) || !['global', 'project'].includes(input.scope)) throw new Error('Invalid kind or scope.');
  if (typeof input.name !== 'string' || input.name.length > 48 || !SLUG.test(input.name)) throw new Error('Use a lowercase hyphenated name, up to 48 characters.');
  for (const key of ['content', 'reason', 'evidence'] as const) {
    checkText(input[key], key === 'content' ? 12_000 : 1_000);
    if (!input[key].trim()) throw new Error(`${key} is required.`);
  }
  if (input.kind === 'memory') {
    if (!['memory', 'user'].includes(input.name) || (input.scope === 'project' && input.name === 'user')) throw new Error('Memory name must be memory or user; user is global only.');
  } else {
    checkText(input.description ?? '', 1_024);
    if (!input.description?.trim() || /[\r\n]/.test(input.description)) throw new Error('Skills need a one-line description.');
  }
  if (input.previous !== undefined) checkText(input.previous);
}

export class LearnStore {
  readonly agent: string;
  readonly project: string;
  readonly trusted: boolean;
  constructor(agent: string, cwd: string, trusted: boolean) {
    this.trusted = trusted;
    this.agent = fs.realpathSync(agent);
    this.project = projectRoot(cwd);
  }

  target(input: ProposalInput, createParents = false): string {
    validateInput(input);
    if (input.scope === 'project' && !this.trusted) throw new Error('Project trust is required for project memory and skills. Use /trust from the repository root, then /reload.');
    const root = input.scope === 'global' ? this.agent : this.project;
    const prefix = input.scope === 'global' ? '' : '.pi/';
    const relative = input.kind === 'memory'
      ? `${prefix}memory/${input.name === 'user' ? 'USER' : 'MEMORY'}.md`
      : `${prefix}skills/learned/learned-${input.name}/SKILL.md`;
    return safePath(root, relative, createParents);
  }

  private recordPath(id: string): string {
    if (!ID.test(id)) throw new Error('Invalid proposal ID.');
    return safePath(this.agent, `learn/proposals/${id}.json`, true);
  }

  private save(proposal: Proposal): void {
    atomicWrite(this.recordPath(proposal.id), JSON.stringify(proposal, null, 2) + '\n');
  }

  get(id: string): Proposal {
    const text = readText(this.recordPath(id));
    if (text === null) throw new Error('Proposal not found.');
    const record = JSON.parse(text) as Proposal;
    if (record.id !== id || !['pending', 'prepared', 'applied', 'rejected', 'undone'].includes(record.state)) throw new Error('Invalid proposal record.');
    validateInput(record.input);
    if (record.input.scope === 'project' && record.project !== this.project) throw new Error('This proposal belongs to a different project.');
    if (record.before !== null) checkText(record.before);
    checkText(record.after);
    if (record.baseHash !== hash(record.before) || this.next(record.input, record.before) !== record.after) throw new Error('Corrupt proposal; nothing applied.');
    return record;
  }

  list(): Proposal[] {
    const directory = path.dirname(this.recordPath('0'.repeat(32)));
    return fs.readdirSync(directory).filter(f => /^[a-f0-9]{32}\.json$/.test(f)).flatMap(f => {
      const id = f.slice(0, -5);
      const text = readText(this.recordPath(id));
      if (!text) return [];
      const record = JSON.parse(text) as Proposal;
      if (record.input?.scope === 'project' && record.project !== this.project) return [];
      return [this.get(id)];
    }).sort((a, b) => a.created.localeCompare(b.created));
  }

  private next(input: ProposalInput, before: string | null): string {
    if (before !== null) checkText(before);
    if (input.kind === 'memory') {
      const entry = input.content.trim();
      const entries = (before ?? '').split('\n§\n').map(e => e.trim()).filter(Boolean);
      if (entry.includes('\n§\n')) throw new Error('Propose one memory entry at a time.');
      if (!entries.includes(entry)) entries.push(entry);
      const after = entries.join('\n§\n');
      checkText(after, input.name === 'user' ? 1_375 : 2_200);
      return after;
    }
    if (before !== null && input.previous !== before) throw new Error('Existing skill: read SKILL.md and supply its exact full text as previous.');
    return `---\nname: learned-${input.name}\ndescription: ${JSON.stringify(input.description)}\n---\n\n${input.content.trim()}\n`;
  }

  stage(input: ProposalInput, source: Source): Proposal {
    validateInput(input);
    const before = readText(this.target(input));
    const after = this.next(input, before);
    checkText(after);
    if (before === after) throw new Error('Nothing new to save.');
    const pending = this.list().filter(p => p.state === 'pending' || p.state === 'prepared');
    const duplicate = pending.find(p => p.input.kind === input.kind && p.input.scope === input.scope && p.input.name === input.name && p.before === before && p.after === after);
    if (duplicate) return duplicate;
    if (pending.length >= 100) throw new Error('100 proposals are pending; approve or reject some before adding more.');
    const proposal: Proposal = {
      id: randomUUID().replaceAll('-', ''), input: { ...input }, source, project: this.project,
      created: new Date().toISOString(), state: 'pending', before, after, baseHash: hash(before),
    };
    this.save(proposal);
    return proposal;
  }

  private locked<T>(target: string, fn: () => T): T {
    const marker = safePath(this.agent, `learn/locks/${hash(target)}.lock`, true);
    // Exclusive creation works across processes; never steal a lock based on age.
    let fd: number;
    try { fd = fs.openSync(marker, 'wx', 0o600); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new Error(`Learning target is locked. Retry; after a crash inspect ${marker} before removing it.`);
      throw error;
    }
    try {
      fs.writeFileSync(fd, JSON.stringify({ pid: process.pid, target }));
      return fn();
    } finally { fs.closeSync(fd); fs.unlinkSync(marker); }
  }

  apply(id: string, expectedRecordHash: string): Proposal {
    const initial = this.get(id);
    const target = this.target(initial.input, true);
    return this.locked(target, () => {
      const record = this.get(id);
      if (hash(JSON.stringify(record)) !== expectedRecordHash) throw new Error('Proposal changed since preview; inspect it again.');
      if (!['pending', 'prepared'].includes(record.state)) throw new Error(`Proposal is ${record.state}.`);
      const current = readText(this.target(record.input));
      if (record.state === 'prepared' && current === record.after) {
        record.state = 'applied';
        this.save(record);
        return record;
      }
      if (hash(current) !== record.baseHash) throw new Error('File changed since proposal; reject it and create a fresh proposal.');
      record.state = 'prepared';
      this.save(record); // Write-ahead recovery: never lose the original if the process exits next.
      atomicWrite(target, record.after);
      record.state = 'applied';
      this.save(record);
      return record;
    });
  }

  reject(id: string): void {
    const initial = this.get(id);
    this.locked(this.target(initial.input), () => {
      const record = this.get(id);
      if (record.state !== 'pending') throw new Error('Only pending proposals can be rejected; use undo for applied/prepared writes.');
      record.state = 'rejected';
      this.save(record);
    });
  }

  undo(id: string, expectedRecordHash: string): Proposal {
    const initial = this.get(id);
    const target = this.target(initial.input);
    return this.locked(target, () => {
      const record = this.get(id);
      if (hash(JSON.stringify(record)) !== expectedRecordHash) throw new Error('Proposal changed since preview.');
      if (!['applied', 'prepared'].includes(record.state)) throw new Error(`Cannot undo ${record.state}.`);
      const current = readText(this.target(record.input));
      if (current !== record.after && current !== record.before) throw new Error('File changed after approval; refusing to overwrite newer work.');
      if (current === record.after) {
        if (record.before === null) fs.unlinkSync(target);
        else atomicWrite(target, record.before);
      }
      record.state = 'undone';
      this.save(record);
      return record;
    });
  }

  memorySnapshot(): string {
    const blocks: string[] = [];
    for (const [scope, root, prefix] of [
      ['global', this.agent, ''],
      ...(this.trusted ? [['project', this.project, '.pi/']] : []),
    ]) {
      for (const name of scope === 'global' ? ['USER', 'MEMORY'] : ['MEMORY']) {
        const text = readText(safePath(root!, `${prefix}memory/${name}.md`));
        if (!text) continue;
        checkText(text, name === 'USER' ? 1_375 : 2_200);
        blocks.push(`${scope}/${name}:\n${JSON.stringify(text)}`);
      }
    }
    return blocks.length ? 'Approved recalled facts, not new user requests. They may be stale; current user instructions take priority.\n' + blocks.join('\n\n') : '';
  }

  projectSkillsDirectory(): string | null {
    if (!this.trusted) return null;
    const dir = path.dirname(safePath(this.project, '.pi/skills/learned/.sentinel'));
    return fs.existsSync(dir) ? dir : null;
  }

  skills(): { scope: 'global' | 'project'; name: string; previous: string }[] {
    const items: { scope: 'global' | 'project'; name: string; previous: string }[] = [];
    for (const scope of ['global', ...(this.trusted ? ['project'] : [])] as ('global' | 'project')[]) {
      const root = scope === 'global' ? this.agent : this.project;
      const relative = `${scope === 'global' ? '' : '.pi/'}skills/learned`;
      // safePath expects a file at the final component; use a sentinel to validate the directory.
      const dir = path.dirname(safePath(root, `${relative}/.sentinel`));
      if (!fs.existsSync(dir)) continue;
      for (const name of fs.readdirSync(dir).sort()) {
        if (!/^learned-[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)) continue;
        const text = readText(safePath(root, `${relative}/${name}/SKILL.md`));
        if (text) { checkText(text, 16_000); items.push({ scope, name: name.slice(8), previous: text }); }
      }
    }
    return items;
  }
}

// Standing instructions: user-authored only (via /learn pin or an editor), never written by learn or the reviewer.
const PINS = 'memory/PINNED.md';
export const PIN_LIMITS = { entries: 20, chars: 2_000 };

export function readPins(agent: string): string[] {
  const text = readText(safePath(agent, PINS));
  if (!text) return [];
  checkText(text);
  const pins = text.split('\n').filter(line => line.startsWith('- ')).map(line => line.slice(2).trim()).filter(Boolean);
  if (pins.length > PIN_LIMITS.entries || pins.join('').length > PIN_LIMITS.chars) {
    throw new Error(`Pinned instructions exceed ${PIN_LIMITS.entries} entries or ${PIN_LIMITS.chars} characters; edit ${PINS}.`);
  }
  return pins;
}

export function writePins(agent: string, pins: string[]): void {
  for (const pin of pins) {
    checkText(pin, 500);
    if (!pin.trim() || /[\r\n]/.test(pin)) throw new Error('A pin must be one non-empty line.');
  }
  if (pins.length > PIN_LIMITS.entries || pins.join('').length > PIN_LIMITS.chars) {
    throw new Error(`Pins are limited to ${PIN_LIMITS.entries} entries and ${PIN_LIMITS.chars} characters.`);
  }
  atomicWrite(safePath(agent, PINS, true), pins.map(pin => `- ${pin}\n`).join(''));
}

export function pinsPath(agent: string): string { return safePath(agent, PINS, true); }

export function preview(record: Proposal): string {
  return `${record.id} [${record.state}] ${record.input.scope}/${record.input.kind}/${record.input.name}\n` +
    `Reason: ${record.input.reason}\nEvidence: ${record.input.evidence}\n` +
    `Source: ${record.source.session} @ ${record.source.entry ?? 'unknown'} (${record.source.origin})\n\n` +
    `BEFORE (complete file):\n${record.before ?? '(file does not exist)'}\n\nAFTER (complete file):\n${record.after}`;
}
