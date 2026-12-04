export const CONTROL_COMPLETION_SHELLS = ['bash', 'zsh', 'fish', 'powershell'] as const;
export type ControlCompletionShell = typeof CONTROL_COMPLETION_SHELLS[number];
export const CONTROL_COMPLETION_FILENAMES: Readonly<Record<ControlCompletionShell, string>> = {
  bash: 'karabooth-cli.bash',
  zsh: '_karabooth-cli',
  fish: 'karabooth-cli.fish',
  powershell: 'karabooth-cli.ps1',
};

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

export function isControlCompletionShell(value: unknown): value is ControlCompletionShell {
  return typeof value === 'string' && CONTROL_COMPLETION_SHELLS.some(shell => shell === value);
}

/** These adapters only invoke the CLI's offline completion entry point. */
export function renderControlCompletion(shell: ControlCompletionShell): string {
  return shellScripts[shell];
}

const shellScripts: Record<ControlCompletionShell, string> = {
  bash: [
    '# Generated by karabooth-cli completion bash.',
    '_karabooth_cli_complete() {',
    '    local current reply entry word index last replace_prefix="" path_prefix="" split_value=""',
    '    local -a before=()',
    '    COMPREPLY=()',
    '    current="${COMP_WORDS[COMP_CWORD]}"',
    '    # Readline normally splits NAME=VALUE at =. Reassemble argv while preserving its replacement span.',
    '    for ((index=1; index<COMP_CWORD; index++)); do',
    '        word="${COMP_WORDS[index]}"',
    '        last=$((${#before[@]} - 1))',
    '        if [[ -n "$split_value" ]]; then',
    '            before[last]+="$word"',
    '            split_value=""',
    '        elif [[ "$word" == = && $last -ge 0 && "${before[last]}" == -* ]]; then',
    '            before[last]+="="',
    '            split_value=1',
    '        else',
    '            before+=("$word")',
    '        fi',
    '    done',
    '    last=$((${#before[@]} - 1))',
    '    if [[ -n "$split_value" || ( "$current" == = && $last -ge 0 && "${before[last]}" == -* ) ]]; then',
    '        replace_prefix="${before[last]}"',
    '        current="$replace_prefix$current"',
    "        unset 'before[last]'",
    '    fi',
    '    reply=$(command karabooth-cli __complete "${before[@]}" "@cursor=$current" 2>/dev/null) || return 0',
    '    case "$reply" in',
    '        @file|@directory|@file=*|@directory=*)',
    '            if [[ "$reply" == *=* ]]; then path_prefix="${reply#*=}"; fi',
    '            current="${current#"$path_prefix"}"',
    '            # Bash 3 is still the system Bash on macOS.',
    '            if type compopt >/dev/null 2>&1; then compopt -o filenames 2>/dev/null || :; fi',
    '            if [[ "$reply" == @directory* ]]; then',
    '                while IFS= read -r entry; do',
    '                    entry="$path_prefix$entry"; COMPREPLY+=("${entry#"$replace_prefix"}")',
    '                done < <(compgen -d -- "$current")',
    '            else',
    '                while IFS= read -r entry; do',
    '                    entry="$path_prefix$entry"; COMPREPLY+=("${entry#"$replace_prefix"}")',
    '                done < <(compgen -f -- "$current")',
    '            fi',
    '            ;;',
    '        "") ;;',
    '        *) while IFS= read -r entry; do COMPREPLY+=("${entry#"$replace_prefix"}"); done <<< "$reply" ;;',
    '    esac',
    '}',
    'complete -F _karabooth_cli_complete karabooth-cli',
    '',
  ].join('\n'),
  zsh: [
    '#compdef karabooth-cli',
    '# Generated by karabooth-cli completion zsh.',
    '_karabooth_cli_complete() {',
    '    local reply',
    '    local -a candidates',
    '    reply=$(command karabooth-cli __complete "${(@)words[2,CURRENT-1]}" "@cursor=${words[CURRENT]}" 2>/dev/null) || return 0',
    '    case "$reply" in',
    '        @file|@file=*)',
    '            if [[ "$reply" == *=* ]]; then compset -P "${reply#*=}"; fi',
    '            _files ;;',
    '        @directory|@directory=*)',
    '            if [[ "$reply" == *=* ]]; then compset -P "${reply#*=}"; fi',
    '            _files -/ ;;',
    '        "") return 0 ;;',
    '        *) candidates=("${(@f)reply}"); compadd -a candidates ;;',
    '    esac',
    '}',
    'if [[ "${funcstack[1]}" == _karabooth-cli ]]; then',
    '    _karabooth_cli_complete "$@"',
    'elif (( $+functions[compdef] )); then',
    '    compdef _karabooth_cli_complete karabooth-cli',
    'fi',
    '',
  ].join('\n'),
  fish: [
    '# Generated by karabooth-cli completion fish.',
    'function __karabooth_cli_complete',
    '    set -l words (commandline -opc)',
    '    set -l current (commandline -ct)',
    "    test (count $current) -gt 0; or set current ''",
    '    set -l result (command karabooth-cli __complete $words[2..-1] "@cursor=$current" 2>/dev/null)',
    '    test (count $result) -gt 0; or return 0',
    '    switch "$result[1]"',
    "        case '@file' '@directory' '@file=*' '@directory=*'",
    "            set -l prefix ''",
    '            if string match -q -- "*=*" "$result[1]"',
    '                set prefix (string split -m 1 "=" -- "$result[1]")[2]',
    '                set current (string sub -s (math (string length -- "$prefix") + 1) -- "$current")',
    '            end',
    '            set -l paths',
    '            if string match -q -- "@directory*" "$result[1]"',
    '                set paths (__fish_complete_directories "$current")',
    '            else',
    '                set paths (__fish_complete_path "$current")',
    '            end',
    '            for item in $paths',
    '                printf "%s%s\\n" "$prefix" "$item"',
    '            end',
    "        case '*'",
    '            for item in $result',
    '                printf "%s\\n" "$item"',
    '            end',
    '    end',
    'end',
    "complete -c karabooth-cli -f -a '(__karabooth_cli_complete)'",
    '',
  ].join('\n'),
  powershell: [
    '# Generated by karabooth-cli completion powershell.',
    "Register-ArgumentCompleter -Native -CommandName 'karabooth-cli','karabooth-cli.exe' -ScriptBlock {",
    '    param($wordToComplete, $commandAst, $cursorPosition)',
    '    $typed = @(',
    '        foreach ($element in ($commandAst.CommandElements | Select-Object -Skip 1)) {',
    '            if ($element.Extent.EndOffset -ge $cursorPosition) { break }',
    '            if ($element -is [System.Management.Automation.Language.StringConstantExpressionAst]) { $element.Value }',
    '            else { $element.Extent.Text }',
    '        }',
    '    )',
    "    $executable = if ($env:OS -eq 'Windows_NT') { 'karabooth-cli.exe' } else { 'karabooth-cli' }",
    "    $items = @(& $executable __complete @typed ('@cursor=' + $wordToComplete) 2>$null)",
    "    if ($items.Count -eq 1 -and $items[0] -match '^@(file|directory)(?:=(.+))?$') {",
    "        $directoriesOnly = $Matches[1] -eq 'directory'",
    "        $prefix = [string]$Matches[2]",
    '        $path = $wordToComplete.Substring($prefix.Length)',
    "        if ($path.StartsWith([char]39) -or $path.StartsWith([char]34)) { $path = $path.Substring(1) }",
    "        $slash = [Math]::Max($path.LastIndexOf('/'), $path.LastIndexOf([char]92))",
    '        $head = $path.Substring(0, $slash + 1)',
    '        $leaf = $path.Substring($slash + 1)',
    "        if (!$head -and $leaf -match '^[A-Za-z]:') { $head = $leaf.Substring(0, 2); $leaf = $leaf.Substring(2) }",
    "        $directory = if ($head) { $head } else { '.' }",
    '        foreach ($entry in (Get-ChildItem -LiteralPath $directory -ErrorAction SilentlyContinue)) {',
    "            if ($directoriesOnly -and !$entry.PSIsContainer) { continue }",
    '            if (!$entry.Name.StartsWith($leaf, [System.StringComparison]::OrdinalIgnoreCase)) { continue }',
    '            $candidate = $head + $entry.Name',
    '            if ($entry.PSIsContainer) { $candidate += [System.IO.Path]::DirectorySeparatorChar }',
    '            $quoted = [string][char]39 + ($prefix + $candidate).Replace([string][char]39, [string][char]39 + [char]39) + [char]39',
    "            [System.Management.Automation.CompletionResult]::new($quoted, $entry.Name, 'ParameterValue', $candidate)",
    '        }',
    '        return',
    '    }',
    '    foreach ($item in $items) {',
    "        [System.Management.Automation.CompletionResult]::new($item, $item, 'ParameterValue', $item)",
    '    }',
    '}',
    '',
  ].join('\n'),
};
