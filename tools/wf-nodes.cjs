const fs = require('fs');
const j = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const w = j.workflow || j;
console.log('WORKFLOW', w.name, w.id, 'active=' + w.active, 'version=' + (w.versionName || w.versionId));
console.log('settings', JSON.stringify(w.settings));
for (const n of w.nodes || []) {
  const p = n.parameters || {};
  const bits = [];
  for (const k of Object.keys(p)) {
    if (typeof p[k] === 'string' && p[k].length > 200) bits.push(k + ':' + p[k].length);
  }
  if (bits.length) console.log(' -', n.name, '|', n.type, '|', bits.join(', '));
}
console.log('connections:', Object.keys(w.connections || {}).length);
