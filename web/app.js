// Ikrar demo page: reads /api/state (recorded evidence + live job state) and runs the live refusal checks.
// No wallet, no keys. Text comes from locales/{en,ms}.json.

const $ = (s) => document.querySelector(s);
let dict = {};
let lang = 'en';
let state = null;
let site = {};

function t(key, vars = {}) {
  const s = dict[key] ?? key;
  return s.replace(/\{(\w+)\}/g, (_, k) => (vars[k] ?? ''));
}

function pickLang() {
  try {
    const saved = localStorage.getItem('ikrar.lang');
    if (saved === 'en' || saved === 'ms') return saved;
  } catch {}
  const q = new URLSearchParams(location.search).get('lang');
  if (q === 'en' || q === 'ms') return q;
  return (navigator.language || '').toLowerCase().startsWith('ms') ? 'ms' : site.defaultLang || 'en';
}

async function loadLang(l) {
  const r = await fetch(`/locales/${l}.json`);
  dict = await r.json();
  lang = l;
  document.documentElement.lang = l === 'ms' ? 'ms' : 'en';
  document.title = t('title');
  for (const el of document.querySelectorAll('[data-i18n]')) el.textContent = t(el.dataset.i18n);
  try { localStorage.setItem('ikrar.lang', l); } catch {}
  render();
}

const qor = (wei) => {
  const n = Number(BigInt(wei || '0') / 10n ** 12n) / 1e6;
  return n.toLocaleString(lang === 'ms' ? 'ms-MY' : 'en-US', { maximumFractionDigits: 4 });
};
const short = (h) => (h ? `${h.slice(0, 10)}…${h.slice(-6)}` : '');
const txUrl = (h) => `${state.explorer}/tx/${h}${state.explorerQuery ?? ''}`;

function el(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v; else e.setAttribute(k, v);
  }
  for (const k of kids) if (k != null) e.append(k);
  return e;
}

function renderMeter() {
  const open = state?.jobs.find((j) => j.label === 'open');
  const digits = $('#digits');
  if (!open) return;
  const wh = Number(open.live?.lastWh ?? open.steps.filter((s) => s.cumulativeWh).at(-1)?.cumulativeWh ?? 0);
  const target = open.targetWh;
  const str = String(wh).padStart(5, '0');
  digits.replaceChildren(...[...str].map((d, i) => el('b', { class: i >= str.length - String(wh).length && wh > 0 ? 'lit' : '' }, d)));
  digits.setAttribute('aria-hidden', 'true');
  $('#gauge-fill').style.width = `${Math.min(100, (wh / target) * 100)}%`;
  $('#meter-text').textContent = `${wh.toLocaleString()} Wh · ${t('meter.caption')}`;
  $('#meter-target').textContent = t('meter.target', { target: target.toLocaleString() });
}

function stepRow(s) {
  const cls = s.step === 'refund' ? 'back' : s.paidWei && s.paidWei !== '0' ? 'paid' : '';
  const bits = [];
  if (s.signer && s.step !== 'create') bits.push(t(`signer.${s.signer}`));
  if (s.cumulativeWh) bits.push(t('step.reading', { wh: s.cumulativeWh.toLocaleString() }));
  const detail = el('span', { class: 'step-detail' }, bits.join(', ') + (bits.length ? ' · ' : ''), el('a', { href: txUrl(s.evm_tx), rel: 'noopener', target: '_blank' }, `${t('step.tx')} ${short(s.evm_tx)}`));
  const amount = s.paidWei && s.paidWei !== '0' ? el('span', { class: 'amount' }, ' ' + t(s.step === 'refund' ? 'step.returned' : 'step.paid', { amount: qor(s.paidWei) })) : null;
  return el('li', { class: cls }, el('span', { class: 'step-name' }, t(`step.${s.step}`)), amount, detail);
}

function renderJobs() {
  const box = $('#jobs');
  if (!state) return;
  const jobs = state.jobs.filter((j) => j.label !== 'open');
  box.replaceChildren(...jobs.map((j) => {
    const stage = j.live?.stage ?? j.finalStage;
    return el('article', { class: 'job' },
      el('header', {}, el('h3', {}, t(`job.${j.label}`)), el('span', { class: 'stage' }, t(`stage.${stage}`))),
      el('p', { class: 'meta' }, `${t('job.deposit')} ${qor(j.depositWei)} QOR · ${t('job.number', { id: j.id })}`),
      el('ol', { class: 'steps' }, ...j.steps.map(stepRow)));
  }));
  const wr = state.windowRefusals ?? [];
  $('#win-refused').replaceChildren(...(wr.length ? [el('p', {}, t('how.window.refused')), el('ul', {}, ...wr.map((r) => el('li', {}, t(`how.window.refused.${r.case}`))))] : []));
  const w = state.jobs.find((j) => j.label === 'release')?.windows?.[0];
  if (w) {
    const dl = $('#window');
    const pair = (k, v) => [el('dt', {}, t(k)), el('dd', {}, v)];
    dl.replaceChildren(
      ...pair('how.window.targets', el('code', {}, w.allowedTargets.join(', '))),
      ...pair('how.window.txs', String(w.maxTxs)),
      ...pair('how.window.value', `${(Number(w.maxValueUqor) / 1e6).toLocaleString()} QOR`),
      ...pair('how.window.blocks', t('how.window.blocksUnit', { n: w.blocks })),
    );
  }
}

