const fs = require('fs');
const wf = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const g = wf.workflow || wf;
function walk(o, depth, path) {
  if (!o || typeof o !== 'object') return;
  if (Array.isArray(o)) { o.forEach((v, i) => walk(v, depth, path + '[' + i + ']')); return; }
  if (typeof o.name === 'string' && typeof o.type === 'string' && o.parameters !== undefined) {
    console.log(path + ' :: ' + o.name + ' | ' + o.type);
  }
  for (const k of Object.keys(o)) walk(o[k], depth + 1, path + '.' + k);
}
console.log('top keys:', Object.keys(g));
console.log('nodes isArray:', Array.isArray(g.nodes), 'len:', (g.nodes || []).length);
walk(g.nodes, 0, 'nodes');
console.log('--- connections keys:', Object.keys(g.connections || {}));
