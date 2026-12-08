import assert from 'node:assert/strict';
import { chmod, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { karaFunCredentialFill } from '../../src/main/karafun-account-auth';
import { parseProviderCredentials, ProviderCredentialVault, ProviderReauthenticationMarker, readProviderCredentials } from '../../src/main/provider-credentials';

const login = { username: 'singer@example.test', password: ' x:p@:y \" \\ ' };
const loginUrl = 'https://www.karafun.com/my/login.html?backurl=%2Fweb%2Fdiscover%2F';
const action = 'https://www.karafun.com/my/loginv.html';

test('credential file parser preserves a password containing colons and whitespace, and rejects extra records', () => {
  assert.deepEqual(parseProviderCredentials('\ufeff' + login.username + ':' + login.password + '\r\n'), login);
  assert.deepEqual(parseProviderCredentials(JSON.stringify({ email: login.username, password: login.password })), login);
  for (const value of ['not a credential file', 'username:', ':password', 'a:b\nc:d', 'user:nu\0l', '   :pass', 'user:' + 'a'.repeat(4097)]) {
    assert.throws(() => parseProviderCredentials(value), /username:password/);
  }
});

test('selected credential file rejects symlinks and malformed UTF-8 without exposing paths or contents', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'tpv-provider-credentials-test-'));
  t.after(async () => { await rm(folder, { recursive: true, force: true }); });
  const path = join(folder, 'private.txt'), link = join(folder, 'link.txt');
  await writeFile(path, login.username + ':' + login.password);
  await chmod(path, 0o600);
  assert.deepEqual(await readProviderCredentials(path), login);
  if (process.platform !== 'win32') {
    await symlink(path, link);
    await assert.rejects(readProviderCredentials(link), /username:password/);
  }
  await writeFile(path, Buffer.from([0x78, 0x3a, 0xff]));
  await assert.rejects(readProviderCredentials(path), error => error instanceof Error && !error.message.includes(folder));
});

test('credentials require an available OS-backed cipher and are retained only in the encrypted file', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'tpv-provider-vault-test-'));
  t.after(async () => { await rm(folder, { recursive: true, force: true }); });
  const path = join(folder, 'credentials.bin'), scope = 'a'.repeat(64);
  let available = false;
  const dependencies = { cipher: async () => ({
    available: async () => available,
    encrypt: async (source: string) => Buffer.from(Buffer.from(source, 'utf8').map(byte => byte ^ 0xFF)),
    decrypt: async (source: Buffer) => ({ result: Buffer.from(source.map(byte => byte ^ 0xFF)).toString('utf8') }),
  }) };
  const vault = new ProviderCredentialVault(path, dependencies);
  const record = { ...login, accountScope: scope };
  assert.equal(await vault.save(record), false);
  assert.equal(await vault.load(), null);
  available = true;
  assert.equal(await vault.save(record), true);
  assert.equal((await readFile(path)).includes(login.password), false);
  assert.deepEqual(await new ProviderCredentialVault(path, dependencies).load(), record);
  await vault.clear('b'.repeat(64));
  assert.deepEqual(await vault.load(), record);
  await vault.clear();
  assert.equal(await vault.load(), null);
});

test('KaraFun fills only the exact official form and leaves fields the user already entered alone', () => {
  class Input { value = ''; }
  class Form {
    method = 'post';
    constructor(public action: string, public username: Input, public password: Input) {}
    querySelector(selector: string) { return selector.includes('frm_login') ? this.username : this.password; }
  }
  const run = (href: string, formAction: string, typed = '') => {
    const username = new Input(), password = new Input();
    username.value = typed;
    const form = new Form(formAction, username, password);
    let queries = 0;
    runInNewContext(karaFunCredentialFill(login), {
      location: { href }, HTMLFormElement: Form, HTMLInputElement: Input,
      document: { querySelector: () => { queries++; return form; } },
    });
    return { username: username.value, password: password.value, queries };
  };
  assert.deepEqual(run(loginUrl, action), { ...login, queries: 1 });
  assert.deepEqual(run(loginUrl.replace('www.karafun.com', 'www.karafun.com.example.test'), action), { username: '', password: '', queries: 0 });
  assert.deepEqual(run(loginUrl, 'https://example.test/login'), { username: '', password: '', queries: 1 });
  assert.deepEqual(run(loginUrl, action, 'manual-name'), { username: 'manual-name', password: '', queries: 1 });
});

test('KaraFun requires an explicit submit request and uses only the known first-party submit control', () => {
  class Input {
    value = '';
    disabled = false;
    form?: Form;
    hasAttribute(name: string) { return name === this.override; }
    constructor(private override?: string) {}
  }
  class Form {
    method = 'post';
    target = '';
    action = action;
    username = new Input();
    password = new Input();
    submitted = 0;
    button: Input;
    constructor(override?: string) { this.button = new Input(override); this.button.form = this; }
    querySelector(selector: string) {
      if (selector.includes('frm_login')) return this.username;
      if (selector.includes('frm_password')) return this.password;
      return this.button;
    }
    requestSubmit(button: Input) {
      assert.equal(button, this.button);
      assert.equal(this.username.value, login.username); assert.equal(this.password.value, login.password);
      this.submitted++;
    }
  }
  const run = (form: Form, submit: boolean) => runInNewContext(karaFunCredentialFill(login, submit), {
    location: { href: loginUrl }, HTMLFormElement: Form, HTMLInputElement: Input, document: { querySelector: () => form }
  });
  const ordinary = new Form();
  run(ordinary, false); assert.equal(ordinary.submitted, 0);
  const saved = new Form();
  run(saved, true); run(saved, true); assert.equal(saved.submitted, 1);
  for (const override of ['formaction', 'formmethod', 'formtarget']) {
    const incompatible = new Form(override);
    run(incompatible, true); assert.equal(incompatible.submitted, 0);
  }
});

test('previous expiry survives a restart as an empty marker and explicit sign-out clears it', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'tpv-reauthentication-marker-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = join(directory, 'requires-sign-in');
  const writer = new ProviderReauthenticationMarker(file);
  assert.equal(await writer.required(), false);
  await Promise.all([writer.require(), writer.require()]);
  assert.equal((await readFile(file)).length, 0);
  const restarted = new ProviderReauthenticationMarker(file);
  assert.equal(await restarted.required(), true);
  await Promise.all([restarted.clear(), restarted.clear()]);
  assert.equal(await writer.required(), false);
});
