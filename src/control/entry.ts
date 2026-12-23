import { runControlCli } from './cli';
import { isAbsolute, join } from 'node:path';
import { defaultControlProfile } from './cli-config';
import { LocalShowPresenceConsent } from '../main/local-show-presence-consent';

const args = process.argv.slice(2);

// Private Windows Setup entry point. It runs as the installing Windows user,
// uses only that account's default profile, and does not access show data.
async function main(): Promise<number> {
  if (args[0] === '--setup-local-show-activity') {
    const [, previous, enabled] = args;
    if (process.platform !== 'win32' || !process.env.APPDATA || !isAbsolute(process.env.APPDATA) ||
        args.length !== 3 || !['0', '1'].includes(previous) || !['0', '1'].includes(enabled)) return 2;
    const consent = new LocalShowPresenceConsent(join(defaultControlProfile(), 'local-show-presence.json'));
    consent.applySetupChoice(previous === '1', enabled === '1');
    return 0;
  }
  return runControlCli(args);
}

void main().then(code => { process.exitCode = code; }).catch(() => {
  process.stderr.write('Error: The KaraBooth CLI could not start.\n');
  process.exitCode = 1;
});
