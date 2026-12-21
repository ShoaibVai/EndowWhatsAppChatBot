const fs = require('fs');
const j = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const w = j.workflow || j;
for (const n of w.nodes) console.log(n.name + ' | ' + n.type);
console.log('\nCONNECTIONS');
for (const [src, v] of Object.entries(w.connections || {})) {
  const mains = v.main || [];
  mains.forEach((arr, i) => {
    if (!arr || !arr.length) return;
    console.log(src + (mains.length > 1 ? `[${i}]` : '') + ' -> ' + arr.map((x) => x.node).join(', '));
  });
}
