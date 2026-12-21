const fs = require('fs');
const j = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const w = j.workflow || j;
const names = process.argv.slice(3);
for (const nm of names) {
  const n = w.nodes.find((x) => x.name === nm);
  const c = n.parameters.jsCode;
  const marker = 'const init = $(';
  const i = c.lastIndexOf(marker);
  console.log('===== ' + nm + ' epilogue (len ' + c.length + ', from ' + i + ') =====');
  console.log(i >= 0 ? c.slice(i) : c.slice(-3000));
}
