const fs = require('fs');
const j = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const w = j.workflow || j;
const names = process.argv.slice(3);
for (const nm of names) {
  const n = w.nodes.find((x) => x.name === nm);
  const c = n.parameters.jsCode;
  console.log('===== ' + nm + ' tail (len ' + c.length + ') =====');
  console.log(c.slice(-4500));
}
