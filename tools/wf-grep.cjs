const fs = require('fs');
const file = process.argv[2];
const pattern = new RegExp(process.argv[3] || '.', 'g');
const j = JSON.parse(fs.readFileSync(file, 'utf8'));
const w = j.workflow || j;
const rows = [];
for (const n of w.nodes || []) {
  const p = n.parameters || {};
  const blobs = [];
  if (typeof p.jsCode === 'string') blobs.push(['jsCode', p.jsCode]);
  if (typeof p.functionCode === 'string') blobs.push(['functionCode', p.functionCode]);
  if (typeof p.code === 'string') blobs.push(['code', p.code]);
  if (typeof p.jsonBody === 'string') blobs.push(['jsonBody', p.jsonBody]);
  if (typeof p.query === 'string') blobs.push(['query', p.query]);
  for (const [k, s] of blobs) {
    const m = s.match(pattern);
    if (m) rows.push({ node: n.name, type: n.type, field: k, len: s.length, hits: m.length });
  }
}
console.log(JSON.stringify({ workflow: w.name, file, pattern: pattern.source, rows }, null, 2));
