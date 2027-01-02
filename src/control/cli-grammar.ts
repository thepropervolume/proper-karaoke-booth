import { ControlError } from './protocol';
import { SHORTCUT_ACTIONS } from '../domain/shortcuts';
import { controlSettingsDefinitions } from './settings';
import { CONTROL_COMPLETION_SHELLS, type ControlCompletionNode, type ControlCompletionOption } from './cli-completion';

export const formats = ['table', 'text', 'json', 'tsv'] as const;
export type CliFormat = typeof formats[number];
type Command = Omit<ControlCompletionNode, 'commands'> & {
  summary: string;
  usage?: string;
  example?: string;
  arity?: readonly [number, number];
  defaultAction?: string;
  implicitOperands?: boolean;
  commands?: Record<string, Command>;
};
const flag = (names: string[], value?: ControlCompletionOption['value']): ControlCompletionOption => ({ names, value });
const leaf = (summary: string, usage = '', arity: readonly [number, number] = [0, 0], options?: readonly ControlCompletionOption[], example?: string): Command =>
  ({ summary, usage, arity, options, example });
const completionUsage = '[bash | zsh | fish | powershell]';
const completionAction = (summary: string, example: string): Command =>
  ({ ...leaf(summary, completionUsage, [0, 1], undefined, example), arguments: [CONTROL_COMPLETION_SHELLS] });
const choice = (name: string, values: readonly string[]) => flag([name], values);
const readPage = flag(['--page'], []);
const singerFlags = [flag(['--singer'], []), flag(['--co-singer'], []), flag(['--with'], [])];
const generation = flag(['--generation'], []);
const scope = choice('--scope', ['track', 'singer']);
const settingKeys = controlSettingsDefinitions(new URLSearchParams(), true).definitions.map(item => item.key);
const shortcutKeys = SHORTCUT_ACTIONS.map(item => item.id);
const refreshDiscover = leaf('Check Discover metadata and rematch saved songs. To rescan local files, use Refresh local library in Song Library.');
export const setupKeys = ['path', 'api', 'live-photos', 'share-activity', 'launch'];
export const setupFlags = ['no-changes', 'use-defaults', 'yes-to-all', 'no-to-all', 'global', 'local',
  ...setupKeys.flatMap(key => [key, 'no-' + key])];
const upgrade = leaf('Upgrade the desktop and bundled CLI from a signed release. On Windows, Enter keeps each choice. --yes-to-all also enables sharing and unreviewed photos.', '', [0, 0],
  [...setupFlags.map(name => flag(['--' + name])), flag(['--location'], []), flag(['--destination'], [])], 'upgrade --no-changes');