const cheatResults = new Map();

function paintCase(c, out, why) {
  const body = cheatResults.get(c);
  if (!body) return;
  if (body.kind === 'refused') {
    out.className = 'result refused';
    out.textContent = t('cheat.refused', { reason: body.reason, block: body.block.toLocaleString() });
    why.replaceChildren(t(`cheat.${c}.why`), ...(body.replayOf ? [' ', el('a', { href: txUrl(body.replayOf), rel: 'noopener', target: '_blank' }, t('cheat.original'))] : []));
    why.hidden = false;
  } else {
    out.className = 'result';
    out.textContent = body.kind === 'limited' ? t('cheat.limited') : t('cheat.failed', { error: body.error });
    why.hidden = true;
  }
}

function renderCases() {
  const ul = $('#cases');
  const cases = state?.liveCases ?? ['forged', 'replay', 'replay-reading', 'replay-m1', 'keyless-party', 'early-refund'];
  ul.replaceChildren(...cases.map((c) => {
    const result = el('p', { class: 'result', 'data-case': c, role: 'status' });
    const why = el('p', { class: 'why' });
    why.hidden = true;
    const btn = el('button', { type: 'button' }, t('cheat.run'));
    btn.addEventListener('click', () => runCase(c, btn, result, why));
    paintCase(c, result, why);
    return el('li', { class: 'case' }, el('h3', {}, t(`cheat.${c}`)), el('p', {}, t(`cheat.${c}.how`)), btn, result, why);
  }));
  const h = site.hostile;
  if (h) $('#hostile').replaceChildren(el('b', {}, t('hostile.line', { n: h.total.toLocaleString(), acc: h.accepted })), ' ',
    el('a', { href: h.evidence, rel: 'noopener', target: '_blank' }, t('hostile.evidence')), ' · ',
    el('a', { href: h.hourly, rel: 'noopener', target: '_blank' }, t('hostile.hourly')));
  const ws = state?.probes?.find((p) => p.case === 'wrong-signer');
  $('#recorded').textContent = ws ? t('cheat.recorded', { reason: ws.reason, block: ws.block.toLocaleString() }) : '';
}

async function runCase(c, btn, out, why) {
  btn.disabled = true;
  out.className = 'result';
  out.textContent = t('cheat.running');
  why.hidden = true;
  try {
    const r = await fetch(`/api/check/${c}`, { method: 'POST' });
    const body = await r.json();
    if (r.status === 429) cheatResults.set(c, { kind: 'limited' });
    else if (!r.ok) cheatResults.set(c, { kind: 'failed', error: body.error ?? r.status });
    else cheatResults.set(c, { kind: 'refused', reason: body.reason, block: body.block, replayOf: body.replayOf });
  } catch (e) {
    cheatResults.set(c, { kind: 'failed', error: String(e.message || e) });
  } finally {
    // The list may have been redrawn while waiting (state load, language switch): redraw from the results.
    renderCases();
    if (cheatResults.get(c)?.kind === 'refused') document.querySelector(`.result[data-case="${c}"]`)?.classList.add('flash');
  }
}

function render() {
  renderCases();
  renderRun();
  renderSteal();
  renderVerify();
  if (!state) return;
  renderMeter();
  renderJobs();
  const addr = state.contract;
  if (addr) {
    $('#contract-link').href = `${state.explorer}/address/${addr}${state.explorerQuery ?? ''}`;
    $('#contract-addr').textContent = addr;
  }
}

async function loadState() {
  try {
    const r = await fetch('/api/state');
    if (!r.ok) throw new Error(String(r.status));
    state = await r.json();
    render();
  } catch {
    $('#meter-text').textContent = t('meter.error');
  }
}


// ---------- Run a job now ----------
let runId = null;
let runTimer = null;
let lastRun = null;

const RUN_STEPS = ['window', 'create', 'Install', 'Commission', 'Production'];

