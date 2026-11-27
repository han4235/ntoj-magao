import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const bin = path.resolve(__dirname, '../bin/commands.ts');
for (const args of [['--help'], ['cli', '--help'], ['cli', '-h']]) {
    const r = spawnSync(process.execPath, ['-r', '@hydrooj/register', bin, ...args], { encoding: 'utf8', timeout: 20000 });
    assert.equal(r.error, undefined, `hydrooj ${args.join(' ')} must exit quickly without booting the app`);
    assert.equal(r.status, 0, `hydrooj ${args.join(' ')} exit code`);
    assert.match(r.stdout, /Usage/);
}
console.log('cliHelpGuard ok');