export const grammar: Command = {
  summary: 'Control KaraBooth and upgrade an installed desktop from the command line.',
  options: [
    flag(['-h', '--help']), flag(['-v', '--version']), flag(['-q', '--quiet']), flag(['--verbose', '--debug']),
    flag(['-F', '--format', '--output'], formats), flag(['--json']), flag(['--no-color']),
    flag(['--profile-dir'], 'directory'), flag(['--discovery'], 'file'), flag(['--endpoint'], []),
  ],
  commands: {
    status: leaf('Check the connection and show supported API capabilities.'),
    capabilities: leaf('Read the available operations on this desktop.'),
    state: leaf('Read the current show snapshot.'),
    library: { summary: 'Find saved track versions.', defaultAction: 'search', implicitOperands: true, commands: {
      sources: leaf('Open My Sources on the host.'),
      files: leaf('Manage local files and folders on the host.'),
      'add-files': leaf('Choose karaoke files in the desktop picker.'),
      'add-folder': leaf('Choose a folder to scan recursively on the desktop.'),
      'remove-file': leaf('Choose a file in the desktop manager and confirm removal from the library.'),
      'remove-folder': leaf('Choose a folder on the host and confirm recursive removal from the library.'),
      discover: leaf('Browse genres, styles and moods on the host.'),
      refresh: refreshDiscover,
      'refresh-local': leaf('Rescan added folders and reapply saved filename templates to local recordings.'),
      search: { ...leaf('Search saved tracks and their recording formats, or continue with a cursor.', '[QUERY] [--cursor CURSOR] [--limit N]', [0, 2], [flag(['--cursor'], []), flag(['--limit'], [])], 'library search "Oasis Wonderwall"'), arguments: [null, null] },
    } },
    collections: { summary: 'Update metadata used by Collections.', commands: {
      refresh: refreshDiscover,
    } },
    songbook: { summary: 'Open the private Account Songbook on the desktop or check its sync status.', defaultAction: 'status', commands: {
      status: leaf('Refresh the connected account and report whether the Songbook is synced.'),
      open: leaf('Open Collections → Account Songbook. Sign in on the desktop.'),
    } },
    queue: { summary: 'Read or manage requests. Queue writes require the desktop queue-control opt-in.', defaultAction: 'list', commands: {
      list: leaf('List pending and upcoming requests with IDs.'),
      add: leaf('Request a saved track. Leave out the singer to stage an unassigned request.', 'VERSION_ID [--singer ID] [--with ID,ID] [--co-singer ID] [--key SEMITONES] [--tempo PERCENT]', [1, 1], [...singerFlags, flag(['--key'], []), flag(['--tempo'], [])], 'queue add version-123'),
      edit: leaf('Replace a request’s recording and performers. Omit singer flags to clear the assignment.',
        'REQUEST_ID VERSION_ID [--singer ID] [--with ID,ID] [--co-singer ID]', [2, 2], singerFlags, 'queue edit request-123 version-123'),
      'reset-order': leaf('Return the waiting queue to automatic ordering.'),
      accept: leaf('Accept a pending request.', 'REQUEST_ID', [1, 1], undefined, 'queue accept request-123'),
      reject: leaf('Reject a pending request.', 'REQUEST_ID', [1, 1], undefined, 'queue reject request-123'),
      remove: leaf('Remove a request from the queue.', 'REQUEST_ID', [1, 1], undefined, 'queue remove request-123'),
      promote: leaf('Move a request to the front of the queue.', 'REQUEST_ID', [1, 1], undefined, 'queue promote request-123'),
      move: leaf('Move a request before another. Omit --before to move it to the end.', 'REQUEST_ID [--before REQUEST_ID]', [1, 1], [flag(['--before'], [])], 'queue move request-123 --before request-234'),
      command: { ...leaf('Submit a revisioned JSON envelope. Use - to read it from stdin.', 'JSON | -', [1, 1], undefined, 'queue command - < request.json'), arguments: [['-']] },
    } },
    room: { summary: 'Read or control Live Queue.', defaultAction: 'status', commands: {
      status: leaf('Show the current Live Queue state and singer URL.'),
      start: leaf('Start Live Queue with the saved or supplied room code.', '[CODE]', [0, 1], undefined, 'room start my-room'),
      stop: leaf('Stop Live Queue.'),
      toggle: leaf('Toggle Live Queue. Run room status to confirm the transition.'),
      resume: leaf('Resume the same recoverable Live Queue and admitted singers. Run room status to check availability.'),
    } },
    resources: { summary: 'Open download pages in the host browser.', commands: {
      mobile: leaf('Download KaraBooth Mobile.'),
      studio: leaf('Download KaraStudio Desktop.'),
    } },
    controller: { summary: 'Use the private-network controller on the desktop.', defaultAction: 'status', commands: {
      status: leaf('Check whether the private controller URL is available.'),
      settings: leaf('Open Remote Host Controller in desktop Preferences.'),
      open: leaf('View the live controller in the desktop browser.'),
      'copy-url': leaf('Copy the running controller URL to the desktop clipboard.'),
    } },
    'home-assistant': { summary: 'Inspect the registered Home Assistant bridge.', defaultAction: 'status', commands: {
      status: leaf('Show the bridge URL and device ID. Request the token only for trusted local pairing.',
        '[--include-token]', [0, 0], [flag(['--include-token'])], 'home-assistant status --json'),
      entities: leaf('List control and sensor names and visibility.'),
      edit: leaf('Open home-assistant.yaml in the desktop editor.'),
      reload: leaf('Validate saved Home Assistant options and refresh entities.'),
    } },
    settings: { summary: 'Read and configure desktop preferences.', defaultAction: 'list', commands: {
      list: leaf('List the saved preferences.', '[--include-private-paths]', [0, 0], [flag(['--include-private-paths'])]),
      get: leaf('Read one setting by name.', 'KEY [--include-private-paths]', [1, 1], [flag(['--include-private-paths'])], 'settings get hostZoom'),
      set: leaf('Save a setting. Use JSON for arrays, objects, numbers and booleans. Use plain text for other values.', 'KEY VALUE', [2, 2], undefined, 'settings set hostZoom 110'),
      toggle: leaf('Invert a boolean preference and save it.', 'KEY', [1, 1], undefined, 'settings toggle showRoomQr'),
      explain: leaf('Show defaults, types, choices and write restrictions. Omit KEY to list all definitions.', '[KEY]', [0, 1], undefined, 'settings explain hostZoom'),
    } },
    shortcuts: { summary: 'Read the desktop’s effective keyboard shortcuts.', defaultAction: 'list', commands: {
      list: leaf('List the assigned keyboard shortcuts.'),
      get: leaf('Read the binding for one shortcut.', 'ACTION', [1, 1], undefined, 'shortcuts get playPause'),
      set: leaf('Replace a shortcut with comma-separated bindings, or use none to disable it.', 'ACTION BINDINGS|none', [2, 2], undefined, 'shortcuts set playPause Space'),
      reset: leaf('Reset one shortcut to its default.', 'ACTION', [1, 1], undefined, 'shortcuts reset playPause'),
      explain: leaf('List default accelerators or explain one shortcut.', '[ACTION]', [0, 1]),
    } },
    show: { summary: 'End a show and check its shutdown progress.', defaultAction: 'status', commands: {
      status: leaf('Read the last End Show status, including any remaining cleanup.'),
      end: leaf('Stop playback and bumper music, clear unfinished requests, and close Live Queue and network screens.',
        '--confirm', [0, 0], [flag(['--confirm'])], 'show end --confirm'),
    } },
    playback: { summary: 'Control host playback.', defaultAction: 'status', commands: {
      status: leaf('Read the current player state.'),
      play: leaf('Start the next staged song, resume the active song, or play a saved version.', '[VERSION_ID]', [0, 1]),
      pause: leaf('Pause the active song.'),
      stop: leaf('Stop the active song or bumper.'),
      skip: leaf('Skip the active song using the host queue rules.'),
      restart: leaf('Restart the active song.'),
      seek: leaf('Seek to a time in seconds in the active song.', 'SECONDS', [1, 1], undefined, 'playback seek 30'),
      rewind: leaf('Seek backward by 10 seconds, or choose 60.', '[10|60]', [0, 1], undefined, 'playback rewind 60'),
      forward: leaf('Seek forward by 10 seconds, or choose 60.', '[10|60]', [0, 1]),
      mute: leaf('Toggle the KaraBooth playback mute.'),
      'volume-up': leaf('Raise KaraBooth playback volume by five percentage points.'),
      'volume-down': leaf('Lower KaraBooth playback volume by five percentage points.'),
    } },
    bumper: { summary: 'Control bumper music between songs.', defaultAction: 'status', commands: {
      status: leaf('Show whether bumper music is playing and which track is selected.'),
      on: leaf('Play the configured bumper track.'),
      off: leaf('Stop bumper music.'),
      toggle: leaf('Start or stop bumper music.'),
    } },
    quit: leaf('Close the running desktop cleanly after active playback, rooms and imports end.'),
    incidents: { summary: 'View local incidents, report a problem or update feedback.', defaultAction: 'list', commands: {
      list: leaf('List ten recent incidents from a zero-based page.', '[--page N]', [0, 0], [readPage]),
      add: leaf('Record an incident locally.', 'NAME DETAILS', [2, 2]),
      feedback: leaf('Add or replace private feedback.', 'ID TEXT', [2, 2]),
      issue: leaf('Link an existing GitHub issue number.', 'ID ISSUE_NUMBER', [2, 2]),
    } },
    invalid: { summary: 'Manage invalid recordings by exact version.', defaultAction: 'list', commands: {
      list: leaf('List blocked recordings.', '[--page N]', [0, 0], [readPage]),
      add: leaf('Exclude the recording and remove its queued turns.', 'VERSION_ID', [1, 1]),
      restore: leaf('Return an exact recording to search.', 'VERSION_ID', [1, 1]),
    } },
    key: { summary: 'Transpose the current performance.', defaultAction: 'status', commands: {
      status: leaf('Read key, tempo and the active generation.'),
      set: leaf('Choose a whole number from -6 to +6 semitones.', 'SEMITONES [--generation ID]', [1, 1], [generation], 'key set -2'),
      reset: leaf('Return to the original key.', '[--generation ID]', [0, 0], [generation]),
      save: leaf('Save confirmed key for this recording or singer.', '[--scope track|singer] [--generation ID]', [0, 0], [scope, generation]),
      check: leaf('Recheck unconfirmed key.', '[--generation ID]', [0, 0], [generation]),
    } },
    tempo: { summary: 'Read and change tempo for the current performance.', defaultAction: 'status', commands: {
      status: leaf('Read tempo and key capability, confirmed values, and the generation ID.'),
      set: leaf('Apply a supported tempo. The original is 100 percent.', 'PERCENT [--generation ID]', [1, 1], [generation], 'tempo set 95'),
      reset: leaf('Return the active performance to its original tempo.', '[--generation ID]', [0, 0], [generation]),
      save: leaf('Save confirmed tempo for this track, or for this track and singer.', '[--scope track|singer] [--generation ID]', [0, 0], [scope, generation], 'tempo save --scope singer'),
      check: leaf('Ask the singer player to confirm an unconfirmed tempo.', '[--generation ID]', [0, 0], [generation]),
    } },
    singers: { summary: 'Look up singer IDs for queue requests.', defaultAction: 'list', commands: {
      list: leaf('List active singers in the current show, 100 per page.', '[--page N]', [0, 0], [readPage]),
    } },
    cache: { summary: 'Inspect cached media.', defaultAction: 'status', commands: { status: leaf('Show cached video and lyric kit counts and total bytes.') } },
    providers: { summary: 'Inspect connected services.', defaultAction: 'status', commands: { status: leaf('Read karaoke sign-in and subscription status, and check Dropbox, Google Drive and FTP/SFTP source status.') } },
    reports: { summary: 'Read local show reports.', defaultAction: 'list', commands: {
      list: leaf('List local show metrics for a period.', '[--period all|30|90] [--page N]', [0, 0], [choice('--period', ['all', '30', '90']), readPage]),
      tracks: leaf('List played tracks in a show report.', 'SHOW_ID [--page N]', [1, 1], [readPage], 'reports tracks 96efad3d-b5e8-4d2e-9e71-a34abf89cb00'),
    } },
    update: { summary: 'Check, download or install desktop updates.', defaultAction: 'status', commands: {
      status: leaf('Show the desktop update status.'),
      check: leaf('Check for a newer version.'),
      download: leaf('Download the verified update, if offered.'),
      install: upgrade,
    } },
    upgrade,
    open: { summary: 'Open an authorized desktop view.', commands: {
      settings: leaf('Open Preferences.'),
      keybindings: leaf('Open Keyboard Shortcuts.'),
    } },
    completion: {
      summary: 'Print a shell completion script or install it for the current user. Omit the shell to detect it.',
      usage: '[generate | install] ' + completionUsage, example: 'completion bash',
      defaultAction: 'generate', implicitOperands: true, commands: {
        generate: completionAction('Print a shell completion script.', 'completion generate bash'),
        install: completionAction('Install a shell completion script for the current user.', 'completion install powershell'),
      },
    },
  },
};
if (grammar.commands) {
  grammar.commands['live-queue'] = grammar.commands.room;
  for (const [group, keys] of [['settings', settingKeys], ['shortcuts', shortcutKeys]] as const) {
    for (const [name, command] of Object.entries(grammar.commands[group].commands ?? {})) {
      if (name !== 'list') command.arguments = name === 'set' ? [keys, null] : [keys];
    }
  }
}