function renderRun(run, note) {
  lastRun = run ?? lastRun;
  const r = lastRun;
  const status = $('#run-status');
  const list = $('#run-steps');
  if (!r) { list.replaceChildren(); return; }
  const done = new Map(r.steps.map((s) => [s.step, s]));
  list.replaceChildren(...RUN_STEPS.map((name) => {
    const s = done.get(name);
    if (!s) return el('li', { class: 'wait' }, el('span', { class: 'step-name' }, t(`run.step.${name}`)), el('span', { class: 'step-detail' }, t('run.waiting')));
    const bits = [];
    if (s.window) bits.push(t('run.window', { txs: s.window.maxTxs, cap: (Number(s.window.maxValueUqor) / 1e6).toLocaleString() }));
    if (s.signatureBytes) bits.push(t('run.sig', { bytes: s.signatureBytes.toLocaleString(), signer: t(`run.who.${s.signer}`) }));
    const link = s.step === 'window'
      ? el('a', { href: `${state?.explorer ?? 'https://explore.qore.network'}/tx/${s.tx}${state?.explorerQuery ?? ''}`, rel: 'noopener', target: '_blank' }, `${t('step.tx')} ${short(s.tx)}`)
      : el('a', { href: txUrl(s.tx), rel: 'noopener', target: '_blank' }, `${t('step.tx')} ${short(s.tx)}`);
    const amount = s.paidWei && s.paidWei !== '0' ? el('span', { class: 'amount' }, ' ' + t('step.paid', { amount: qor(s.paidWei) })) : null;
    return el('li', { class: s.paidWei && s.paidWei !== '0' ? 'paid' : '' }, el('span', { class: 'step-name' }, t(`run.step.${name}`)), amount,
      el('span', { class: 'step-detail' }, bits.join(' · ') + (bits.length ? ' · ' : ''), link));
  }));
  status.className = 'run-status' + (r.status === 'done' ? ' done' : r.status === 'failed' ? ' failed' : '');
  status.textContent = r.status === 'done' ? t('run.done', { id: r.jobId, n: r.steps.length })
    : r.status === 'failed' ? t('run.failed', { error: r.error ?? '' })
    : (note ?? t('run.running'));
  $('#run-btn').disabled = r.status === 'running';
}

async function pollRun(note) {
  clearTimeout(runTimer);
  try {
    const r = await fetch(`/api/run/${runId}`);
    if (r.ok) {
      const run = await r.json();
      renderRun(run, note);
      if (run.status === 'running') { runTimer = setTimeout(() => pollRun(note), 2000); return; }
      if (run.status === 'done') loadState();
    }
  } catch { runTimer = setTimeout(() => pollRun(note), 4000); }
}

async function startRun() {
  const btn = $('#run-btn');
  btn.disabled = true;
  $('#run-status').className = 'run-status';
  $('#run-status').textContent = t('run.running');
  try {
    const r = await fetch('/api/run', { method: 'POST' });
    const body = await r.json();
    if (!r.ok) {
      $('#run-status').className = 'run-status' + (body.code ? '' : ' failed');
      $('#run-status').textContent = body.code ? t(`run.pause.${body.code}`) : (body.error ?? String(r.status));
      btn.disabled = false;
      return;
    }
    runId = body.run.id;
    renderRun(body.run, body.joined ? t('run.joined') : undefined);
    pollRun(body.joined ? t('run.joined') : undefined);
  } catch (e) {
    $('#run-status').textContent = t('cheat.failed', { error: String(e.message || e) });
    btn.disabled = false;
  }
}

async function loadRun() {
  try {
    const r = await fetch('/api/run');
    const body = await r.json();
    if (!body.available) {
      $('#run-btn').disabled = true;
      $('#run-status').textContent = t('run.unavailable', { reason: body.reason ?? '' });
      return;
    }
    if (body.running) { runId = body.running; pollRun(t('run.joined')); }
    else if (body.recent?.[0]) renderRun(body.recent[0]);
  } catch {}
}


// ---------- Steal with the classical key ----------
const STEAL = ['bank-send', 'window-open', 'evm-refund', 'pq-key-replace'];
let lastSteal = null;

