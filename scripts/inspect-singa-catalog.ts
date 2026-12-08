import { open } from 'node:fs/promises';
import { parseSingaSearchPage } from '../src/main/singa-catalog';

const usage = 'Usage: node --import tsx scripts/inspect-singa-catalog.ts <saved-search.json>';
const maxBytes = 4 * 1024 * 1024;
const args = process.argv.slice(2);

async function inspect(path: string) {
  const file = await open(path, 'r');
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > maxBytes) throw new Error();
    const buffer = Buffer.alloc(stat.size + 1);
    const { bytesRead } = await file.read(buffer);
    if (bytesRead !== stat.size) throw new Error();
    const json = buffer.toString('utf8', 0, bytesRead).replace(/^\uFEFF/u, '');
    const records = parseSingaSearchPage(JSON.parse(json));
    process.stdout.write(JSON.stringify(records, null, 2) + '\n');
  } finally {
    await file.close();
  }
}

if (args.length === 1 && ['-h', '--help'].includes(args[0])) {
  process.stdout.write(usage + '\n');
} else if (args.length !== 1 || args[0].startsWith('-')) {
  process.stderr.write(usage + '\n');
  process.exitCode = 2;
} else {
  void inspect(args[0]).catch(() => {
    process.stderr.write('Could not read the saved Singa search response. Supply a local JSON file under 4 MiB.\n');
    process.exitCode = 1;
  });
}