const invalid = (message: string) => new ControlError('invalid-request', message);
const argRequired = (option: string) => invalid(`Provide a value for ${option}.`);
export function helpFor(path: string[], node: Command): string {
  const name = ['karabooth-cli', ...path].join(' ');
  const suffix = node.commands && !node.usage ? ' COMMAND [OPTIONS]' : node.usage ? ` ${node.usage} [OPTIONS]` : ' [OPTIONS]';
  const lines = [node.summary, '', `Usage: ${name}${suffix}`];
  if (node.commands) {
    lines.push('', 'Commands:');
    for (const [key, child] of Object.entries(node.commands)) lines.push(`  ${key.padEnd(14)} ${child.summary}`);
    if (node.defaultAction) lines.push('', `Default action: ${node.defaultAction}`);
  }
  if (path.length) lines.push('', `Example: karabooth-cli ${node.example ?? [...path, ...(node.commands ? [node.defaultAction ?? Object.keys(node.commands)[0]] : [])].join(' ')}`);
  if (node.options && path.length) lines.push('', 'Command options:', ...node.options.map(option => `  ${option.names.join(', ')}${option.value ? ' VALUE' : ''}`));
  lines.push('', 'Global options:', '  -h, --help                  Show help for this command',
    '  -v, --version               Show CLI version, commit and build date',
    '  -F, --format, --output FMT  table (default), text, json, tsv',
    '      --json                  Shortcut for --format=json',
    '  -q, --quiet                 Suppress optional diagnostics',
    '      --verbose, --debug      Trace local requests to stderr',
    '      --no-color              Disable colors (also respects NO_COLOR)',
    '      --profile-dir DIR       Select a desktop profile',
    '      --discovery FILE        Select a protected control-api.json',
    '      --endpoint URL          Require the discovered loopback URL to match',
    '', 'Use -- to end option parsing. Live show commands require the running desktop.',
    'The Local API and its queue and playback permissions are off by default. Enable them in desktop Preferences as needed.',
    'The CLI bundled with an installed desktop can upgrade KaraBooth while it is closed.');
  return lines.join('\n') + '\n';
}

