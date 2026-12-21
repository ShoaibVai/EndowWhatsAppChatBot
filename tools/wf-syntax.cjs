const fs = require('fs');
const file = process.argv[2];
const wf = JSON.parse(fs.readFileSync(file, 'utf8'));
const g = wf.workflow || wf;
let bad = 0;
for (const n of g.nodes) {
  const code = n.parameters && n.parameters.jsCode;
  if (typeof code !== 'string') continue;
  try {
    // Parse only: the body is a script, `return` is legal inside a Function body.
    new Function(code);
  } catch (e) {
    bad += 1;
    console.log('SYNTAX ERROR in ' + n.name + ': ' + e.message);
  }
}
console.log(bad ? bad + ' node(s) failed' : 'all code nodes parse');
