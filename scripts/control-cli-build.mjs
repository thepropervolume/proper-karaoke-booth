import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export const CLI_COMPLETION_FILES = {
  bash: 'karabooth-cli.bash',
  zsh: '_karabooth-cli',
  fish: 'karabooth-cli.fish',
  powershell: 'karabooth-cli.ps1',
};

export function controlCliBuildMetadata(repo, commit) {
  const git = args => execFileSync('git', args, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }).trim();
  if (!commit) {
    try { commit = git(['rev-parse', 'HEAD']); }
    catch { commit = process.env.GITHUB_SHA || 'unknown'; }
  }
  const epoch = process.env.SOURCE_DATE_EPOCH;
  let date;
  if (epoch !== undefined) {
    date = new Date(Number(epoch) * 1000);
    if (!/^\d+$/.test(epoch) || Number.isNaN(date.valueOf())) throw new Error('Invalid SOURCE_DATE_EPOCH.');
  } else {
    // Use the commit timestamp for reproducible packaging and source verification.
    try { date = new Date(git(['show', '-s', '--format=%cI', commit])); }
    catch { date = new Date(); }
  }
  return { commit, builtAt: date.toISOString() };
}

export function controlCliDefines({ commit, builtAt }) {
  return { __CONTROL_BUILD_COMMIT__: JSON.stringify(commit), __CONTROL_BUILD_DATE__: JSON.stringify(builtAt) };
}

export async function writeCliCompletions(directory, generate) {
  await mkdir(directory, { recursive: true });
  for (const [shell, file] of Object.entries(CLI_COMPLETION_FILES)) {
    const content = generate(shell).replaceAll('\r\n', '\n');
    assert.match(content, /karabooth-cli/, `The CLI did not generate its ${shell} completion.`);
    await writeFile(join(directory, file), content);
  }
}
