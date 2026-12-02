import type { CliFormat } from './cli-grammar';

const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const string = (value: string) => value.replace(/[\u0000-\u001f\u007f-\u009f]/g,
  character => ({ '\n': '\\n', '\r': '\\r', '\t': '\\t' })[character] ?? '');
function plain(value: unknown): string {
  if (value === null || value === undefined) return '—';
  if (typeof value === 'string') return string(value);
  if (typeof value === 'object') return string(JSON.stringify(value));
  return String(value);
}

function rows(value: Record<string, unknown>[], format: CliFormat, indent: string): string[] {
  const columns = [...new Set(value.flatMap(Object.keys))];
  if (!columns.length) return [indent + '(empty)'];
  const entries = [columns, ...value.map(item => columns.map(key => plain(item[key])))];
  if (format === 'tsv') return entries.map(row => row.join('\t'));
  const widths = columns.map((_, index) => entries.reduce((width, row) => Math.min(40, Math.max(width, [...row[index]].length)), 0));
  return entries.map(row => indent + row.map((item, index) => {
    const characters = [...item];
    const width = widths[index];
    const cell = characters.length > width ? [...characters.slice(0, width - 1), '…'] : characters;
    return cell.join('') + ' '.repeat(width - cell.length);
  }).join('  ').trimEnd());
}

function render(value: unknown, format: CliFormat, indent = ''): string[] {
  if (Array.isArray(value)) {
    if (value.length === 0) return [indent + '(empty)'];
    if (value.every(record) && format !== 'text') return rows(value, format, indent);
    return value.flatMap(item => record(item) || Array.isArray(item) ? render(item, format, indent + '  ') : [indent + '- ' + plain(item)]);
  }
  if (record(value)) {
    return Object.entries(value).flatMap(([name, entry]) => {
      if (Array.isArray(entry) || record(entry)) {
        if (format === 'tsv') return [`${string(name)}\t${plain(entry)}`];
        return [`${indent}${string(name)}`, ...render(entry, format, indent + '  ')];
      }
      return [`${indent}${string(name)}${format === 'tsv' ? '\t' : ': '}${plain(entry)}`];
    });
  }
  return [indent + plain(value)];
}

export function formatCliOutput(result: unknown, format: CliFormat, color: boolean): string {
  if (format === 'json') return JSON.stringify(result) + '\n';
  const envelope = record(result) && result.ok === true && Object.hasOwn(result, 'instance');
  const value = envelope ? result.status ? { status: result.status, ...result.result as object } : result.result : result;
  if (format === 'tsv' && record(value)) {
    // Paginated results expose their row collection in TSV. JSON preserves page metadata.
    const rowSet = Object.values(value).find(item => Array.isArray(item) && item.length > 0 && item.every(record));
    if (rowSet) return render(rowSet, format).join('\n') + '\n';
  }
  const lines = render(value, format);
  if (color && format === 'table' && lines.length) lines[0] = '\x1b[1m' + lines[0] + '\x1b[0m';
  return lines.join('\n') + '\n';
}