export function parseCli(args: string[]) {
  const global = [...grammar.options!, flag(['--settings']), flag(['--keybindings'])];
  let node = grammar;
  const path: string[] = [];
  const operands: string[] = [];
  const values: Record<string, string> = Object.create(null);
  let endOfOptions = false;
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (!endOfOptions && arg === '--') { endOfOptions = true; continue; }
    if (!endOfOptions && arg.startsWith('-') && arg !== '-' && !(path[0] === 'key' && path[1] === 'set' && /^-\d+$/.test(arg))) {
      const at = arg.indexOf('=');
      const name = at < 0 ? arg : arg.slice(0, at);
      const defaultOptions = node.defaultAction ? node.commands?.[node.defaultAction]?.options ?? [] : [];
      const option = [...global, ...node.options ?? [], ...defaultOptions].find(item => item.names.includes(name));
      if (!option) throw invalid(`Unknown option ${name}. See ${['karabooth-cli', ...path, '--help'].join(' ')}.`);
      const key = option.names[0];
      const inline = at < 0 ? undefined : arg.slice(at + 1);
      if (option.value) {
        const next = inline ?? args[++index];
        if (!next || inline === undefined && next.startsWith('--')) throw argRequired(name);
        if (Array.isArray(option.value) && option.value.length && !option.value.includes(next)) {
          throw invalid(`Choose ${option.value.join(', ')} for ${name}.`);
        }
        values[key] = next;
      } else {
        if (inline !== undefined) throw invalid(`${name} does not accept a value.`);
        if (key === '--json') values['-F'] = 'json';
        values[key] = 'true';
      }
      continue;
    }
    if (node.commands && !operands.length && Object.hasOwn(node.commands, arg)) {
      path.push(arg === 'live-queue' && !path.length ? 'room' : arg);
      node = node.commands[arg];
    } else if (node.commands) {
      const fallback = node.defaultAction && node.implicitOperands ? node.commands[node.defaultAction] : undefined;
      if (!fallback) throw invalid(`Unknown command ${arg}. See ${['karabooth-cli', ...path, '--help'].join(' ')}.`);
      path.push(node.defaultAction!);
      node = fallback;
      operands.push(arg);
    } else operands.push(arg);
  }
  if (values['-h'] || values['-v']) return { path, node, values, operands };
  const open = ['--settings', '--keybindings'].filter(alias => values[alias]);
  if (open.length) {
    if (open.length !== 1 || path.length) throw invalid('Choose one desktop navigation action.');
    path.push('open', open[0].slice(2));
    node = grammar.commands!.open.commands![path[1]];
  }
  if (!path.length) { path.push('status'); node = grammar.commands!.status; }
  if (node.defaultAction) { path.push(node.defaultAction); node = node.commands![node.defaultAction]; }
  if (!node.arity || operands.length < node.arity[0] || operands.length > node.arity[1])
    throw invalid(`Check the arguments with karabooth-cli ${path.join(' ')} --help.`);
  for (const key of Object.keys(values)) if (!global.some(option => option.names.includes(key)) && !node.options?.some(option => option.names.includes(key)))
    throw invalid(`${key} is unavailable for this command. See karabooth-cli ${path.join(' ')} --help.`);
  if (path[0] === 'show' && path[1] === 'end' && !values['--confirm'])
    throw invalid('End Show clears unfinished requests and closes live connections. Run karabooth-cli show end --confirm to proceed.');
  return { path, node, values, operands };
}
