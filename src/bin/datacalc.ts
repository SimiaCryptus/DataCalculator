import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { runCli } from '../node/cli';

export * from '../node/cli';

function isDirectInvocation(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return realpathSync(fileURLToPath(import.meta.url)) === realpathSync(entry);
  } catch {
    return false;
  }
}

if (isDirectInvocation()) {
  process.exitCode = runCli(process.argv.slice(2));
}
