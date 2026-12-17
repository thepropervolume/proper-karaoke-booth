import { randomUUID } from 'node:crypto';
import { lstatSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { isCoHostAccountKey, isRoomEmailAction, parseCoHostCommand, type CoHostAccess, type CoHostCommand, type CoHostReply, type CoHostScope } from '../domain/cohost';

type Grant = CoHostAccess['permanent'][number];
const MAX_GRANTS = 200;

export class PermanentCoHosts {
  private grants = new Map<string, string>();
  constructor(private readonly file: string) {
    try {
      const stat = lstatSync(file);
      if (!stat.isFile() || stat.size > 64 * 1024 || (process.platform !== 'win32' && (stat.mode & 0o077) !== 0))
        throw new Error('The permanent co-host list must be private.');
      const data: unknown = JSON.parse(readFileSync(file, 'utf8'));
      if (!Array.isArray(data) || data.length > MAX_GRANTS) throw new Error('Invalid permanent co-host list.');
      for (const item of data) {
        if (!item || !isCoHostAccountKey(item.key) || !this.validName(item.name) || this.grants.has(item.key))
          throw new Error('Invalid permanent co-host entry.');
        this.grants.set(item.key, item.name);
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
  private validName(name: unknown): name is string {
    return typeof name === 'string' && !!name.trim() && name.length <= 100 && !/[\x00-\x1f\x7f]/u.test(name);
  }
  has(key: string): boolean { return this.grants.has(key); }
  list(): Grant[] { return [...this.grants].map(([key, name]) => ({ key, name })); }
  add(key: string, name: string): void {
    if (!isCoHostAccountKey(key) || !this.validName(name) || (!this.grants.has(key) && this.grants.size >= MAX_GRANTS))
      throw new Error('The permanent co-host list cannot accept this account.');
    this.save(new Map(this.grants).set(key, name));
  }
  remove(key: string): void {
    if (!this.grants.has(key)) return;
    const next = new Map(this.grants);
    next.delete(key);
    this.save(next);
  }
  private save(next: Map<string, string>): void {
    const temporary = this.file + '.' + randomUUID() + '.tmp';
    try {
      writeFileSync(temporary, JSON.stringify([...next].map(([key, name]) => ({ key, name }))), { mode: 0o600, flag: 'wx' });
      renameSync(temporary, this.file);
      this.grants = next;
    } finally { try { unlinkSync(temporary); } catch { /* Only this operation's temporary file. */ } }
  }
}

export type CoHostAuthority = (scope: CoHostScope, authorized: () => boolean,
  command?: CoHostCommand) => CoHostReply | Promise<CoHostReply>;

/** One instance per guest-room generation. Session grants and account links die with that generation. */
export class RoomCoHosts {
  private readonly sessions = new Set<string>();
  private readonly accounts = new Map<string, string>();
  private readonly sharedEmails = new Map<string, string>();
  private readonly receipts = new Map<string, { fingerprint: string; outcome: Promise<CoHostReply> }>();
  constructor(private readonly permanent: PermanentCoHosts, private readonly identity: (session: string) => string,
    private readonly guests: () => { singerId: string; name: string }[], private readonly changed: () => void) {}

  list(): CoHostAccess['singers'] {
    return this.guests().map(({ singerId }) => {
      const key = this.accounts.get(singerId);
      const scope = key && this.permanent.has(key) ? 'permanent' : this.sessions.has(singerId) ? 'session' : undefined;
      const email = key ? this.sharedEmails.get(singerId) : undefined;
      return { singerId, canMakePermanent: !!key, ...(email ? { email } : {}), ...(scope ? { scope } : {}) };
    });
  }
  forgetAccount(singerId: string): void {
    this.accounts.delete(singerId);
    this.sharedEmails.delete(singerId);
  }

  forgetSinger(singerId: string): void {
    this.sessions.delete(singerId);
    this.forgetAccount(singerId);
  }

  // The relay vouches for the account key and supplies the email only after an explicit share action.
  accountContact(token: string, { accountKey, action, email }: Record<string, unknown>): { shared: boolean } {
    const singer = this.identity(token);
    if (!isCoHostAccountKey(accountKey) || accountKey !== this.accounts.get(singer) || !isRoomEmailAction(action))
      throw new Error('Account contact is unavailable.');
    if (action === 'share' && typeof email === 'string') {
      this.sharedEmails.set(singer, email);
      this.changed();
    } else if (action === 'clear' && this.sharedEmails.delete(singer)) this.changed();
    return { shared: this.sharedEmails.has(singer) };
  }

  promote(singerId: string, scope: CoHostScope): void {
    const singer = this.guests().find(item => item.singerId === singerId);
    if (!singer) throw new Error('Choose a singer who has joined this room.');
    if (scope === 'session') this.sessions.add(singerId);
    else {
      const account = this.accounts.get(singerId);
      if (!account) throw new Error('Ask this singer to sign in to their account and open the room.');
      this.permanent.add(account, singer.name);
      this.sessions.delete(singerId);
    }
    this.changed();
  }
  revoke(singerId: string): void {
    const account = this.accounts.get(singerId);
    if (account) this.permanent.remove(account);
    this.sessions.delete(singerId);
    this.changed();
  }
  async invoke(token: string, input: Record<string, unknown>, operate: CoHostAuthority): Promise<CoHostReply> {
    const singer = this.identity(token);
    const key = isCoHostAccountKey(input.accountKey) ? input.accountKey : undefined;
    const hasCommand = Object.hasOwn(input, 'command');
    // A read refreshes login or logout. A delayed command cannot rebind an old account.
    if (!hasCommand && key !== this.accounts.get(singer)) {
      this.forgetAccount(singer);
      if (key) this.accounts.set(singer, key);
      this.changed();
    }
    const permission = (): CoHostScope | undefined => {
      try { if (this.identity(token) !== singer) return; } catch { return; }
      if (key && this.accounts.get(singer) === key && this.permanent.has(key)) return 'permanent';
      return this.sessions.has(singer) ? 'session' : undefined;
    };
    const scope = permission();
    if (!scope) return { role: 'guest' };
    const authorized = () => permission() === scope;
    if (!hasCommand) {
      const result = await operate(scope, authorized);
      return authorized() ? result : { role: 'guest' };
    }
    const command = parseCoHostCommand(input.command);
    if (!command) throw new Error('Invalid co-host command.');
    const receiptKey = singer + ':' + command.id;
    const fingerprint = JSON.stringify(command);
    const previous = this.receipts.get(receiptKey);
    if (previous && previous.fingerprint !== fingerprint) throw new Error('Co-host command ID already used.');
    const outcome = previous?.outcome ?? Promise.resolve().then(() => operate(scope, authorized, command));
    if (!previous) {
      this.receipts.set(receiptKey, { fingerprint, outcome });
      if (this.receipts.size > 128) this.receipts.delete(this.receipts.keys().next().value!);
    }
    const result = await outcome;
    if (!authorized()) return { role: 'guest' };
    if (!previous || result.role === 'guest') return result;
    const latest = await operate(scope, authorized);
    return !authorized() || latest.role === 'guest' ? { role: 'guest' }
      : { ...latest, outcome: result.outcome, ...(result.songs ? { songs: result.songs } : {}) };
  }
}
