import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { CONTROL_DISCOVERY_NAME, ControlError } from './protocol';
import { formats, type CliFormat } from './cli-grammar';

const selectors = ['profileDir', 'discovery'] as const;
const keys = [...selectors, 'endpoint', 'format'] as const;
type Config = Partial<Record<typeof keys[number], string>>;
type Context = { env: NodeJS.ProcessEnv; platform: NodeJS.Platform; home: string; cwd: string };
const invalid = (message: string) => new ControlError('invalid-request', message);
const present = (value: unknown): value is string => typeof value === 'string' && value.length > 0;

function configBase(env: NodeJS.ProcessEnv, platform: NodeJS.Platform, home: string): string {
  if (platform === 'win32') return env.APPDATA || join(home, 'AppData', 'Roaming');
  if (platform === 'darwin') return join(home, 'Library', 'Application Support');
  return env.XDG_CONFIG_HOME && isAbsolute(env.XDG_CONFIG_HOME) ? env.XDG_CONFIG_HOME : join(home, '.config');
}

export function defaultControlProfile(env = process.env, platform = process.platform, home = homedir()): string {
  return join(configBase(env, platform, home), 'proper-karaoke-booth');
}

function validate(config: Config, where: string, cwd: string): Config {
  if (config.profileDir && config.discovery) throw invalid(`Set only one of profileDir or discovery in ${where}.`);
  for (const key of selectors) if (config[key]) config[key] = resolve(cwd, config[key]!);
  if (config.discovery && basename(config.discovery) !== CONTROL_DISCOVERY_NAME)
    throw invalid(`Use a control-api.json file for discovery in ${where}.`);
  if (config.format && !formats.some(value => value === config.format))
    throw invalid(`Choose ${formats.join(', ')} for format in ${where}.`);
  if (config.endpoint) {
    const port = /^http:\/\/127\.0\.0\.1:([1-9][0-9]{0,4})\/?$/.exec(config.endpoint);
    if (!port || Number(port[1]) > 65535) throw invalid(`Provide an http://127.0.0.1:PORT URL for endpoint in ${where}.`);
    config.endpoint = `http://127.0.0.1:${port[1]}`;
  }
  return config;
}

async function configFile(filename: string, name: string): Promise<Config> {
  const limit = 64 * 1024;
  let handle;
  try { handle = await open(filename, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0)); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {};
    throw invalid(`Could not read ${name}. Check its permissions and try again.`);
  }
  const buffer = Buffer.alloc(limit + 1);
  let bytesRead = 0;
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.size > limit) throw invalid(`Use a regular JSON file of at most 64 KiB for ${name}.`);
    while (bytesRead < buffer.length) {
      const chunk = await handle.read(buffer, bytesRead, buffer.length - bytesRead, bytesRead);
      if (chunk.bytesRead === 0) break;
      bytesRead += chunk.bytesRead;
    }
    if (bytesRead > limit) throw invalid(`Use a regular JSON file of at most 64 KiB for ${name}.`);
  } catch (error) {
    if (error instanceof ControlError) throw error;
    throw invalid(`Could not read ${name}. Check its permissions and try again.`);
  } finally { await handle.close(); }
  let parsed: unknown;
  try { parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, bytesRead)).replace(/^\uFEFF/, '')); }
  catch { throw invalid(`Use a JSON object in ${name}.`); }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw invalid(`Use a JSON object in ${name}.`);
  for (const [key, value] of Object.entries(parsed)) {
    if (!keys.some(candidate => candidate === key) || !present(value))
      throw invalid(`Use only non-empty string values for profileDir, discovery, endpoint and format in ${name}.`);
  }
  return validate(parsed as Config, name, dirname(filename));
}

export async function loadCliConfig(flags: Record<string, string>, context: Context) {
  const { env, platform, home, cwd } = context;
  const user = join(configBase(env, platform, home), 'karabooth', 'config.json');
  const layers = [
    await configFile(user, 'the user CLI config'),
    await configFile(join(cwd, '.karaboothrc'), '.karaboothrc'),
    validate({ profileDir: env.KARABOOTH_PROFILE_DIR, discovery: env.KARABOOTH_DISCOVERY,
      endpoint: env.KARABOOTH_ENDPOINT, format: env.KARABOOTH_FORMAT }, 'the environment', cwd),
    validate({ profileDir: flags['--profile-dir'], discovery: flags['--discovery'],
      endpoint: flags['--endpoint'], format: flags['-F'] }, 'CLI flags', cwd),
  ].reverse();
  const selected = layers.find(layer => layer.profileDir || layer.discovery);
  return {
    profile: selected?.profileDir ?? (selected?.discovery ? dirname(selected.discovery) : defaultControlProfile(env, platform, home)),
    endpoint: layers.find(layer => layer.endpoint)?.endpoint,
    format: (layers.find(layer => layer.format)?.format ?? 'table') as CliFormat,
  };
}

