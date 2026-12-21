// ============================================================================
//  Static verifier for generated workflows.
//  Run: node tools/verify-workflows.mjs
// ============================================================================
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const WF_DIR = join(ROOT, 'n8n', 'workflows');
const TABLES = JSON.parse(readFileSync(join(ROOT, 'data', 'tables.json'), 'utf8'));
const TEMPLATES = JSON.parse(readFileSync(join(ROOT, 'data', 'templates.seed.json'), 'utf8'));

const errors = [];
const warnings = [];
const files = readdirSync(WF_DIR).filter((f) => f.endsWith('.json')).sort();
const allowedTypes = new Set([
  'n8n-nodes-base.webhook',
  'n8n-nodes-base.manualTrigger',
  'n8n-nodes-base.scheduleTrigger',
  'n8n-nodes-base.errorTrigger',
  'n8n-nodes-base.code',
  'n8n-nodes-base.if',
  'n8n-nodes-base.httpRequest',
  'n8n-nodes-base.dataTable',
  'n8n-nodes-base.wait',
  'n8n-nodes-base.respondToWebhook',
  'n8n-nodes-base.merge',
  'n8n-nodes-base.stickyNote'
]);
const webhookPaths = new Map();
const workflowNames = new Set();

function err(file, msg) { errors.push(`${file}: ${msg}`); }
function warn(file, msg) { warnings.push(`${file}: ${msg}`); }

function isExpr(v) { return typeof v === 'string' && v.startsWith('={{'); }

for (const file of files) {
  let wf;
  try { wf = JSON.parse(readFileSync(join(WF_DIR, file), 'utf8')); }
  catch (e) { err(file, 'invalid JSON: ' + e.message); continue; }

  if (!wf.name || !wf.name.startsWith('EG · ')) err(file, 'workflow name must start with "EG · "');
  if (workflowNames.has(wf.name)) err(file, 'duplicate workflow name ' + wf.name);
  workflowNames.add(wf.name);
  if (!Array.isArray(wf.nodes) || !wf.nodes.length) err(file, 'no nodes');
  if (!wf.connections || typeof wf.connections !== 'object') err(file, 'no connections');
  if (!wf.settings || wf.settings.executionOrder !== 'v1') err(file, 'settings.executionOrder must be v1');
  if (!Array.isArray(wf.tags)) warn(file, 'tags is not an array');
  if (wf.active === true) err(file, 'must import inactive');
  if (!wf.nodes.some((n) => n.type === 'n8n-nodes-base.stickyNote')) warn(file, 'no sticky note');
  if (wf.nodes.length > 85) warn(file, `${wf.nodes.length} nodes — consider splitting`);

  const names = new Set();
  for (const n of wf.nodes) {
    if (!n.name || !n.type || !n.typeVersion || !Array.isArray(n.position) || !n.id) err(file, 'node missing name/type/version/position/id');
    if (names.has(n.name)) err(file, 'duplicate node name ' + n.name);
    names.add(n.name);
    if (!allowedTypes.has(n.type)) err(file, `unexpected node type ${n.type} (${n.name})`);
    if (n.type === 'n8n-nodes-base.code') {
      const js = n.parameters && n.parameters.jsCode;
      if (!js || typeof js !== 'string') err(file, `Code node ${n.name} has no jsCode`);
      else if (!/\breturn\b/.test(js)) warn(file, `Code node ${n.name} has no return`);
    }
    if (n.type === 'n8n-nodes-base.webhook') {
      const p = n.parameters || {};
      if (!p.path) err(file, `webhook ${n.name} has no path`);
      if (webhookPaths.has(p.path)) err(file, `duplicate webhook path ${p.path}`);
      webhookPaths.set(p.path, file);
      if (!['onReceived', 'lastNode', 'responseNode'].includes(p.responseMode)) err(file, `webhook ${n.name} has unexpected responseMode`);
      if (!n.webhookId) err(file, `webhook ${n.name} has no webhookId`);
    }
    if (n.type === 'n8n-nodes-base.httpRequest') {
      const p = n.parameters || {};
      if (!p.url) err(file, `HTTP node ${n.name} has no URL`);
      if (typeof p.url === 'string' && p.url.includes('/webhook/eg-')) {
        const headers = (p.headerParameters && p.headerParameters.parameters) || [];
        if (!headers.some((h) => h.name === 'X-EG-Token')) err(file, `internal HTTP call ${n.name} is missing X-EG-Token`);
      }
    }
    if (n.type === 'n8n-nodes-base.dataTable') {
      const p = n.parameters || {};
      const isTableCreate = p.resource === 'table' && p.operation === 'create';
      if (!isTableCreate && (!p.dataTableId || p.dataTableId.mode !== 'name')) {
        err(file, `Data Table node ${n.name} must use mode: name`);
      } else if (!isTableCreate && !TABLES[p.dataTableId.value]) {
        err(file, `Data Table node ${n.name} references unknown table ${p.dataTableId.value}`);
      } else if (!isTableCreate) {
        const table = p.dataTableId.value;
        const cols = new Set((TABLES[table] || []).map((c) => c.name));
        const checkKeys = (obj, label) => {
          for (const k of Object.keys(obj || {})) {
            if (!cols.has(k)) err(file, `Data Table node ${n.name} ${label} references unknown column ${table}.${k}`);
          }
        };
        if (p.filters && Array.isArray(p.filters.conditions)) {
          for (const c of p.filters.conditions) {
            if (c.keyName && !cols.has(c.keyName)) err(file, `Data Table node ${n.name} filter uses unknown column ${table}.${c.keyName}`);
          }
        }
        if (p.columns && p.columns.value) checkKeys(p.columns.value, 'value');
        if (p.columns && Array.isArray(p.columns.schema)) {
          for (const s of p.columns.schema) if (s.id && !cols.has(s.id)) err(file, `Data Table node ${n.name} schema uses unknown column ${table}.${s.id}`);
        }
        if (p.resource === 'table' && p.operation === 'create') {
          if (!TABLES[p.tableName]) err(file, `table/create ${n.name} unknown table ${p.tableName}`);
          else {
            const expected = (TABLES[p.tableName] || []).map((c) => c.name + ':' + c.type).join(',');
            const actual = ((p.columns && p.columns.column) || []).map((c) => c.name + ':' + c.type).join(',');
            if (expected !== actual) err(file, `table/create ${n.name} columns do not match data/tables.json`);
          }
        }
      }
    }
    if (n.type === 'n8n-nodes-base.if') {
      const c = n.parameters && n.parameters.conditions;
      if (!c || !Array.isArray(c.conditions) || !c.conditions.length) err(file, `IF node ${n.name} has no conditions`);
    }
    if (n.type === 'n8n-nodes-base.scheduleTrigger') {
      const r = n.parameters && n.parameters.rule;
      if (!r || !Array.isArray(r.interval) || !r.interval.length) err(file, `schedule ${n.name} has no interval`);
    }
    const text = JSON.stringify(n.parameters || {});
    if (/edubot|edubot/i.test(text)) err(file, `node ${n.name} still mentions edubot`);
    if (/__EG_WF_|REPLACE_WITH_WORKFLOW_ID/.test(text)) err(file, `node ${n.name} has an unwired placeholder`);
  }

  for (const [from, groups] of Object.entries(wf.connections || {})) {
    if (!names.has(from)) err(file, `connection from unknown node ${from}`);
    for (const outputs of groups.main || []) {
      for (const c of outputs || []) {
        if (!names.has(c.node)) err(file, `connection to unknown node ${c.node}`);
      }
    }
  }

  // reachability from any trigger
  const triggers = wf.nodes.filter((n) => ['n8n-nodes-base.webhook', 'n8n-nodes-base.manualTrigger', 'n8n-nodes-base.scheduleTrigger', 'n8n-nodes-base.errorTrigger'].includes(n.type)).map((n) => n.name);
  if (!triggers.length) err(file, 'no trigger node');
  const seen = new Set();
  const queue = [...triggers];
  while (queue.length) {
    const n = queue.shift();
    if (seen.has(n)) continue;
    seen.add(n);
    const g = wf.connections[n] && wf.connections[n].main || [];
    for (const outputs of g) for (const c of outputs || []) queue.push(c.node);
  }
  for (const n of wf.nodes) {
    if (n.type === 'n8n-nodes-base.stickyNote') continue;
    if (!seen.has(n.name)) warn(file, `node ${n.name} is not reachable from a trigger`);
  }
}