function renderSteal() {
  const p = state?.practice;
  $('#steal-lede').textContent = t('steal.lede', { job: p?.jobId ?? '?', dep: '0.1' });
  $('#steal-btn').disabled = !p;
  const r = lastSteal ?? state?.stealDrill ?? null;
  if (!r) return;
  $('#steal-attempts').replaceChildren(...STEAL.map((a) => {
    const x = r.attempts.find((y) => y.action === a);
    if (!x) return el('li', {}, el('b', {}, t(`steal.${a}`)));
    return el('li', {}, el('b', {}, t(`steal.${a}`)), el('span', { class: 'verdict' + (x.accepted ? ' ok' : '') }, x.accepted ? t('steal.accepted') : t('steal.refused')),
      x.accepted ? null : el('p', { class: 'why' }, t(`steal.${a}.why`)), el('small', { class: 'native' }, t('steal.native')), el('code', {}, x.answer));
  }));
  const st = $('#steal-status');
  st.className = 'run-status' + (r.unchanged ? ' done' : ' failed');
  st.textContent = r.unchanged
    ? t('steal.unchanged', { bal: (Number(r.after.balanceUqor) / 1e6).toLocaleString(), job: r.jobId, stage: t(`stage.${r.after.jobStage}`) })
    : t('steal.changed');
}

async function runSteal() {
  const btn = $('#steal-btn');
  btn.disabled = true;
  const st = $('#steal-status');
  st.className = 'run-status';
  st.textContent = t('steal.running');
  try {
    const r = await fetch('/api/steal', { method: 'POST' });
    const body = await r.json();
    if (!r.ok) { st.className = 'run-status failed'; st.textContent = body.error ?? String(r.status); return; }
    lastSteal = body;
    renderSteal();
  } catch (e) {
    st.textContent = t('steal.failed', { error: String(e.message || e) });
  } finally {
    btn.disabled = false;
  }
}


// ---------- Check every signature in the browser (@qorechain/pqc) ----------
const hexToBytes = (h) => { const s = h.slice(2); const b = new Uint8Array(s.length / 2); for (let i = 0; i < b.length; i++) b[i] = parseInt(s.substr(i * 2, 2), 16); return b; };
const STEP_LABEL = { Install: 'M1', Commission: 'M2', Production: 'M3' };

let verifyResult = null;

function renderVerify() {
  const v = verifyResult;
  if (!v) return;
  const st = $('#verify-status');
  if (v.error) { st.className = 'run-status failed'; st.textContent = t('verify.failed', { error: v.error }); return; }
  $('#verify-list').replaceChildren(...v.rows.map(({ x, valid, tampered }) => el('li', {},
    el('b', {}, t('verify.row', { job: x.jobId, step: STEP_LABEL[x.step], signer: t(`run.who.${x.signer}`) })),
    el('span', { class: 'verdict' + (valid ? ' ok' : '') }, valid ? t('verify.valid') : t('verify.invalid')),
    el('span', {}, ' · ' + t('verify.tampered', { r: tampered ? t('verify.accepted') : t('verify.rejected') }) + ' · '),
    el('a', { href: txUrl(x.tx), rel: 'noopener', target: '_blank' }, `${t('step.tx')} ${short(x.tx)}`))));
  st.className = 'run-status' + (v.ok === v.rows.length ? ' done' : ' failed');
  st.textContent = t('verify.summary', { ok: v.ok, n: v.rows.length, ms: v.ms });
}

async function runVerify() {
  const btn = $('#verify-btn');
  const st = $('#verify-status');
  btn.disabled = true;
  st.className = 'run-status';
  st.textContent = t('verify.running');
  try {
    const [{ mldsa87 }, r] = await Promise.all([import('/vendor/pqc.js'), fetch('/api/signatures')]);
    const body = await r.json();
    if (!r.ok) throw new Error(body.error ?? String(r.status));
    const t0 = performance.now();
    const rows = body.signatures.map((x) => {
      const pub = hexToBytes(x.publicKey), msg = hexToBytes(x.message), sig = hexToBytes(x.signature);
      const bad = sig.slice(); bad[100] ^= 1;
      return { x, valid: mldsa87.verify(pub, msg, sig), tampered: mldsa87.verify(pub, msg, bad) };
    });
    verifyResult = { rows, ok: rows.filter((r) => r.valid && !r.tampered).length, ms: Math.round(performance.now() - t0) };
  } catch (e) {
    verifyResult = { error: String(e.message || e) };
  } finally {
    renderVerify();
    btn.disabled = false;
  }
}

async function main() {
  site = await (await fetch('/site.json')).json();
  $('#code-link').href = site.contractSource;
  $('#repo-link').href = site.repo;
  $('#audit-link').href = site.audit;
  if (site.video) {
    const v = $('#video');
    v.src = site.video;
    v.addEventListener('loadedmetadata', () => { $('#video-section').hidden = false; });
  }
  $('#lang').addEventListener('click', () => loadLang(lang === 'en' ? 'ms' : 'en'));
  $('#run-btn').addEventListener('click', startRun);
  $('#steal-btn').addEventListener('click', runSteal);
  $('#verify-btn').addEventListener('click', runVerify);
  await loadLang(pickLang());
  await loadState();
  loadRun();
}

main();
