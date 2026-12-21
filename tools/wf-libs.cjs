const fs = require('fs');
const wf = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const g = wf.workflow || wf;
for (const n of g.nodes) {
  const code = n.parameters && n.parameters.jsCode;
  if (typeof code !== 'string') continue;
  const markers = [...code.matchAll(/\/\/ ===== (lib\/[^\s]+) =====/g)].map((m) => m[1]);
  if (markers.length) console.log(n.name + ' :: ' + markers.join(', '));
}
