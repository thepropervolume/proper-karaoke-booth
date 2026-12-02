import { runControlCli } from './cli';

// The desktop remains the only writer of show data.
void runControlCli(process.argv.slice(2)).then(code => { process.exitCode = code; }).catch(() => {
  process.stderr.write('Error: The KaraBooth CLI could not start.\n');
  process.exitCode = 1;
});

