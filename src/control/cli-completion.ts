import { renderShellCompletion } from '@thepropervolume/karaoke-core/shell-completion';
import type { CompletionShell as ControlCompletionShell } from '@thepropervolume/karaoke-core/shell-completion';

export {
  completionShells as CONTROL_COMPLETION_SHELLS,
  isCompletionShell as isControlCompletionShell,
  type CompletionShell as ControlCompletionShell,
} from '@thepropervolume/karaoke-core/shell-completion';

export const CONTROL_COMPLETION_FILENAMES: Readonly<Record<ControlCompletionShell, string>> = {
  bash: 'karabooth-cli.bash',
  zsh: '_karabooth-cli',
  fish: 'karabooth-cli.fish',
  powershell: 'karabooth-cli.ps1',
};
export const CONTROL_COMPLETION_COMMAND = { commandName: 'karabooth-cli', aliases: ['tpv-karaoke-booth'] } as const;

export type ControlCompletionValue = 'file' | 'directory' | readonly string[];
export interface ControlCompletionOption {
  names: readonly string[];
  value?: ControlCompletionValue;
  repeatable?: boolean;
}
export interface ControlCompletionNode {
  commands?: Readonly<Record<string, ControlCompletionNode>>;
  options?: readonly ControlCompletionOption[];
  defaultAction?: string;
  implicitOperands?: boolean;
  arity?: readonly [number, number];
  /** Use null for unrestricted text. Values are in positional order. */
  arguments?: readonly (ControlCompletionValue | null)[];
}

const cursorMarker = '@cursor=';

type Suggestions = { kind: 'file' | 'directory'; inlinePrefix?: string } | { kind: 'tokens'; candidates: string[] };

function tokenSuggestions(values: readonly string[], prefix: string, inlinePrefix = ''): Suggestions {
  // The transport is newline-delimited and reserves directives starting with @.
  const matching = values.filter(value => /^[A-Za-z0-9_.:/+%-]+$/u.test(value) && value.startsWith(prefix));
  return { kind: 'tokens', candidates: [...new Set(matching.map(candidate => inlinePrefix + candidate))] };
}

function valueSuggestions(value: ControlCompletionValue | null | undefined, prefix: string, inlinePrefix?: string): Suggestions {
  if (value === 'file' || value === 'directory') return inlinePrefix ? { kind: value, inlinePrefix } : { kind: value };
  return tokenSuggestions(value ?? [], prefix, inlinePrefix);
}

function defaultCompletionNode(node: ControlCompletionNode): ControlCompletionNode | undefined {
  return node.defaultAction && node.commands && Object.hasOwn(node.commands, node.defaultAction)
    ? node.commands[node.defaultAction]
    : undefined;
}

/** Complete argv through the cursor. The last word is always the partial value, even when empty. */
export function suggestControlCompletions(root: ControlCompletionNode, words: readonly string[]): Suggestions {
  const prefix = words.at(-1) ?? '';
  let node = root;
  let position = 0;
  let endOfOptions = false;
  let pending: ControlCompletionValue | undefined;
  const usedNames = new Set<string>();
  const availableOptions = () => [
    ...(root.options ?? []),
    ...(node === root ? [] : node.options ?? []),
    ...(defaultCompletionNode(node)?.options ?? []),
  ];
  const noSuggestions = () => tokenSuggestions([], prefix);

  for (const word of words.slice(0, -1)) {
    if (pending !== undefined) {
      if (!word || word.startsWith('--')) return noSuggestions();
      pending = undefined;
      continue;
    }
    if (!endOfOptions && word === '--') {
      endOfOptions = true;
      continue;
    }
    if (!endOfOptions && word.startsWith('-') && word !== '-') {
      const equals = word.indexOf('=');
      const name = equals < 0 ? word : word.slice(0, equals);
      const selected = availableOptions().find(option => option.names.includes(name));
      if (!selected || (equals >= 0 && (!selected.value || equals === word.length - 1))) return noSuggestions();
      if (equals < 0) pending = selected.value;
      if (!selected.repeatable) for (const alias of selected.names) usedNames.add(alias);
      continue;
    }

    if (node.commands) {
      const command = Object.hasOwn(node.commands, word) ? node.commands[word] : undefined;
      if (command) {
        node = command;
        continue;
      }
      const fallback = node.implicitOperands ? defaultCompletionNode(node) : undefined;
      if (!fallback) return noSuggestions();
      node = fallback;
    }
    if (position >= (node.arity?.[1] ?? node.arguments?.length ?? 0)) return noSuggestions();
    position++;
  }

  if (pending !== undefined) return valueSuggestions(pending, prefix);
  const options = endOfOptions ? [] : availableOptions();
  if (prefix.startsWith('-') && prefix.includes('=')) {
    const equals = prefix.indexOf('=');
    const name = prefix.slice(0, equals);
    const selected = options.find(option => option.names.includes(name) && !usedNames.has(name));
    if (selected?.value) return valueSuggestions(selected.value, prefix.slice(equals + 1), name + '=');
  }
  const argument = (node.implicitOperands ? defaultCompletionNode(node) ?? node : node).arguments?.[position];
  if ((argument === 'file' || argument === 'directory') && (endOfOptions || !prefix.startsWith('-'))) return { kind: argument };

  return tokenSuggestions([
    ...(position === 0 ? Object.keys(node.commands ?? {}) : []),
    ...options.flatMap(option => option.names.filter(name => !usedNames.has(name))),
    ...(Array.isArray(argument) ? argument : []),
  ], prefix);
}

/** Offline stdout protocol for the generated shell adapters. No service discovery is needed. */
export function formatControlCompletions(root: ControlCompletionNode, words: readonly string[]): string {
  const last = words.at(-1);
  // The marker carries an empty cursor word through legacy native shell argument handling.
  const normalized = last?.startsWith(cursorMarker) ? [...words.slice(0, -1), last.slice(cursorMarker.length)] : words;
  const suggestions = suggestControlCompletions(root, normalized);
  if (suggestions.kind !== 'tokens') return '@' + suggestions.kind + (suggestions.inlinePrefix ? '=' + suggestions.inlinePrefix : '') + '\n';
  return suggestions.candidates.length ? suggestions.candidates.join('\n') + '\n' : '';
}

/** Keep Booth's grammar and let Core write the native shell adapters. */
export function renderControlCompletion(shell: ControlCompletionShell): string {
  return renderShellCompletion(shell, CONTROL_COMPLETION_COMMAND);
}
