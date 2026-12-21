const fs = require('fs');
const file = process.argv[2];
const nodeName = process.argv[3];
const re = new RegExp(process.argv[4], 'g');
const before = Number(process.argv[5] || 400);
const after = Number(process.argv[6] || 1200);
const j = JSON.parse(fs.readFileSync(file, 'utf8'));
const w = j.workflow || j;
const n = (w.nodes || []).find((x) => x.name === nodeName);
if (!n) throw new Error('node not found');
const code = n.parameters.jsCode;
let m;
let i = 0;
while ((m = re.exec(code))) {
  console.log(`\n===== match ${++i} @${m.index} =====`);
  console.log(code.slice(Math.max(0, m.index - before), m.index + after));
}
