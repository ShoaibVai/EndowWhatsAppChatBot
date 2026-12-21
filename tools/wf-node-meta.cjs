const fs = require('fs');
const wf = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const g = wf.workflow || wf;
const want = process.argv.slice(3);
for (const n of g.nodes) {
  if (want.length && want.indexOf(n.name) < 0) continue;
  console.log(n.name + ' | type=' + n.type + ' typeVersion=' + n.typeVersion + ' position=' + JSON.stringify(n.position || null) + ' disabled=' + (n.disabled || false));
}
