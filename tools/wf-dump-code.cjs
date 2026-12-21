const fs = require('fs');
const j = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const w = j.workflow || j;
for (const n of w.nodes) {
  if (n.type === 'n8n-nodes-base.webhook') {
    console.log('===== WEBHOOK ' + n.name + ' =====');
    console.log(JSON.stringify({ path: n.parameters.path, httpMethod: n.parameters.httpMethod, webhookId: n.webhookId }, null, 2));
  }
  if (n.type === 'n8n-nodes-base.code') {
    console.log('===== CODE ' + n.name + ' (' + (n.parameters.jsCode || '').length + ') =====');
    console.log((n.parameters.jsCode || '').slice(0, 4000));
  }
}
