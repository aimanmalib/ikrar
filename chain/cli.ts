import { resolve } from 'node:path';
import { createAccountsFile, deriveRoles, publicView, readMnemonic } from './accounts.js';
import { loadTestnet } from './config.js';

const root = resolve(import.meta.dirname, '..');
const cfg = loadTestnet(root);
const accountsFile = process.env.IKRAR_ACCOUNTS ?? resolve(root, 'state/accounts.json');

async function main(cmd: string | undefined): Promise<void> {
  if (cmd === 'accounts') {
    const made = createAccountsFile(accountsFile);
    const acc = publicView(await deriveRoles(readMnemonic(accountsFile), cfg.accounts));
    console.log(made ? 'made a new testnet phrase (kept in the accounts file, not printed)' : 'accounts file already exists');
    for (const [role, a] of Object.entries(acc)) console.log(`${role.padEnd(10)} ${a.cosmos}  ${a.evm}`);
    return;
  }
  throw new Error(`unknown command ${cmd ?? '(none)'}`);
}

main(process.argv[2]).catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : String(e));
  process.exit(1);
});
