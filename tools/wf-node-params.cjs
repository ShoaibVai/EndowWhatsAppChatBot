const fs = require('fs');
const j = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const w = j.workflow || j;
const names = process.argv.slice(3);
for (const n of w.nodes) {
  if (names.length && names.indexOf(n.name) < 0) continue;
  if (n.type === 'n8n-nodes-base.code') continue;
  console.log('===== ' + n.name + ' [' + n.type + ']');
  console.log(JSON.stringify(n.parameters, null, 2).slice(0, 3000));
}
