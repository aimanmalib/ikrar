import { deriveUnifiedAccount, resolveSignBytesVersion } from '@qorechain/sdk';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createAccountsFile, deriveRoles, publicView, readMnemonic, ROLES, type Role } from './accounts.js';
import { actorFrom, registerKey, topUp, type Actor } from './actor.js';
import { loadTestnet } from './config.js';
import { viemLane } from './evm.js';
import { loadEvidence, saveEvidence } from './evidence.js';
import { demoParties as demoPartiesOf, runDemo, type DemoConfig } from './demo.js';
import { readClassicalKey, stealDrill } from './steal.js';
import { encodeFunctionData, parseEther } from 'viem';
import { chmodSync, existsSync } from 'node:fs';
import { openWindow, sendEvm } from './window.js';
import { deploy, loadArtifact, recordProbes, runJob, windowRefusals, type IkrarCtx, type JobsConfig } from './ikrar.js';
import { restLane } from './lane.js';

const root = resolve(import.meta.dirname, '..');
const cfg = loadTestnet(root);
const accountsFile = process.env.IKRAR_ACCOUNTS ?? resolve(root, 'state/accounts.json');
const evidencePath = resolve(root, cfg.evidence);
const log = (l: string) => console.log(l);


const demoFile = process.env.IKRAR_DEMO_ACCOUNTS ?? resolve(root, 'state/demo-accounts.json');
const demoParties = (file: string, d: DemoConfig) => demoPartiesOf(file, d, cfg);
const demoCfg = (): DemoConfig => JSON.parse(readFileSync(resolve(root, 'config/demo.json'), 'utf8')) as DemoConfig;


async function actors(): Promise<Record<Role, Actor>> {
  const accounts = await deriveRoles(readMnemonic(accountsFile), cfg.accounts);
  const version = await resolveSignBytesVersion({ chainId: cfg.nativeId, rest: cfg.rest });
  const out = {} as Record<Role, Actor>;
  for (const r of ROLES) out[r] = actorFrom(r, accounts[r], cfg.nativeId, version);
  return out;
}

function ctx(): IkrarCtx {
  const jobs = JSON.parse(readFileSync(resolve(root, 'config/jobs.json'), 'utf8')) as JobsConfig;
  return {
    lane: restLane({ rest: cfg.rest, denom: cfg.denom, waitMs: cfg.waitSeconds * 1000, pollMs: cfg.pollSeconds * 1000 }),
    evm: viemLane({ rpc: cfg.evmRpc, chainId: cfg.evmId, waitMs: cfg.waitSeconds * 1000, pollMs: cfg.pollSeconds * 1000 }),
    config: cfg,
    log,
    art: loadArtifact(root, jobs.contractArtifact),
    jobs,
  };
}

/** Write the contract address where the server and the page read it. */
function writeAddress(address: string): void {
  const p = resolve(root, 'config/app.json');
  const app = JSON.parse(readFileSync(p, 'utf8')) as { contract: string };
  app.contract = address;
  writeFileSync(p, JSON.stringify(app, null, 2) + '\n');
}

