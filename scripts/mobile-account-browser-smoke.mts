/** Exercise actual account UI over a same-origin fixture. No real account or message is created. */
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { chromium, devices, webkit } from 'playwright-core';

const origin = 'https://queue.thepropervolume.com';
const accountPath = '/v1/mobile/account/';
const root = resolve('dist/mobile');
const apacheMobileConfig = await readFile('deploy/queue-relay/mobile.conf', 'utf8');
const mobileCsp = apacheMobileConfig.match(/Header always set Content-Security-Policy "([^"]+)"/)?.[1];
assert([...apacheMobileConfig.matchAll(/<FilesMatch "([^"]+)">/g)]
  .some(([, pattern]) => new RegExp(pattern).test('account-deletion.html')));
assert(mobileCsp);
const mediaType: Record<string, string> = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png',
  '.webp': 'image/webp', '.svg': 'image/svg+xml', '.woff2': 'font/woff2',
};
const existing = { email: 'member@example.test', name: 'Test Member' };
const newEmail = 'new@example.test';
const password = 'A strong test password 23';
const incorrectPassword = 'An incorrect fixture password';
const sessionToken = 's'.repeat(43);
const resetToken = 'r'.repeat(43);
const useWebKit = process.env.TPV_MOBILE_SMOKE_BROWSER === 'webkit';
const browser = useWebKit ? await webkit.launch({ headless: true }) : await chromium.launch({
  executablePath: process.env.TPV_CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
});
try {
  const context = await browser.newContext({
    ...(useWebKit ? devices['iPhone 15'] : { viewport: { width: 390, height: 844 } }),
    serviceWorkers: 'block',
  });
  const errors: string[] = [];
  const calls: string[] = [];
  let active = existing;
  const usernames = new Map<string, string>();
  let deletionSupported = false;
  let deletionStatus = 503;
  let profileSaves = 0;
  let profileSaveStatus = 200;
  let sessionReadStatus = 200;
  const profiles = new Map<string, { pronouns: string; bio: string; avatar: string | null }>([
    [existing.email, { pronouns: 'legacy value', bio: '', avatar: null }],
  ]);
  await context.route(origin + '/**', async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname.startsWith(accountPath)) {
      assert.equal(url.search, '', 'An account operation must not put data in the URL.');
      const operation = url.pathname.slice(accountPath.length);
      calls.push(operation);
      const input = request.method() === 'POST' ? request.postDataJSON() : {};
      const respond = (status: number, json: object) => route.fulfill({ status, json });
      if (operation === 'status') return respond(200, deletionSupported
        ? { enabled: true, capabilities: { deleteAccount: true } } : { enabled: true });
      if (operation === 'password/lookup') return respond(200, { registered: input.email === existing.email });
      if (operation === 'password/login') {
        if (input.password === incorrectPassword) {
          assert.deepEqual(input, { email: existing.email, password: incorrectPassword });
          return respond(401, { error: 'INVALID_CREDENTIALS' });
        }
        assert.ok([existing.email, usernames.get(existing.email)].includes(input.email));
        assert.equal(input.password, password);
        active = existing;
        return respond(200, { account: active, token: sessionToken });
      }
      if (operation === 'password/register') {
        assert.deepEqual(input, { email: newEmail, name: 'New Singer', password });
        active = { email: newEmail, name: 'New Singer' };
        return respond(200, { account: active, token: sessionToken });
      }
      if (operation === 'link/redeem') {
        assert.equal(input.token, resetToken);
        if (input.token === resetToken && !input.password) return respond(400, { error: 'PASSWORD_REQUIRED' });
        assert.equal(input.password, password);
        active = existing;
        return respond(200, { account: active, token: sessionToken });
      }
      if (operation === 'username') {
        assert.equal(request.headers().authorization, 'Bearer ' + sessionToken);
        if (request.method() === 'POST') {
          if (input.username === 'taken') return respond(409, { error: 'USERNAME_TAKEN' });
          if (input.username === active.email) usernames.delete(active.email);
          else usernames.set(active.email, input.username);
        }
        return respond(200, { username: usernames.get(active.email) ?? active.email, custom: usernames.has(active.email) });
      }
      if (operation === 'profile') {
        assert.equal(request.headers().authorization, 'Bearer ' + sessionToken);
        if (request.method() === 'POST') {
          profileSaves++;
          assert.deepEqual(Object.keys(input), ['changes']);
          assert(!('pronouns' in input.changes));
          if (profileSaveStatus !== 200) return respond(profileSaveStatus, { error: 'ACCOUNT_UNAVAILABLE' });
          const previous = profiles.get(active.email) ?? { pronouns: '', bio: '', avatar: null };
          profiles.set(active.email, { ...previous, ...input.changes });
        }
        return respond(200, { profile: profiles.get(active.email) ?? { pronouns: '', bio: '', avatar: null } });
      }
      if (operation === 'name') {
        assert.equal(request.headers().authorization, 'Bearer ' + sessionToken);
        assert.deepEqual(input, { name: 'Updated Singer' });
        active.name = input.name;
        return respond(200, { account: active });
      }
      if (operation === 'delete') {
        assert.equal(request.headers().authorization, 'Bearer ' + sessionToken);
        assert.deepEqual(input, { confirmation: 'DELETE' });
        if (deletionStatus !== 200) return respond(deletionStatus, { error: deletionStatus === 401 ? 'UNAUTHORIZED' : 'ACCOUNT_UNAVAILABLE' });
        profiles.delete(active.email);
        return respond(200, { ok: true });
      }
      if (operation === 'session' || operation === 'logout') {
        assert.equal(request.headers().authorization, 'Bearer ' + sessionToken);
        if (operation === 'session' && sessionReadStatus !== 200) return respond(sessionReadStatus, { error: 'ACCOUNT_UNAVAILABLE' });
        return respond(200, operation === 'session' ? { account: active } : {});
      }
      return respond(404, { error: 'UNKNOWN_TEST_OPERATION' });
    }
    if (!url.pathname.startsWith('/app/')) return route.fulfill({ status: 200, json: { rooms: [], items: [] } });
    const asset = resolve(root, url.pathname === '/app/' ? 'index.html' : url.pathname.slice('/app/'.length));
    assert(asset.startsWith(root + sep));
    try {
      await route.fulfill({ body: await readFile(asset), contentType: mediaType[extname(asset)] ?? 'application/octet-stream',
        ...(url.pathname === '/app/account-deletion.html' ? { headers: { 'Content-Security-Policy': mobileCsp } } : {}) });
    } catch { await route.fulfill({ status: 404 }); }
  });

  const page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  // WebKit can cancel intercepted GETs when the next fixture transition replaces
  // the document or account. Wait for each sign-in's response bodies to finish.
  const finishAccountReads = async (transition: () => Promise<unknown>) => {
    const reads = ['profile', 'status', 'username'].map(operation => page.waitForEvent('requestfinished', request =>
      request.method() === 'GET' && request.url() === origin + accountPath + operation));
    await Promise.all([...reads, transition()]);
  };
  await page.goto(origin + '/app/');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const accountTab = () => page.getByRole('navigation', { name: 'Singer workspace' }).getByRole('tab', { name: 'Account', exact: true }).click();
  const nameRow = page.getByRole('button', { name: /^Singer Name\b/ });
  await button('Continue as Guest').click();
  await accountTab();
  await nameRow.click();
  const nameEditor = page.getByRole('dialog', { name: 'Singer Name', exact: true });
  const nameField = nameEditor.getByRole('textbox', { name: 'Singer name', exact: true });
  const expectSelectedName = async (name: string) => {
    await nameField.waitFor();
    assert.equal(await nameField.inputValue(), name);
    assert.deepEqual(await nameField.evaluate((field: HTMLInputElement) => [
      document.activeElement === field, field.selectionStart, field.selectionEnd,
    ]), [true, 0, name.length], 'Opening Singer Name focuses and selects the entire saved name.');
  };
  await nameField.fill('Guest Alias');
  await button('Save').click();
  await page.getByRole('heading', { name: 'Guest Alias', exact: true }).waitFor();
  await nameRow.click();
  await expectSelectedName('Guest Alias');
  const evidence = resolve('release/mobile-account-browser-' + (useWebKit ? 'webkit' : 'chromium'));
  await mkdir(evidence, { recursive: true });
  await page.screenshot({ path: resolve(evidence, 'singer-name-selected.png') });
  await page.keyboard.press('Escape');
  await nameEditor.waitFor({ state: 'hidden' });
  await nameRow.press('Enter');
  await expectSelectedName('Guest Alias');
  await page.goBack();
  await nameEditor.waitFor({ state: 'hidden' });
  await page.goForward();
  await expectSelectedName('Guest Alias');
  await button('Close').click();
  await nameEditor.waitFor({ state: 'hidden' });
  await button('Sign In / Create Account').click();
  await page.screenshot({ path: resolve(evidence, 'mobile-username-sign-in-390.png') });
  await page.getByLabel('Username or email address', { exact: true }).fill(existing.email);
  const passwordField = page.getByLabel('Password', { exact: true });
  await passwordField.waitFor();
  await passwordField.fill(incorrectPassword);
  await button('Show password').click();
  assert.equal(await passwordField.getAttribute('type'), 'text');
  await button('Sign In').click();
  const signInError = page.getByRole('alert').filter({ hasText: 'Those sign-in details didn’t match.' });
  await signInError.waitFor();
  assert.equal(await passwordField.inputValue(), '', 'A rejected sign-in clears the password.');
  assert.equal(await passwordField.getAttribute('type'), 'password', 'A rejected sign-in restores password masking.');
  assert.equal(await page.getByLabel('Username or email address', { exact: true }).inputValue(), existing.email);
  await passwordField.and(page.locator(':focus')).waitFor();
  const errorId = await signInError.getAttribute('id');
  assert.ok(errorId);
  assert.equal(await passwordField.getAttribute('aria-describedby'), errorId);
  const errorColor = await signInError.evaluate(message => {
    const swatch = document.createElement('span');
    swatch.style.color = 'var(--danger)';
    message.append(swatch);
    const colors = { actual: getComputedStyle(message).color, danger: getComputedStyle(swatch).color };
    swatch.remove();
    return colors;
  });
  assert.equal(errorColor.actual, errorColor.danger, 'The sign-in error uses the red danger color.');
  await passwordField.fill(password);
  assert.equal(await passwordField.getAttribute('type'), 'password');
  await button('Show password').click();
  assert.equal(await passwordField.getAttribute('type'), 'text');
  await button('Hide password').press('Space');
  assert.equal(await passwordField.getAttribute('type'), 'password');
  assert.equal(await passwordField.inputValue(), password, 'The reveal control keeps the entered password.');
  await finishAccountReads(() => button('Sign In').click());
  await accountTab();
  await page.getByText(existing.email, { exact: true }).waitFor();
  await page.getByRole('heading', { name: 'Test Member', exact: true }).waitFor();
  await nameRow.click();
  await expectSelectedName('Test Member');
  await page.keyboard.type('Updated Singer');
  assert.equal(await nameField.inputValue(), 'Updated Singer', 'Typing immediately replaces the selected name.');
  await button('Save').click();
  await page.getByRole('heading', { name: 'Updated Singer', exact: true }).waitFor();

  // Simulate another browser tab replacing the persistent token before this editor opens.
  await page.evaluate(() => localStorage.setItem('tpv-mobile-account-session', 'b'.repeat(43)));
  const profileToggle = button('Edit Profile');
  const editor = page.getByRole('dialog', { name: 'Edit Singing Profile' });
  const profileForm = page.locator('.singer-profile-editor');
  const bio = profileForm.getByLabel('Biography', { exact: true });
  const profileCard = page.locator('.singer-profile-card');
  await profileToggle.click();
  await editor.waitFor();
  assert.equal(await editor.count(), 1);
  assert.equal(await page.getByLabel('Pronouns').count(), 0);
  const usernameField = profileForm.getByLabel('Username', { exact: true });
  assert.equal(await usernameField.inputValue(), existing.email);
  await usernameField.fill('taken');
  await button('Save Changes').click();
  await page.getByText('That username is already taken. Choose another.', { exact: true }).waitFor();
  await usernameField.fill('quiet-singer');
  await button('Save Changes').click();
  await page.getByText('Profile saved.', { exact: true }).waitFor();
  assert.equal(usernames.get(existing.email), 'quiet-singer');
  await bio.fill('I like a duet.');
  await usernameField.scrollIntoViewIfNeeded();
  await page.waitForTimeout(400);
  await page.screenshot({ path: resolve(evidence, 'mobile-username-editor-390.png') });
  if (!useWebKit) {
    await page.setViewportSize({ width: 320, height: 700 });
    await bio.scrollIntoViewIfNeeded();
    assert.ok(await profileForm.evaluate(element => element.scrollWidth <= element.clientWidth));
    await button('Discard Changes').scrollIntoViewIfNeeded();
    await page.screenshot({ path: resolve(evidence, 'mobile-username-editor-320.png') });
    await page.setViewportSize({ width: 390, height: 844 });
  }
  const fileChooser = page.waitForEvent('filechooser');
  await button('Choose Photo').click();
  await (await fileChooser).setFiles({
    name: 'profile.png',
    mimeType: 'image/png',
    buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRuoAAAAASUVORK5CYII=', 'base64'),
  });
  await page.getByRole('img', { name: 'Your profile photo' }).waitFor();
  profileSaveStatus = 503;
  await button('Save Changes').click();
  await page.getByText('Couldn’t save your profile. Try again.', { exact: true }).waitFor();
  assert.equal(await bio.inputValue(), 'I like a duet.');
  assert.equal(await editor.count(), 1);
  assert.equal(profileSaves, 1);

  profileSaveStatus = 200;
  await profileForm.evaluate(form => {
    const profileForm = form as HTMLFormElement;
    profileForm.requestSubmit();
    profileForm.requestSubmit();
  });
  await page.getByText('Profile saved.', { exact: true }).waitFor();
  assert.equal(profileSaves, 2, 'Submitting twice while saving sends one update.');
  assert.equal(await editor.count(), 1, 'Saving leaves a single open editor.');
  assert.equal(profiles.get(existing.email)?.pronouns, 'legacy value');
  await button('Close').click();
  await editor.waitFor({ state: 'hidden' });
  await profileCard.getByText('I like a duet.', { exact: true }).waitFor();
  await profileCard.getByText('@quiet-singer', { exact: true }).waitFor();
  assert.equal(await profileCard.locator('img').count(), 1, 'The saved photo replaces the account initials.');
  await profileToggle.click();
  assert.equal(await bio.inputValue(), 'I like a duet.');
  assert.equal(await page.evaluate(() => Object.values(localStorage).some(value => value.includes('I like a duet.'))), false);
  await bio.fill('Retained across tabs');
  await page.goBack();
  await editor.waitFor({ state: 'hidden' });
  await page.getByRole('heading', { name: 'Account', exact: true }).waitFor();
  await page.getByRole('tab', { name: 'Catalog', exact: true }).click();
  await page.getByRole('heading', { name: 'Catalog', exact: true }).waitFor();
  await accountTab();
  await profileToggle.click();
  assert.equal(await bio.inputValue(), 'Retained across tabs', 'The unsaved editor survives a tab switch.');
  await button('Discard Changes').click();
  assert.equal(await bio.inputValue(), 'I like a duet.');
  await page.evaluate(token => localStorage.setItem('tpv-mobile-account-session', token), sessionToken);

  sessionReadStatus = 503;
  await page.reload();
  await accountTab();
  await page.getByText('Account service unavailable.', { exact: false }).waitFor();
  assert.equal(await page.evaluate(() => localStorage.getItem('tpv-mobile-account-session')), sessionToken,
    'A temporary account-service failure keeps the stored session.');
  sessionReadStatus = 200;
  await finishAccountReads(() => button('Try Again').click());
  await page.getByText(existing.email, { exact: true }).waitFor();
  await profileToggle.click();
  await page.getByRole('img', { name: 'Your profile photo' }).waitFor();
  assert.equal(await bio.inputValue(), 'I like a duet.');
  await button('Close').click();
  await editor.waitFor({ state: 'hidden' });
  await button('Sign Out').click();
  await button('Sign In / Create Account').click();
  await page.getByLabel('Username or email address', { exact: true }).fill(newEmail);
  await button('Create an Account').click();
  await page.getByLabel('Singer name', { exact: true }).fill('New Singer');
  await page.getByLabel('Create a password').fill(password);
  await finishAccountReads(() => button('Create Account').click());
  await page.getByText(newEmail, { exact: true }).waitFor();
  assert.equal(await profileCard.count(), 1, 'Immediate signup shows a single profile.');

  // An already-issued password reset can still finish without leaving its token in the address.
  await finishAccountReads(() => page.goto(origin + '/app/?account=1#accountLink=' + resetToken));
  await page.getByRole('heading', { name: 'Set Your Password' }).waitFor();
  assert.equal(new URL(page.url()).hash, '');
  await page.getByLabel('New password').fill(password);
  await button('Continue').click();
  await accountTab();
  await page.getByText(existing.email, { exact: true }).waitFor();
  await button('Sign Out').click();

  await button('Sign In / Create Account').click();
  await page.getByLabel('Username or email address', { exact: true }).fill('quiet-singer');
  await page.getByLabel('Password', { exact: true }).fill(password);
  await finishAccountReads(() => button('Sign In').click());
  await page.getByText(existing.email, { exact: true }).waitFor();
  assert(calls.includes('session') && calls.includes('logout') && calls.includes('password/register') && calls.includes('link/redeem'));
  await finishAccountReads(() => page.reload());
  await accountTab();
  assert.equal(await button('Delete Booth Account').count(), 0, 'A legacy relay must not expose the Delete action.');
  deletionSupported = true;
  await finishAccountReads(() => page.reload());
  await accountTab();
  await page.getByText('Manage Account', { exact: true }).click();
  await button('Delete Booth Account').click();
  const confirmation = page.getByLabel('Type DELETE to confirm', { exact: true });
  await confirmation.fill('delete');
  assert(await button('Permanently Delete').isDisabled());
  assert(!calls.includes('delete'), 'Incorrect confirmation must not send a request.');
  await confirmation.fill('DELETE');
  await button('Permanently Delete').click();
  await page.getByText('Booth could not confirm deletion.', { exact: false }).waitFor();
  assert.equal(await page.evaluate(() => localStorage.getItem('tpv-mobile-account-session')), sessionToken);
  deletionStatus = 401;
  await button('Permanently Delete').click();
  await page.getByRole('main').getByText('This Booth session is no longer valid. Contact Booth Support to confirm whether your account was deleted.', { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => localStorage.getItem('tpv-mobile-account-session')), null);
  assert.equal(await button('Permanently Delete').count(), 0);

  await button('Sign In / Create Account').click();
  await page.getByLabel('Username or email address', { exact: true }).fill(existing.email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await finishAccountReads(() => button('Sign In').click());
  await accountTab();
  await page.getByText('Manage Account', { exact: true }).click();
  await button('Delete Booth Account').click();
  await confirmation.fill('DELETE');
  deletionStatus = 200;
  await button('Permanently Delete').click();
  await page.getByRole('main').getByText('Booth account deleted.', { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => localStorage.getItem('tpv-mobile-account-session')), null);
  assert(!profiles.has(existing.email));
  assert.equal(calls.filter(operation => operation === 'delete').length, 3);
  await page.goto(origin + '/app/account-deletion.html');
  await page.getByRole('heading', { name: 'Delete your Karaoke Booth account' }).waitFor();
  assert.equal(await page.locator('main').evaluate(main => getComputedStyle(main).maxWidth), '576px',
    'The deletion page stylesheet must load under the production Content Security Policy.');
  await page.getByRole('link', { name: 'Sign in to Karaoke Booth' }).click();
  await page.getByLabel('Username or email address', { exact: true }).waitFor();
  assert.deepEqual(errors, []);
  console.log('Mobile account smoke passed sign-in and password retry, sign-up, recovery, profiles, and app and web account deletion.');
} finally { await browser.close(); }
