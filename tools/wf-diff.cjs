// Compares a freshly built workflow JSON against a live snapshot.
// Usage: node tools/wf-diff.cjs <built.json> <live.json>
// Exit code 0 when the builder reproduces the live graph.
const fs = require('fs');

const [builtPath, livePath] = process.argv.slice(2);
if (!builtPath || !livePath) {
  console.error('usage: node tools/wf-diff.cjs <built.json> <live.json>');
  process.exit(2);
}
const load = (p) => {
  const w = JSON.parse(fs.readFileSync(p, 'utf8'));
  return w.workflow || w;
};
const built = load(builtPath);
const live = load(livePath);

const out = [];
const say = (s) => out.push(s);
const stable = (v) =>
  JSON.stringify(v, (k, val) => (val && typeof val === 'object' && !Array.isArray(val)
    ? Object.keys(val).sort().reduce((a, kk) => { a[kk] = val[kk]; return a; }, {})
    : val));

let problems = 0;
const fail = (s) => { problems++; say('DIFF ' + s); };
const info = (s) => say('info ' + s);

say('# ' + (built.name || '?') + '  (' + builtPath.split(/[\\/]/).pop() + ' vs ' + livePath.split(/[\\/]/).pop() + ')');

// ---- nodes -----------------------------------------------------------------
const bn = new Map(built.nodes.map((n) => [n.name, n]));
const ln = new Map(live.nodes.map((n) => [n.name, n]));
for (const name of ln.keys()) if (!bn.has(name)) fail('node missing from build: ' + name);
for (const name of bn.keys()) if (!ln.has(name)) fail('node only in build: ' + name);
for (const [name, b] of bn) {
  const l = ln.get(name);
  if (!l) continue;
  if (b.type !== l.type) fail(name + ': type ' + b.type + ' != ' + l.type);
  if (Number(b.typeVersion) !== Number(l.typeVersion)) fail(name + ': typeVersion ' + b.typeVersion + ' != ' + l.typeVersion);
  if (stable(b.position) !== stable(l.position)) fail(name + ': position ' + JSON.stringify(b.position) + ' != ' + JSON.stringify(l.position));
  if (stable(b.parameters) !== stable(l.parameters)) {
    const bp = b.parameters || {};
    const lp = l.parameters || {};
    const pk = new Set([...Object.keys(bp), ...Object.keys(lp)]);
    const bad = [...pk].filter((k) => stable(bp[k]) !== stable(lp[k]));
    fail(name + ': parameters differ on [' + bad.join(', ') + ']' +
      bad.slice(0, 2).map((k) => '\n      build.' + k + '=' + String(stable(bp[k])).slice(0, 120) +
        '\n      live.' + k + '=' + String(stable(lp[k])).slice(0, 120)).join(''));
  }
  if (b.id !== l.id) info(name + ': id build=' + b.id + ' live=' + l.id);
}
say('nodes: build ' + built.nodes.length + ', live ' + live.nodes.length);

// ---- connections -----------------------------------------------------------
const bc = built.connections || {};
const lc = live.connections || {};
const cn = new Set([...Object.keys(bc), ...Object.keys(lc)]);
for (const name of cn) {
  const b = (bc[name] || {}).main || [];
  const l = (lc[name] || {}).main || [];
  if (stable(b) !== stable(l)) fail('connections from ' + name + ': build=' + JSON.stringify(b) + ' live=' + JSON.stringify(l));
}

// ---- settings (only the keys the builder controls) -------------------------
const bset = built.settings || {};
const lset = live.settings || {};
if (bset.saveDataSuccessExecution !== lset.saveDataSuccessExecution) {
  fail('settings.saveDataSuccessExecution build=' + bset.saveDataSuccessExecution + ' live=' + lset.saveDataSuccessExecution);
}
const extra = Object.keys(lset).filter((k) => !(k in bset));
if (extra.length) info('live-only settings keys (instance-managed): ' + extra.join(', '));
const only = Object.keys(bset).filter((k) => !(k in lset));
if (only.length) info('build-only settings keys: ' + only.join(', '));

console.log(out.join('\n'));
console.log(problems ? '\n' + problems + ' difference(s)' : '\nidentical graph');
process.exit(problems ? 1 : 0);