async function main(cmd: string | undefined): Promise<void> {
  if (cmd === 'accounts') {
    const made = createAccountsFile(accountsFile);
    const acc = publicView(await deriveRoles(readMnemonic(accountsFile), cfg.accounts));
    console.log(made ? 'made a new testnet phrase (kept in the accounts file, not printed)' : 'accounts file already exists');
    for (const [role, a] of Object.entries(acc)) console.log(`${role.padEnd(10)} ${a.cosmos}  ${a.evm}`);
    return;
  }
  const c = ctx();
  const a = await actors();
  const ev = loadEvidence(evidencePath, cfg);
  for (const r of ROLES) ev.accounts[r] = { cosmos: a[r].cosmos, evm: a[r].evm };
  try {
    if (cmd === 'take-funds') {
      // One transfer from the coordinator's funding account (phrase file outside the repo, IKRAR_FUNDER), signed hybrid.
      const path = process.env.IKRAR_FUNDER;
      if (!path) throw new Error('IKRAR_FUNDER is not set');
      if (ev.transfers.some((t) => t.to === 'homeowner')) throw new Error('funds were already taken once; not sending again');
      const fa = await deriveUnifiedAccount(readMnemonic(path), 0);
      const funder = actorFrom('homeowner', fa, cfg.nativeId, await resolveSignBytesVersion({ chainId: cfg.nativeId, rest: cfg.rest }));
      const amount = process.argv[3] ?? '35';
      const t = await topUp(c, { ...funder, role: 'funder' as Role }, a.homeowner, amount);
      if (t) ev.transfers.push({ to: 'homeowner', amountQor: amount, tx: t.tx, height: t.height });
    } else if (cmd === 'status') {
      for (const r of ROLES) {
        const [bal, st, w] = await Promise.all([c.lane.balance(a[r].cosmos), c.lane.pqcStatus(a[r].cosmos), c.lane.window(a[r].cosmos)]);
        log(`${r.padEnd(10)} ${a[r].cosmos} ${(Number(bal) / 1e6).toFixed(3)} QOR key=${st.registered ? (st.possessionProven === false ? 'unproven' : 'proven') : 'none'} window=${w.live ? 'live' : 'closed'}`);
      }
    } else if (cmd === 'setup') {
      const k = await registerKey(c, a.homeowner);
      if (k) ev.keys.homeowner = k;
      for (const r of ['installer', 'meter'] as const) {
        const t = await topUp(c, a.homeowner, a[r], cfg.funding[`${r}Qor`]);
        if (t) ev.transfers.push({ to: r, amountQor: cfg.funding[`${r}Qor`], tx: t.tx, height: t.height });
        const kr = await registerKey(c, a[r]);
        if (kr) ev.keys[r] = kr;
      }
    } else if (cmd === 'deploy') {
      writeAddress(await deploy(c, ev, a.homeowner));
    } else if (cmd === 'jobs') {
      const at = ev.contract?.address;
      if (!at) throw new Error('deploy first');
      const only = process.argv[3];
      for (const job of c.jobs.jobs) {
        if (only && job.label !== only) continue;
        if (ev.jobs.some((j) => j.label === job.label)) { log(`${job.label}: already recorded`); continue; }
        await runJob(c, ev, at, a, job);
        saveEvidence(evidencePath, ev);
      }
    } else if (cmd === 'probes') {
      const at = ev.contract?.address;
      if (!at) throw new Error('deploy first');
      await recordProbes(c, ev, at, a.homeowner);
    } else if (cmd === 'demo-setup') {
      // Make the demo phrase once, fund the three demo accounts from the project homeowner, register their keys.
      if (createAccountsFile(demoFile)) log('made the demo phrase (kept in the demo accounts file, not printed)');
      const d = demoCfg();
      const dp = await demoParties(demoFile, d);
      for (const r of ['homeowner', 'installer', 'meter'] as const) {
        log(`demo ${r}: ${dp[r].cosmos} ${dp[r].evm}`);
        const t = await topUp(c, a.homeowner, dp[r], d.funding[`${r}Qor`]);
        if (t) (ev as unknown as { demoFunding?: unknown[] }).demoFunding = [...((ev as unknown as { demoFunding?: unknown[] }).demoFunding ?? []), { to: `demo-${r}`, address: dp[r].cosmos, amountQor: d.funding[`${r}Qor`], tx: t.tx, height: t.height }];
        await registerKey(c, dp[r]);
      }
    } else if (cmd === 'demo-topup') {
      // Move QOR from the project homeowner to the demo homeowner, for the judging period.
      const amount = process.argv[3];
      if (!amount) throw new Error('usage: demo-topup <QOR>');
      const dp = await demoParties(demoFile, demoCfg());
      const { send } = await import('./actor.js');
      const msg = { typeUrl: '/cosmos.bank.v1beta1.MsgSend', value: { fromAddress: a.homeowner.cosmos, toAddress: dp.homeowner.cosmos, amount: [{ denom: cfg.denom, amount: String(Math.round(Number(amount) * 1e6)) }] } };
      const t = await send(c, a.homeowner, [msg], 'send', false);
      log(`sent ${amount} QOR to the demo homeowner ${dp.homeowner.cosmos}: ${t.tx}`);
      (ev as unknown as { demoFunding?: unknown[] }).demoFunding = [...((ev as unknown as { demoFunding?: unknown[] }).demoFunding ?? []), { to: 'demo-homeowner', address: dp.homeowner.cosmos, amountQor: amount, tx: t.tx, height: t.height }];
    } else if (cmd === 'fund-keyless') {
      // A little test QOR for the keyless account, so the hostile campaign can call createJob from it with value.
      // It never registers a post-quantum key: that is the case it stands for.
      const t = await topUp(c, a.homeowner, a.keyless, process.argv[3] ?? '1');
      if (t) ev.transfers.push({ to: 'keyless', amountQor: process.argv[3] ?? '1', tx: t.tx, height: t.height });
    } else if (cmd === 'demo-run') {
      const at = ev.contract?.address;
      if (!at) throw new Error('deploy first');
      const r = await runDemo(c, at, await demoParties(demoFile, demoCfg()), demoCfg(), (s, id) => log(`${s.step} ${id ?? ''} ${s.tx} ${s.paidWei ?? ''}`));
      log(`job ${r.jobId}: ${r.stage}`);
    } else if (cmd === 'steal-setup') {
      // The practice account: a key-holding homeowner of one open job. Writes the classical-only key file.
      const at = ev.contract?.address;
      if (!at) throw new Error('deploy first');
      const d = demoCfg() as DemoConfig & { practice: { index: number; fundQor: string; depositQor: string; deadlineSeconds: number } };
      const dp = await demoParties(demoFile, d);
      const pa = actorFrom('homeowner', await deriveUnifiedAccount(readMnemonic(demoFile), d.practice.index), cfg.nativeId, await resolveSignBytesVersion({ chainId: cfg.nativeId, rest: cfg.rest }));
      log(`practice: ${pa.cosmos} ${pa.evm}`);
      const keyFile = resolve(root, 'state/practice-classical.json');
      if (existsSync(keyFile)) throw new Error('state/practice-classical.json exists; the practice job is already set up');
      const t = await topUp(c, a.homeowner, pa, d.practice.fundQor);
      if (t) log(`funded ${t.tx}`);
      await registerKey(c, pa);
      const deposit = parseEther(d.practice.depositQor);
      const gas = BigInt(d.gas.create);
      const now = await c.evm.timestamp();
      const data = encodeFunctionData({ abi: c.art.abi, functionName: 'createJob', args: [dp.installer.evm, dp.meter.evm, 5000n, now + BigInt(d.practice.deadlineSeconds), 3000, 2000] });
      const sim = await c.evm.call({ from: pa.evm, to: at, data, value: deposit });
      if (!sim.ok) throw new Error('createJob would be refused');
      const w = await openWindow(c, pa, [{ gas, value: deposit }], [at], d.windowBlocks);
      const r = await sendEvm(c, pa, { to: at, data, gas, value: deposit });
      const jobId = BigInt(r.logs.find((l) => l.address.toLowerCase() === at.toLowerCase() && l.topics.length > 1)!.topics[1]!).toString();
      log(`practice job ${jobId}: ${r.hash} (window ${w.tx})`);
      const acc = await deriveUnifiedAccount(readMnemonic(demoFile), d.practice.index);
      writeFileSync(keyFile, JSON.stringify({ version: 1, privateKey: acc.privateKey, publicKey: acc.publicKey, cosmos: acc.cosmos, jobId }) + '\n', { mode: 0o600, flag: 'wx' });
      chmodSync(keyFile, 0o600);
      (ev as unknown as Record<string, unknown>).practice = { account: pa.cosmos, evm: pa.evm, jobId, createTx: r.hash, windowTx: w.tx, fundTx: t?.tx };
    } else if (cmd === 'steal-run') {
      const at = ev.contract?.address;
      if (!at) throw new Error('deploy first');
      const k = readClassicalKey(resolve(root, 'state/practice-classical.json'));
      const res = await stealDrill(c, at, k, { cosmos: a.keyless.cosmos, evm: a.keyless.evm });
      for (const x of res.attempts) log(`${x.action}: ${x.accepted ? 'ACCEPTED' : 'refused'} — ${x.answer}`);
      log(`state unchanged: ${res.unchanged}`);
      (ev as unknown as Record<string, unknown>).stealDrill = { ...res, ranAt: new Date().toISOString() };
    } else if (cmd === 'window-refusals') {
      const at = ev.contract?.address;
      if (!at) throw new Error('deploy first');
      await windowRefusals(c, ev, at, a);
    } else throw new Error(`unknown command ${cmd ?? '(none)'}; use accounts | status | setup | deploy | jobs [label] | probes`);
  } finally {
    saveEvidence(evidencePath, ev);
  }
}

main(process.argv[2]).catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : String(e));
  process.exit(1);
});