// template counts
const counts = {};
for (const t of TEMPLATES) {
  if (['field_prompt', 'question_prompt', 'affirmation'].indexOf(t.category) > -1) continue;
  counts[t.category] = (counts[t.category] || 0) + 1;
}
for (const [cat, n] of Object.entries(counts)) {
  if (cat === 'followup') {
    if (n < 10) errors.push(`templates: ${cat} has ${n} variations, expected at least 10`);
  } else if (n !== 10) {
    errors.push(`templates: ${cat} has ${n} variations, expected 10`);
  }
}

const promptCounts = {};
const affirmationCounts = {};
for (const t of TEMPLATES) {
  if (t.category === 'question_prompt') {
    const key = `${t.prompt_key}/${t.language}`;
    promptCounts[key] = (promptCounts[key] || 0) + 1;
    if (!t.prompt_key) errors.push(`templates: ${t.template_id} missing prompt_key`);
  }
  if (t.category === 'affirmation') affirmationCounts[t.language] = (affirmationCounts[t.language] || 0) + 1;
}
for (const [key, n] of Object.entries(promptCounts)) if (n !== 5) errors.push(`templates: question prompt ${key} has ${n}, expected 5`);
for (const lang of ['en', 'bn', 'banglish']) if ((affirmationCounts[lang] || 0) < 8) errors.push(`templates: ${lang} has ${affirmationCounts[lang] || 0} affirmations, expected at least 8`);
for (const t of TEMPLATES) {
  if (!t.template_id || !t.category || !t.language) errors.push('templates: row missing id/category/language');
  if (t.category !== 'field_prompt' && !['en', 'bn', 'banglish'].includes(t.language)) errors.push(`templates: ${t.template_id} bad language ${t.language}`);
}

console.log(`Checked ${files.length} workflows, ${TEMPLATES.length} templates.`);
if (warnings.length) {
  console.log(`\nWarnings (${warnings.length}):`);
  for (const w of warnings) console.log('  ! ' + w);
}
if (errors.length) {
  console.error(`\nErrors (${errors.length}):`);
  for (const e of errors) console.error('  x ' + e);
  process.exit(1);
}
console.log('\nAll workflow checks passed.');
