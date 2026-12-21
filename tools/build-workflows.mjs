// ============================================================================
//  Endow Global Education — n8n workflow generator
//
//  n8n JSON is strict and instance-specific IDs are a trap. This builder:
//   · references every Data Table BY NAME (portable across instances)
//   · calls sub-workflows through secret-protected internal webhooks
//     (no Execute Workflow IDs to rewire after import)
//   · injects lib/*.cjs into Code nodes from one tested source
//   · embeds seed JSON so setup is self-contained
//
//  Run: node tools/build-workflows.mjs
// ============================================================================
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync, existsSync, unlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = argValue('out', join(ROOT, 'n8n', 'workflows'));
const read = (p) => readFileSync(join(ROOT, p), 'utf8');
const json = (p) => JSON.parse(read(p));

// EG 02 paused-branch body. Kept in its own file so the ~2.7KB of extraction
// regexes stays readable and is not re-escaped inside a template literal.
const PAUSED_HANDLE_BODY = read('tools/fragments/eg02-paused-handle.js');

// --- build targets ---------------------------------------------------------
//   node tools/build-workflows.mjs                      inlined libs, Data Tables
//   node tools/build-workflows.mjs --storage=postgres   + SQL schema for the
//                                                       normalized mirror
//   node tools/build-workflows.mjs --external-libs      require('/opt/eg-lib/*')
function argValue(name, fallback) {
  const eq = process.argv.find((a) => a.startsWith('--' + name + '='));
  if (eq) return eq.split('=').slice(1).join('=');
  const i = process.argv.indexOf('--' + name);
  if (i > -1 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--')) return process.argv[i + 1];
  return fallback;
}
const STORAGE = String(argValue('storage', 'data-table')).toLowerCase();
const EXTERNAL_LIBS = process.argv.includes('--external-libs');
const LIB_DIR = argValue('lib-dir', '/opt/eg-lib');

const TABLES = json('data/tables.json');
const SEED_TEMPLATES = json('data/templates.seed.json');
const SEED_PROGRAMS = json('data/programs.seed.json');
const SEED_COUNSELORS = json('data/counselors.seed.json');

const AGENCY = 'Endow Global Education';
const TAGS = ['endow', 'korea', 'admissions'];

// ---------------------------------------------------------------------------
// shared library injection
// ---------------------------------------------------------------------------
const MODULE_DEPS = {
  util: ['util'],
  profile: ['util', 'profile'],
  kb: ['util', 'kb'],
  eligibility: ['util', 'profile', 'eligibility'],
  matcher: ['util', 'matcher'],
  assignment: ['util', 'assignment'],
  spam: ['util', 'spam'],
  templates: ['util', 'templates'],
  contracts: ['util', 'profile', 'spam', 'contracts'],
  state: ['util', 'profile', 'state'],
  leadstate: ['util', 'profile', 'kb', 'leadstate'],
  voice: ['util', 'profile', 'kb', 'leadstate', 'greeting', 'voice'],
  outbound: ['util', 'profile', 'kb', 'leadstate', 'greeting', 'voice', 'outbound'],
  notify: ['util', 'notify'],
  calls: ['util', 'calls'],
  greeting: ['util', 'greeting'],
  leadforward: ['util', 'leadforward'],
  sheetsync: ['sheetsync'],
  engine: ['util', 'profile', 'kb', 'leadstate', 'greeting', 'voice', 'outbound', 'state', 'engine']
};

const MODULE_CACHE = {};
function moduleSource(name) {
  if (!MODULE_CACHE[name]) MODULE_CACHE[name] = read(`lib/${name}.cjs`);
  return MODULE_CACHE[name];
}

function inject(mods) {
  const ordered = [];
  for (const m of mods || []) {
    for (const dep of MODULE_DEPS[m] || [m]) {
      if (ordered.indexOf(dep) < 0) ordered.push(dep);
    }
  }
  if (EXTERNAL_LIBS) {
    // The deployed image bakes lib/*.cjs into LIB_DIR. Each file is an IIFE
    // that attaches to globalThis.EG, so requiring them once per Code node is
    // enough. Requires NODE_FUNCTION_ALLOW_EXTERNAL to include the directory.
    return ordered.map((m) => `require(${JSON.stringify(LIB_DIR + '/' + m + '.cjs')});`).join('\n') + '\nconst EG = globalThis.EG || (globalThis.EG = {});\n';
  }
  return ordered.map((m) => `// ===== lib/${m}.cjs =====\n${moduleSource(m)}`).join('\n') + '\n';
}

// ---------------------------------------------------------------------------
// node helpers
// ---------------------------------------------------------------------------
// Deterministic ids: a rebuild must not rewrite every node id, so the diff of
// the generated JSON stays reviewable. Same node ⇒ same UUID, forever.
function stableUuid(key) {
  const h = createHash('sha1').update(String(key)).digest('hex');
  const variant = ((parseInt(h.slice(16, 17), 16) & 0x3) | 0x8).toString(16);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${variant}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

const N = (name, type, typeVersion, position, parameters, extra = {}) => ({
  parameters,
  id: stableUuid(name + '|' + type + '|' + position.join(',')),
  name,
  type,
  typeVersion,
  position,
  ...extra
});

const code = (name, pos, mods, js, extra = {}) =>
  N(name, 'n8n-nodes-base.code', 2, pos, { mode: 'runOnceForAllItems', jsCode: inject(mods) + js }, extra);

const sticky = (pos, content, width = 560, height = 420, color = 4) =>
  N('Notes', 'n8n-nodes-base.stickyNote', 1, pos, { content, width, height, color });

// A named board, so several colour-coded sticky notes can share one workflow.
const board = (name, pos, content, width, height, color) =>
  N(name, 'n8n-nodes-base.stickyNote', 1, pos, { content, width, height, color });

const EQ = { type: 'string', operation: 'equals' };
const NEQ = { type: 'string', operation: 'notEquals' };
const NOT_EMPTY = { type: 'string', operation: 'notEmpty', singleValue: true };
const EMPTY = { type: 'string', operation: 'empty', singleValue: true };
const TRUE = { type: 'boolean', operation: 'true', singleValue: true };
const FALSE = { type: 'boolean', operation: 'false', singleValue: true };
const GT = { type: 'number', operation: 'gt' };
const GTE = { type: 'number', operation: 'gte' };
const LT = { type: 'number', operation: 'lt' };

const ifNode = (name, pos, leftValue, operator, rightValue = '', extra = {}) => {
  // conditionId lets a node seeded by hand keep a stable condition id instead
  // of deriving one from the expression.
  const { conditionId, ...nodeExtra } = extra;
  return N(name, 'n8n-nodes-base.if', 2.2, pos, {
    conditions: {
      options: { caseSensitive: true, leftValue: '', typeValidation: 'loose', version: 2 },
      conditions: [{ id: conditionId || stableUuid(name + '|condition|' + leftValue), leftValue, rightValue, operator }],
      combinator: 'and'
    },
    options: {}
  }, nodeExtra);
};

const http = (name, pos, opts) => {
  const {
    url, method = 'POST', headers, bodyExpression, timeout = 20000,
    ignoreErrors = false, maxTries = 0, waitBetweenTries = 1000, id
  } = opts;
  const parameters = {
    method,
    url,
    authentication: 'none',
    options: { timeout }
  };
  if (headers) {
    parameters.sendHeaders = true;
    parameters.headerParameters = {
      parameters: Object.entries(headers).map(([n, v]) => ({ name: n, value: v }))
    };
  }
  if (bodyExpression !== undefined) {
    parameters.sendBody = true;
    parameters.specifyBody = 'json';
    parameters.jsonBody = bodyExpression;
  }
  const extra = {};
  if (ignoreErrors) extra.continueOnFail = true;
  if (maxTries > 0) {
    extra.retryOnFail = true;
    extra.maxTries = maxTries;
    extra.waitBetweenTries = waitBetweenTries;
  }
  if (id) extra.id = id;
  return N(name, 'n8n-nodes-base.httpRequest', 4.2, pos, parameters, extra);
};

const webhook = (name, pos, path, responseMode, id) =>
  N(name, 'n8n-nodes-base.webhook', 2, pos, {
    httpMethod: 'POST',
    path,
    responseMode,
    options: {}
  }, { webhookId: id });

// Respond to Webhook. Used only when the webhook's responseMode is
// `responseNode`. The execution keeps running after the response is sent.
const respond = (name, pos, code, body) =>
  N(name, 'n8n-nodes-base.respondToWebhook', 1.1, pos, {
    respondWith: 'json',
    responseBody: body,
    options: { responseCode: code }
  });

const mergeNode = (name, pos, inputs) =>
  N(name, 'n8n-nodes-base.merge', 3, pos, {
    numberInputs: inputs,
    mode: 'append'
  });

const rl = (table) => ({ __rl: true, mode: 'name', value: table });

function schemaFor(table, keys) {
  const cols = TABLES[table] || [];
  const use = keys ? cols.filter((c) => keys.indexOf(c.name) > -1) : cols;
  return use.map((c) => ({
    id: c.name,
    displayName: c.name,
    required: false,
    defaultMatch: false,
    display: true,
    type: c.type,
    canBeUsedToMatch: true
  }));
}

function mapTableCols(table, exprPrefix) {
  const out = {};
  for (const c of TABLES[table] || []) {
    out[c.name] = `={{ ${exprPrefix}.${c.name} }}`;
  }
  return out;
}

const dtGet = (name, pos, table, conditions, opts = {}) => {
  // A caller that passes a limit means it: emit returnAll:false with that
  // limit. Before this, `{ returnAll: true, limit: 10 }` silently returned
  // every matching row because returnAll wins in the node.
  const limited = opts.limit !== undefined && opts.limit !== null;
  const parameters = {
    resource: 'row',
    operation: 'get',
    dataTableId: rl(table),
    matchType: 'allConditions',
    filters: { conditions },
    returnAll: limited ? false : opts.returnAll !== false,
    options: {}
  };
  if (limited) parameters.limit = opts.limit;
  else if (opts.returnAll === false) parameters.limit = 50;
  if (opts.orderBy) {
    parameters.orderBy = true;
    parameters.orderByColumn = opts.orderBy[0];
    parameters.orderByDirection = opts.orderBy[1] || 'ASC';
  }
  return N(name, 'n8n-nodes-base.dataTable', 1.1, pos, parameters, Object.assign({ alwaysOutputData: opts.alwaysOutputData !== false }, opts.extra || {}));
};

const dtInsert = (name, pos, table, cols, extra = {}) => {
  const columns = cols
    ? { mappingMode: 'defineBelow', value: cols, schema: schemaFor(table, Object.keys(cols)) }
    : { mappingMode: 'autoMapInputData', value: null, schema: schemaFor(table) };
  return N(name, 'n8n-nodes-base.dataTable', 1.1, pos, {
    resource: 'row',
    operation: 'insert',
    dataTableId: rl(table),
    columns,
    options: { optimizeBulk: false }
  }, extra);
};

const dtUpdate = (name, pos, table, conditions, cols, extra = {}) =>
  N(name, 'n8n-nodes-base.dataTable', 1.1, pos, {
    resource: 'row',
    operation: 'update',
    dataTableId: rl(table),
    matchType: 'allConditions',
    filters: { conditions },
    columns: {
      mappingMode: 'defineBelow',
      value: cols,
      schema: schemaFor(table, Object.keys(cols))
    },
    options: {}
  }, Object.assign({ alwaysOutputData: true }, extra));

const dtUpsert = (name, pos, table, conditions, cols, extra = {}) => {
  const columns = cols
    ? { mappingMode: 'defineBelow', value: cols, schema: schemaFor(table, Object.keys(cols)) }
    : { mappingMode: 'autoMapInputData', value: null, schema: schemaFor(table) };
  return N(name, 'n8n-nodes-base.dataTable', 1.1, pos, {
    resource: 'row',
    operation: 'upsert',
    dataTableId: rl(table),
    matchType: 'allConditions',
    filters: { conditions },
    columns,
    options: {}
  }, extra);
};

const dtNotExists = (name, pos, table, conditions) =>
  N(name, 'n8n-nodes-base.dataTable', 1.1, pos, {
    resource: 'row',
    operation: 'rowNotExists',
    dataTableId: rl(table),
    matchType: 'allConditions',
    filters: { conditions },
    options: {}
  });

const dtDelete = (name, pos, table, conditions) =>
  N(name, 'n8n-nodes-base.dataTable', 1.1, pos, {
    resource: 'row',
    operation: 'deleteRows',
    dataTableId: rl(table),
    matchType: 'allConditions',
    filters: { conditions },
    options: {}
  }, { alwaysOutputData: true });

const dtCreateTable = (name, pos, table) =>
  N(name, 'n8n-nodes-base.dataTable', 1.1, pos, {
    resource: 'table',
    operation: 'create',
    tableName: table,
    columns: { column: (TABLES[table] || []).map((c) => ({ name: c.name, type: c.type })) },
    options: { createIfNotExists: true }
  });

const manualTrigger = (name, pos) =>
  N(name, 'n8n-nodes-base.manualTrigger', 1, pos, {});

const scheduleTrigger = (name, pos, every) =>
  N(name, 'n8n-nodes-base.scheduleTrigger', 1.2, pos, {
    rule: { interval: [{ field: 'minutes', minutesInterval: every }] }
  });

const cronTrigger = (name, pos, expression) =>
  N(name, 'n8n-nodes-base.scheduleTrigger', 1.2, pos, {
    rule: { interval: [{ field: 'cron', expression }] }
  });

const errorTrigger = (name, pos) =>
  N(name, 'n8n-nodes-base.errorTrigger', 1, pos, {});

const waitNode = (name, pos, amount) =>
  N(name, 'n8n-nodes-base.wait', 1.1, pos, { amount, unit: 'seconds' }, { webhookId: stableUuid(name + '|wait') });

const buildConnections = (pairs) => {
  const c = {};
  for (const [from, to, out = 0, inIndex = 0] of pairs) {
    c[from] ??= { main: [] };
    while (c[from].main.length <= out) c[from].main.push([]);
    c[from].main[out].push({ node: to, type: 'main', index: inIndex });
  }
  return c;
};

// Successful executions are not stored: their data holds the conversation
// text (and student PII) as n8n node payloads. Failed and manual executions
// are still saved for triage. Flip a workflow's entry here only for a
// temporary debugging window, never as the standing configuration.
const SAVE_ALL_EXECUTIONS = new Set([]);

const workflow = (name, nodes, pairs, settings = {}) => ({
  name,
  nodes,
  connections: buildConnections(pairs),
  active: false,
  settings: Object.assign({
    executionOrder: 'v1',
    timezone: 'Asia/Dhaka',
    saveDataSuccessExecution: SAVE_ALL_EXECUTIONS.has(name) ? 'all' : 'none',
    saveExecutionProgress: false,
    saveManualExecutions: true
  }, settings),
  pinData: {},
  meta: { instanceId: 'endow-kr' },
  tags: []
});
// ---------------------------------------------------------------------------
// small code snippets reused by builders
// ---------------------------------------------------------------------------
const UNWRAP = `function unwrap(v) {
  if (Array.isArray(v)) return v.length ? v[0] : {};
  if (v && v.body !== undefined) return v.body;
  return v || {};
}
function nodeJson(name) {
  try { return $('' + name).first().json; } catch (e) { return null; }
}
`;

const SECRET_CHECK = `function authorized() {
  const expected = String($env.WEBHOOK_SHARED_SECRET || '');
  const h = $json.headers || {};
  const got = String(h['x-eg-token'] || h['X-EG-Token'] || '');
  return expected.length > 0 && EG.util.safeEqual(got, expected);
}
`;

// ===========================================================================
//  EG · 00 Setup
// ===========================================================================
function buildSetup() {
  const tables = Object.keys(TABLES);
  const nodes = [
    sticky([40, 20], `## EG · 00 Setup — run once, then never again

This workflow is **idempotent**:

1. Creates the ten Data Tables if they do not exist
   (\`createIfNotExists\` is on).
2. Inserts seed programmes, sample counselors and message templates
   **only when their primary key is missing**.
3. Inserts the internal \`__assignment_lock__\` row.
4. Does **not** insert any university requirement. Requirements are derived
   from the employees' university sheet by **EG · 11 Sheet Sync** (daily).
   The sample file is inactive on purpose.

### After running

* Open \`eg_counselors\` and replace/deactivate \`CNS-SAMPLE-1\`.
* Import official rows into \`eg_requirements\`.
* Edit message wording in \`eg_templates\`; re-running setup will not overwrite it.
* This workflow is manual. Do not activate it.`, 620, 520),
    manualTrigger('Run Setup', [40, 580]),
    webhook('Setup Webhook', [40, 760], 'eg-setup', 'lastNode', 'eg-setup'),
    code('Setup Auth', [280, 760], ['util'], `const expected = String($env.WEBHOOK_SHARED_SECRET || '');
const internal = String($env.EG_INTERNAL_TOKEN || '');
const h = $json.headers || {};
const got = String(h['x-eg-token'] || h['X-EG-Token'] || '');
const authorized = (expected.length > 0 && EG.util.safeEqual(got, expected))
  || (internal.length > 0 && EG.util.safeEqual(got, internal));
if (!authorized) return [{ json: { ok: false, error: 'unauthorized' } }];
return [{ json: { ok: true } }];`)
  ];

  const pairs = [
    ['Run Setup', 'Create eg_students'],
    ['Setup Webhook', 'Setup Auth'],
    ['Setup Auth', 'Create eg_students']
  ];
  tables.forEach((table, i) => {
    const name = `Create ${table}`;
    nodes.push(dtCreateTable(name, [280 + i * 230, 580], table));
    if (i > 0) pairs.push([`Create ${tables[i - 1]}`, name]);
  });

  const last = `Create ${tables[tables.length - 1]}`;

  // programmes
  nodes.push(code('Programme Rows', [280, 820], [], `const rows = ${JSON.stringify(SEED_PROGRAMS)}.map((p) => Object.assign({}, p, {
  intakes: JSON.stringify(p.intakes || []),
  required_documents: JSON.stringify(p.required_documents || []),
  updated_at: new Date().toISOString()
}));
return rows.map((json) => ({ json }));`));
  nodes.push(dtNotExists('Programmes Missing', [520, 820], 'eg_programs', [
    { keyName: 'program_id', condition: 'eq', keyValue: '={{ $json.program_id }}' }
  ]));
  nodes.push(dtInsert('Insert Programmes', [760, 820], 'eg_programs'));
  pairs.push([last, 'Programme Rows']);
  pairs.push(['Programme Rows', 'Programmes Missing']);
  pairs.push(['Programmes Missing', 'Insert Programmes']);

  // counselors
  nodes.push(code('Counselor Rows', [280, 1020], [], `const now = new Date().toISOString();
const rows = ${JSON.stringify(SEED_COUNSELORS)}.map((c) => Object.assign({}, c, {
  programs: JSON.stringify(c.programs || []),
  languages: JSON.stringify(c.languages || []),
  created_at: now,
  updated_at: now,
  version: 0
}));
return rows.map((json) => ({ json }));`));
  nodes.push(dtNotExists('Counselors Missing', [520, 1020], 'eg_counselors', [
    { keyName: 'counselor_id', condition: 'eq', keyValue: '={{ $json.counselor_id }}' }
  ]));
  nodes.push(dtInsert('Insert Counselors', [760, 1020], 'eg_counselors'));
  pairs.push([last, 'Counselor Rows']);
  pairs.push(['Counselor Rows', 'Counselors Missing']);
  pairs.push(['Counselors Missing', 'Insert Counselors']);

  // templates (includes field prompts)
  nodes.push(code('Template Rows', [280, 1220], [], `const now = new Date().toISOString();
const rows = ${JSON.stringify(SEED_TEMPLATES)}.map((t) => Object.assign({}, t, { updated_at: now }));
return rows.map((json) => ({ json }));`));
  nodes.push(dtNotExists('Templates Missing', [520, 1220], 'eg_templates', [
    { keyName: 'template_id', condition: 'eq', keyValue: '={{ $json.template_id }}' }
  ]));
  nodes.push(dtInsert('Insert Templates', [760, 1220], 'eg_templates'));
  pairs.push([last, 'Template Rows']);
  pairs.push(['Template Rows', 'Templates Missing']);
  pairs.push(['Templates Missing', 'Insert Templates']);

  // assignment lock row
  nodes.push(code('Lock Row', [280, 1420], ['state'], `const conv = EG.state.defaultConversation('__assignment_lock__');
conv.student_id = '__system__';
conv.state = 'lock';
conv.ai_paused = false;
return [{ json: EG.state.serializeConversation(conv) }];`));
  nodes.push(dtNotExists('Lock Missing', [520, 1420], 'eg_conversations', [
    { keyName: 'conversation_id', condition: 'eq', keyValue: '={{ $json.conversation_id }}' }
  ]));
  nodes.push(dtInsert('Insert Lock', [760, 1420], 'eg_conversations'));
  pairs.push([last, 'Lock Row']);
  pairs.push(['Lock Row', 'Lock Missing']);
  pairs.push(['Lock Missing', 'Insert Lock']);

  return workflow('EG · 00 Setup', nodes, pairs);
}

// ===========================================================================
//  EG · 01 Inbound
// ===========================================================================
function buildInbound() {
  const nodes = [
    sticky([40, 20], `## EG · 01 Inbound — must stay ACTIVE

WAHA posts here. The Webhook node answers **200 immediately**
(\`responseMode: onReceived\`), then the rest of this execution runs.

* Dedupe reads \`eg_messages\` by WAHA message id.
* \`message.any\` + \`fromMe\` + \`source != api\` = a human replied from the
  phone. The conversation is paused and the AI goes quiet.
* User messages are handed to \`EG · 02 Orchestrator\` through an internal
  webhook protected by \`X-EG-Token\`.
* \`call.received\` is never answered: WAHA rejects the call and the caller
  gets a bilingual "please write here / contact your counselor" message.
* Presence (\`sendSeen\`, \`startTyping\`) is cosmetic; failure never blocks.

Set the same secret in WAHA's custom header and in \`WEBHOOK_SHARED_SECRET\`.`),
    webhook('Inbound Webhook', [40, 560], 'eg-inbound', 'onReceived', 'eg-inbound'),
    code('Init', [280, 560], ['calls'], `const expected = String($env.WEBHOOK_SHARED_SECRET || '');
const h = $json.headers || {};
const got = String(h['x-eg-token'] || h['X-EG-Token'] || '');
if (!(expected.length > 0 && EG.util.safeEqual(got, expected))) {
  return [{ json: { kind: 'rejected', authorized: false, ok: false, reason: 'unauthorized' } }];
}

const b = $json.body || {};
const event = String(b.event || '');
const p = b.payload || {};
const fromMe = p.fromMe === true;
const source = String(p.source || '');
const isGroup = /@g\\.us|@newsletter/i.test(String(p.from || p.to || ''));
let ts = Number(p.timestamp || 0);
if (!Number.isFinite(ts) || ts <= 0) ts = Date.now();
else if (ts < 1e12) ts = ts * 1000;
const chatId = String((fromMe ? (p.to || p.from) : p.from) || '');
const text = String(p.body || '').trim();
const waId = String(p.id || '');
const media = p.media || {};
const mediaUrl = String(media.url || p.mediaUrl || '');
const mimetype = String(media.mimetype || p.mimetype || '');

if (event === 'call.received') {
  // Calls are never answered: reject immediately and reply with the policy.
  const call = EG.calls.parseCall(p, Date.now());
  if (!call.callId || !call.from || call.isGroup) return [];
  return [{ json: Object.assign({ kind: 'call' }, call) }];
}
if (event === 'message.any') {
  if (fromMe && source !== 'api' && chatId) return [{ json: { kind: 'takeover', chatId, text, waId, ts, source } }];
  return [];
}
if (event === 'message') {
  if (fromMe || isGroup || !chatId) return [];
  const hasMedia = p.hasMedia === true || !!mediaUrl || !!mimetype;
  if (hasMedia || !text) return [{ json: { kind: 'media', chatId, text, waId, ts, mediaUrl, mimetype } }];
  return [{ json: { kind: 'user', chatId, text, bodyHash: EG.util.hash(text), waId, ts } }];
}
if (event === 'session.status') {
  const status = String(p.status || '');
  // SCAN_QR_CODE / STARTING repeat every few seconds. Only actionable
  // transitions are logged; the WAHA dashboard shows the live session state.
  if (['FAILED', 'STOPPED', 'WORKING'].indexOf(status) < 0) return [];
  return [{ json: { kind: 'session', chatId: '', text: '', waId: '', ts, status } }];
}
return [];`),
    ifNode('IF User', [520, 220], '={{ $json.kind }}', EQ, 'user'),
    ifNode('IF Rejected', [520, 20], '={{ $json.kind }}', EQ, 'rejected'),
    code('Log Rejected', [760, 20], [], `const r = $json || {};
console.warn('[eg-inbound] rejected webhook: ' + String(r.reason || 'unknown'));
return [{ json: { ok: false, status: 'rejected', reason: String(r.reason || 'unknown') } }];`),
    ifNode('IF Takeover', [520, 420], '={{ $json.kind }}', EQ, 'takeover'),
    ifNode('IF Session', [520, 620], '={{ $json.kind }}', EQ, 'session'),
    ifNode('IF Media', [520, 820], '={{ $json.kind }}', EQ, 'media'),

    // --- user -------------------------------------------------------------
    // Persist-first: the message row exists before any model or reply runs, so
    // a crash can never lose a customer message. A 3.5 s burst window then
    // folds consecutive messages from the same chat into one reply.
    dtGet('Get Existing Message', [760, 220], 'eg_messages', [
      { keyName: 'message_id', condition: 'eq', keyValue: '={{ $json.waId }}' }
    ], { returnAll: false, limit: 1 }),
    ifNode('IF Already Handled', [1000, 220], "={{ $json.status === 'processed' || $json.status === 'received' }}", TRUE),
    dtUpsert('Persist Inbound', [1240, 260], 'eg_messages', [
      { keyName: 'message_id', condition: 'eq', keyValue: '={{ $(\"Init\").first().json.waId }}' }
    ], {
      message_id: '={{ $("Init").first().json.waId }}',
      conversation_id: '={{ $("Init").first().json.chatId }}',
      student_id: '={{ $("Init").first().json.chatId }}',
      direction: 'in',
      kind: 'text',
      body: '={{ $("Init").first().json.text }}',
      body_hash: '={{ $("Init").first().json.bodyHash }}',
      status: 'pending_process',
      spam_score: 0,
      template_id: '',
      ai_mode: '',
      error: '',
      wa_timestamp_ms: '={{ $("Init").first().json.ts }}',
      created_ms: '={{ Date.now() }}',
      execution_id: '={{ $execution.id }}',
      meta_json: '{}'
    }),
    code('Debounce Plan', [1480, 260], ['util'], `const it = $('Init').first().json;
const debounceMs = Math.max(0, Number($env.EG_DEBOUNCE_MS || 3500));
const windowMs = Math.max(debounceMs, Number($env.EG_DEBOUNCE_WINDOW_MS || 60000));
return [{ json: {
  chatId: it.chatId,
  waId: it.waId,
  text: String(it.text || ''),
  ts: Number(it.ts || Date.now()),
  debounceSec: debounceMs / 1000,
  windowStart: Date.now() - windowMs
} }];`),
    waitNode('Wait Debounce', [1720, 260], '={{ $json.debounceSec }}'),
    dtGet('Get Pending Messages', [1960, 260], 'eg_messages', [
      { keyName: 'conversation_id', condition: 'eq', keyValue: '={{ $(\"Debounce Plan\").first().json.chatId }}' },
      { keyName: 'created_ms', condition: 'gte', keyValue: '={{ $(\"Debounce Plan\").first().json.windowStart }}' }
    ], { returnAll: true, limit: 50, orderBy: ['created_ms', 'ASC'] }),
    code('Build Batch', [2200, 260], ['util'], `const plan = $('Debounce Plan').first().json;
const now = Date.now();
const rows = $input.all()
  .map((i) => i.json)
  .filter((r) => r && r.message_id && (r.status === 'pending_process' || r.status === 'buffered'))
  .filter((r) => Number(r.created_ms || 0) >= Number(plan.windowStart || 0))
  .sort((a, b) => Number(a.created_ms || 0) - Number(b.created_ms || 0));
if (!rows.length) {
  return [{ json: { skip: true, reason: 'nothing_pending', chatId: plan.chatId, waId: plan.waId } }];
}
const newest = rows[rows.length - 1];
if (String(newest.message_id) !== String(plan.waId)) {
  // A later message owns the burst. Buffer this one and let that execution
  // concatenate the whole batch, so the student gets exactly one reply.
  return [{ json: { skip: true, buffered: true, chatId: plan.chatId, waId: plan.waId, newest: String(newest.message_id) } }];
}
const texts = rows.map((r) => String(r.body || '').trim()).filter(Boolean);
// Manager duty hours: the bot still persists the message, but gives no
// "seen"/"typing" receipts while she is answering chats.
const duty = EG.util.dutyFromEnv($env, now);
return [{ json: {
  skip: false,
  chatId: plan.chatId,
  waId: plan.waId,
  ts: Number(newest.wa_timestamp_ms || plan.ts),
  newest_created_ms: Number(newest.created_ms || now),
  message_ids: rows.map((r) => String(r.message_id)),
  rows: rows.map((r) => ({ message_id: String(r.message_id), meta_json: String(r.meta_json || '') })),
  text: texts.join('\\n').slice(0, 8000),
  managerOnDuty: duty.onDuty
} }];`),
    ifNode('IF Batch Ready', [2440, 260], '={{ !$json.skip }}', TRUE),
    dtUpdate('Mark Buffered', [2200, 460], 'eg_messages', [
      { keyName: 'message_id', condition: 'eq', keyValue: '={{ $json.waId }}' }
    ], { status: 'buffered' }),
    dtUpdate('Mark Processed Pending', [2680, 260], 'eg_messages', [
      { keyName: 'conversation_id', condition: 'eq', keyValue: "={{ $('Build Batch').first().json.chatId }}" },
      { keyName: 'status', condition: 'eq', keyValue: 'pending_process' },
      { keyName: 'created_ms', condition: 'lte', keyValue: "={{ $('Build Batch').first().json.newest_created_ms }}" }
    ], { status: 'processed' }),
    dtUpdate('Mark Processed Buffered', [2920, 260], 'eg_messages', [
      { keyName: 'conversation_id', condition: 'eq', keyValue: "={{ $('Build Batch').first().json.chatId }}" },
      { keyName: 'status', condition: 'eq', keyValue: 'buffered' },
      { keyName: 'created_ms', condition: 'lte', keyValue: "={{ $('Build Batch').first().json.newest_created_ms }}" }
    ], { status: 'processed' }),
    ifNode('IF Presence', [3160, 260], '={{ String($env.EG_WAHA_PRESENCE_ENABLED || "true") !== "false" && $json.managerOnDuty !== true }}', TRUE),
    http('Send Seen', [3400, 200], {
      url: 'http://waha:3000/api/sendSeen',
      headers: { 'X-Api-Key': '={{ $env.WAHA_API_KEY }}' },
      bodyExpression: "={{ JSON.stringify({ session: 'default', chatId: $('Build Batch').first().json.chatId }) }}",
      timeout: 4000,
      ignoreErrors: true
    }),
    http('Start Typing', [3640, 200], {
      url: 'http://waha:3000/api/startTyping',
      headers: { 'X-Api-Key': '={{ $env.WAHA_API_KEY }}' },
      bodyExpression: "={{ JSON.stringify({ session: 'default', chatId: $('Build Batch').first().json.chatId }) }}",
      timeout: 4000,
      ignoreErrors: true
    }),
    http('Call Orchestrator', [3880, 260], {
      url: "={{ $env.EG_INTERNAL_BASE_URL + '/webhook/eg-orchestrator' }}",
      headers: { 'X-EG-Token': '={{ $env.EG_INTERNAL_TOKEN || $env.WEBHOOK_SHARED_SECRET }}' },
      bodyExpression: "={{ JSON.stringify({ kind: 'user', chatId: $('Build Batch').first().json.chatId, text: $('Build Batch').first().json.text, waId: $('Build Batch').first().json.waId, ts: $('Build Batch').first().json.ts, message_ids: $('Build Batch').first().json.message_ids, persisted: true }) }}",
      timeout: '={{ Number($env.EG_ORCH_TIMEOUT_MS || 12000) }}',
      ignoreErrors: true
    }),
    code('Parse Orchestrator Ack', [4120, 260], [], `function unwrap(v) {
  if (Array.isArray(v)) return v.length ? v[0] : {};
  if (v && v.body !== undefined) return v.body;
  return v || {};
}
const d = unwrap($json);
const status = String(d.status || (d.error ? 'error' : 'unknown'));
const ok = status === 'accepted' || status === 'duplicate' || status === 'paused';
return [{ json: {
  ok,
  status,
  error: d.error ? String(d.error.message || d.error).slice(0, 300) : ''
} }];`),
    ifNode('IF Ack Ok', [4360, 260], '={{ $json.ok }}', TRUE),
    // accepted = the turn is running; leave the row pending_process so the
    // sweeper can recover it if the orchestrator dies mid-turn. duplicate and
    // paused are terminal for this message, so they are marked processed.
    ifNode('IF Ack Accepted', [4600, 160], "={{ $json.status === 'accepted' }}", TRUE),
    code('Retry Plan', [4360, 440], [], `const batch = $('Build Batch').first().json;
const ack = $json || {};
const status = String(ack.status || '');
const rows = Array.isArray(batch.rows) ? batch.rows : [];
// 'busy' means another turn is still finishing for this chat. The batch stays
// pending_process and the sweeper picks it up; it is NOT a failed delivery, so
// it must not spend one of the three recovery attempts.
if (status === 'busy') return [];
return rows.map(function (r) {
  let meta = {};
  try { meta = JSON.parse(r.meta_json || '{}') || {}; } catch (e) { meta = {}; }
  meta.recovery_attempts = Number(meta.recovery_attempts || 0) + 1;
  return { json: { message_id: String(r.message_id), meta_json: JSON.stringify(meta) } };
});`),
    dtUpdate('Mark Retry', [4600, 440], 'eg_messages', [
      { keyName: 'message_id', condition: 'eq', keyValue: '={{ $json.message_id }}' }
    ], {
      meta_json: '={{ $json.meta_json }}'
    }),

    // --- human takeover ---------------------------------------------------
    dtGet('Get Takeover Conversation', [760, 420], 'eg_conversations', [
      { keyName: 'conversation_id', condition: 'eq', keyValue: '={{ $("Init").first().json.chatId }}' }
    ], { returnAll: false, limit: 1 }),
    code('Takeover Plan', [1000, 420], ['util', 'state'], `const it = $('Init').first().json;
const now = Date.now();
const hours = Number($env.EG_PAUSE_HOURS || 24);
// During her shift a phone-side reply only pauses the bot until the shift
// ends; outside the shift (or on the off day) the full EG_PAUSE_HOURS applies.
const duty = EG.util.dutyFromEnv($env, now);
const pausedUntil = duty.onDuty ? duty.shiftEndMs : now + hours * 60 * 60 * 1000;
let existing = {};
try { existing = $input.first().json || {}; } catch (e) { existing = {}; }
const hasRow = !!existing.conversation_id;
// A chat first seen while the manager is on duty has no conversation row yet
// (the orchestrator returns paused before it seeds one). Build a full default
// row so the pause is stored instead of matching nothing.
let convRow = null;
if (!hasRow) {
  const conv = EG.state.defaultConversation(it.chatId, now);
  conv.ai_paused = true;
  conv.pause_reason = 'human_takeover';
  conv.paused_until_ms = pausedUntil;
  conv.state = 'human';
  conv.current_step = 'human';
  conv.version = 0;
  convRow = EG.state.serializeConversation(conv);
}
return [{ json: {
  hasRow,
  convRow,
  pause: {
    conversation_id: it.chatId,
    ai_paused: true,
    pause_reason: 'human_takeover',
    paused_until_ms: pausedUntil,
    state: 'human',
    current_step: 'human',
    updated_at: new Date(now).toISOString()
  },
  message: {
    message_id: it.waId || ('human-' + now),
    conversation_id: it.chatId,
    student_id: it.chatId,
    direction: 'human',
    kind: 'text',
    body: String(it.text || '').slice(0, 4000),
    body_hash: '',
    status: 'received',
    spam_score: 0,
    template_id: '',
    ai_mode: 'human',
    error: '',
    wa_timestamp_ms: it.ts,
    created_ms: now,
    execution_id: '',
    meta_json: '{}'
  },
  alert: true
} }];`),
    ifNode('IF Takeover Row Exists', [1240, 420], '={{ $json.hasRow }}', TRUE),
    dtUpdate('Pause Chat', [1480, 420], 'eg_conversations', [
      { keyName: 'conversation_id', condition: 'eq', keyValue: '={{ $json.pause.conversation_id }}' }
    ], {
      ai_paused: '={{ $json.pause.ai_paused }}',
      pause_reason: '={{ $json.pause.pause_reason }}',
      paused_until_ms: '={{ $json.pause.paused_until_ms }}',
      state: '={{ $json.pause.state }}',
      current_step: '={{ $json.pause.current_step }}',
      updated_at: '={{ $json.pause.updated_at }}',
      // Bump the CAS version so an orchestrator turn already in flight for this
      // chat cannot save over the pause (its final save is version-gated).
      version: "={{ Number($('Get Takeover Conversation').first().json.version || 0) + 1 }}"
    }),
    dtInsert('Insert Takeover Conversation', [1480, 600], 'eg_conversations', mapTableCols('eg_conversations', "$('Takeover Plan').first().json.convRow")),
    dtInsert('Log Human', [1720, 420], 'eg_messages', {
      message_id: '={{ $json.message.message_id }}',
      conversation_id: '={{ $json.message.conversation_id }}',
      student_id: '={{ $json.message.student_id }}',
      direction: '={{ $json.message.direction }}',
      kind: '={{ $json.message.kind }}',
      body: '={{ $json.message.body }}',
      body_hash: '={{ $json.message.body_hash }}',
      status: '={{ $json.message.status }}',
      spam_score: '={{ $json.message.spam_score }}',
      template_id: '={{ $json.message.template_id }}',
      ai_mode: '={{ $json.message.ai_mode }}',
      error: '={{ $json.message.error }}',
      wa_timestamp_ms: '={{ $json.message.wa_timestamp_ms }}',
      created_ms: '={{ $json.message.created_ms }}',
      execution_id: '={{ $json.message.execution_id }}',
      meta_json: '={{ $json.message.meta_json }}'
    }),
    ifNode('IF Takeover Ops', [1480, 420], '={{ !!$env.EG_OPS_WEBHOOK_URL }}', TRUE),
    http('Takeover Ops', [1720, 420], {
      url: '={{ $env.EG_OPS_WEBHOOK_URL }}',
      bodyExpression: "={{ JSON.stringify({ text: 'Human takeover: ' + $('Init').first().json.chatId }) }}",
      ignoreErrors: true
    }),

    // --- session status ---------------------------------------------------
    code('Session Plan', [760, 620], [], `const it = $('Init').first().json;
const now = Date.now();
const failed = it.status === 'FAILED' || it.status === 'STOPPED';
return [{ json: {
  alert: failed,
  message: {
    message_id: 'session-' + now,
    conversation_id: '__ops__',
    student_id: '',
    direction: 'system',
    kind: 'session',
    body: 'WAHA session status: ' + String(it.status || 'unknown'),
    body_hash: '',
    status: failed ? 'error' : 'received',
    spam_score: 0,
    template_id: '',
    ai_mode: 'system',
    error: failed ? 'session_not_working' : '',
    wa_timestamp_ms: it.ts,
    created_ms: now,
    execution_id: String($execution.id || ''),
    meta_json: JSON.stringify({ status: it.status })
  }
} }];`),
    dtInsert('Log Session', [1000, 620], 'eg_messages', {
      message_id: '={{ $json.message.message_id }}',
      conversation_id: '={{ $json.message.conversation_id }}',
      student_id: '={{ $json.message.student_id }}',
      direction: '={{ $json.message.direction }}',
      kind: '={{ $json.message.kind }}',
      body: '={{ $json.message.body }}',
      body_hash: '={{ $json.message.body_hash }}',
      status: '={{ $json.message.status }}',
      spam_score: '={{ $json.message.spam_score }}',
      template_id: '={{ $json.message.template_id }}',
      ai_mode: '={{ $json.message.ai_mode }}',
      error: '={{ $json.message.error }}',
      wa_timestamp_ms: '={{ $json.message.wa_timestamp_ms }}',
      created_ms: '={{ $json.message.created_ms }}',
      execution_id: '={{ $json.message.execution_id }}',
      meta_json: '={{ $json.message.meta_json }}'
    }),
    ifNode('IF Session Alert', [1240, 620], "={{ $('Session Plan').first().json.alert }}", TRUE),
    http('Session Ops', [1480, 620], {
      url: '={{ $env.EG_OPS_WEBHOOK_URL }}',
      bodyExpression: "={{ JSON.stringify({ text: 'WAHA session alert: ' + $('Init').first().json.status }) }}",
      ignoreErrors: true
    }),

    // --- media (persisted once, routed straight to EG · 02 so conversation language sticks) ---
    code('Media Plan', [760, 820], ['util'], `const it = $('Init').first().json;
const now = Date.now();
const mediaAi = String($env.EG_MEDIA_AI_ENABLED || 'false') === 'true';
const caption = String(it.text || '').trim();
const effectiveText = mediaAi ? caption : '';
const waId = it.waId || ('media-' + now);
return [{ json: {
  message: {
    message_id: waId,
    conversation_id: it.chatId,
    student_id: it.chatId,
    direction: 'in',
    kind: 'media',
    body: String(caption || '[media message]').slice(0, 4000),
    body_hash: EG.util.hash(caption || '[media]'),
    status: 'pending_process',
    spam_score: 0,
    template_id: '',
    ai_mode: 'media',
    error: '',
    wa_timestamp_ms: it.ts,
    created_ms: now,
    execution_id: String($execution.id || ''),
    meta_json: JSON.stringify({ has_media: true, media_url: it.mediaUrl || '', mimetype: it.mimetype || '' })
  },
  call: { kind: 'media', chatId: it.chatId, text: effectiveText, waId, ts: it.ts, mediaUrl: it.mediaUrl || '', mimetype: it.mimetype || '', persisted: true }
} }];`),
    dtUpsert('Log Media', [1000, 820], 'eg_messages', [
      { keyName: 'message_id', condition: 'eq', keyValue: '={{ $json.message.message_id }}' }
    ], {
      message_id: '={{ $json.message.message_id }}',
      conversation_id: '={{ $json.message.conversation_id }}',
      student_id: '={{ $json.message.student_id }}',
      direction: '={{ $json.message.direction }}',
      kind: '={{ $json.message.kind }}',
      body: '={{ $json.message.body }}',
      body_hash: '={{ $json.message.body_hash }}',
      status: '={{ $json.message.status }}',
      spam_score: '={{ $json.message.spam_score }}',
      template_id: '={{ $json.message.template_id }}',
      ai_mode: '={{ $json.message.ai_mode }}',
      error: '={{ $json.message.error }}',
      wa_timestamp_ms: '={{ $json.message.wa_timestamp_ms }}',
      created_ms: '={{ $json.message.created_ms }}',
      execution_id: '={{ $json.message.execution_id }}',
      meta_json: '={{ $json.message.meta_json }}'
    }),
    http('Call Orchestrator Media', [1240, 820], {
      url: "={{ $env.EG_INTERNAL_BASE_URL + '/webhook/eg-orchestrator' }}",
      headers: { 'X-EG-Token': '={{ $env.EG_INTERNAL_TOKEN || $env.WEBHOOK_SHARED_SECRET }}' },
      bodyExpression: "={{ JSON.stringify($('Media Plan').first().json.call) }}",
      timeout: '={{ Number($env.EG_ORCH_TIMEOUT_MS || 12000) }}',
      ignoreErrors: true
    }),

    // --- incoming calls ---------------------------------------------------
    // WhatsApp calls to the business number are never answered. The call is
    // rejected through WAHA and the caller gets one short bilingual message:
    // write here instead, and use the assigned counselor's number.
    ifNode('IF Call', [520, 1020], '={{ $json.kind }}', EQ, 'call'),
    dtGet('Get Call Student', [760, 1020], 'eg_students', [
      { keyName: 'student_id', condition: 'eq', keyValue: '={{ $("Init").first().json.from }}' }
    ], { returnAll: false, limit: 1 }),
    dtGet('Get Call Counselor', [1000, 1020], 'eg_counselors', [
      { keyName: 'counselor_id', condition: 'eq', keyValue: '={{ $("Get Call Student").first().json.assigned_counselor_id }}' }
    ], { returnAll: false, limit: 1 }),
    code('Build Call Reply', [1240, 1020], ['calls'], `const init = $('Init').first().json;
let s = {};
try { s = $('Get Call Student').first().json || {}; } catch (e) { s = {}; }
let c = {};
try { c = $('Get Call Counselor').first().json || {}; } catch (e) { c = {}; }
const assigned = String(s.assigned_counselor_id || '');
// A data-table get passes the previous item through when nothing matches.
const matched = assigned.length > 0 && String(c.counselor_id || '') === assigned;
const counselorName = matched ? String(c.name || '') : '';
const counselorNumber = matched ? String(c.wa_number || c.phone || '') : '';
return [{ json: {
  callId: String(init.callId || ''),
  from: String(init.from || ''),
  isVideo: init.isVideo === true,
  text: EG.calls.replyText({ counselorName: counselorName, counselorNumber: counselorNumber }),
  counselor_id: assigned,
  counselor_name: counselorName,
  counselor_number: counselorNumber
} }];`),
    ifNode('IF Call Dry', [1480, 1020], '={{ String($env.EG_DRY_RUN || "false") === "true" }}', TRUE),
    code('Call Dry Run', [1720, 920], [], `return [{ json: { sent: false, dry_run: true, error: '' } }];`),
    http('Reject Call', [1720, 1120], {
      url: 'http://waha:3000/api/default/calls/reject',
      headers: { 'X-Api-Key': '={{ $env.WAHA_API_KEY }}' },
      bodyExpression: "={{ JSON.stringify({ from: $('Build Call Reply').first().json.from, id: $('Build Call Reply').first().json.callId }) }}",
      timeout: 8000,
      ignoreErrors: true
    }),
    code('Check Reject', [1960, 1120], [], `function unwrap(v) {
  if (Array.isArray(v)) return v.length ? v[0] : {};
  if (v && v.body !== undefined) return v.body;
  return v || {};
}
const raw = unwrap($json);
const err = raw && raw.error ? String(raw.error.message || raw.error) : '';
return [{ json: { rejected: !err, error: err.slice(0, 300) } }];`),
    http('Send Call Reply', [2200, 1120], {
      url: 'http://waha:3000/api/sendText',
      headers: { 'X-Api-Key': '={{ $env.WAHA_API_KEY }}' },
      bodyExpression: "={{ JSON.stringify({ session: 'default', chatId: $('Build Call Reply').first().json.from, text: $('Build Call Reply').first().json.text }) }}",
      timeout: 10000,
      ignoreErrors: true
    }),
    code('Check Call Send', [2440, 1120], [], `function unwrap(v) {
  if (Array.isArray(v)) return v.length ? v[0] : {};
  if (v && v.body !== undefined) return v.body;
  return v || {};
}
const raw = unwrap($json);
const err = raw && raw.error ? String(raw.error.message || raw.error) : '';
return [{ json: { sent: !err, dry_run: false, error: err.slice(0, 300) } }];`),
    code('Call Result', [2680, 1020], [], `const plan = $('Build Call Reply').first().json;
let rej = null;
try { rej = $('Check Reject').first().json; } catch (e) { rej = null; }
let res = null;
try { res = $('Call Dry Run').first().json; } catch (e) { res = null; }
if (!res) { try { res = $('Check Call Send').first().json; } catch (e) { res = null; } }
const rejected = rej ? rej.rejected === true : false;
const sent = res ? res.sent === true : false;
const dry = res ? res.dry_run === true : false;
const now = Date.now();
const inRow = {
  message_id: String(plan.callId || ('call-' + now)),
  conversation_id: String(plan.from || ''),
  student_id: String(plan.from || ''),
  direction: 'in',
  kind: 'call',
  body: (plan.isVideo ? 'Incoming video call' : 'Incoming voice call') + ' — auto-declined',
  body_hash: '',
  status: dry ? 'dry_run' : (rejected ? 'declined' : 'decline_failed'),
  spam_score: 0,
  template_id: '',
  ai_mode: 'call',
  error: dry ? '' : ((rej && rej.error) || ''),
  wa_timestamp_ms: now,
  created_ms: now,
  execution_id: String($execution.id || ''),
  meta_json: JSON.stringify({ call: true, counselor: plan.counselor_id || '' })
};
const outRow = {
  message_id: 'call-reply-' + String(plan.callId || now),
  conversation_id: String(plan.from || ''),
  student_id: String(plan.from || ''),
  direction: 'out',
  kind: 'call_reply',
  body: String(plan.text || ''),
  body_hash: '',
  status: dry ? 'dry_run' : (sent ? 'sent' : 'failed'),
  spam_score: 0,
  template_id: '',
  ai_mode: 'call',
  error: dry ? '' : ((res && res.error) || ''),
  wa_timestamp_ms: now,
  created_ms: now + 1,
  execution_id: String($execution.id || ''),
  meta_json: JSON.stringify({ counselor: plan.counselor_id || '' })
};
return [{ json: { inRow: inRow, outRow: outRow } }];`),
    dtInsert('Log Call In', [2920, 940], 'eg_messages', {
      message_id: '={{ $json.inRow.message_id }}',
      conversation_id: '={{ $json.inRow.conversation_id }}',
      student_id: '={{ $json.inRow.student_id }}',
      direction: '={{ $json.inRow.direction }}',
      kind: '={{ $json.inRow.kind }}',
      body: '={{ $json.inRow.body }}',
      body_hash: '={{ $json.inRow.body_hash }}',
      status: '={{ $json.inRow.status }}',
      spam_score: '={{ $json.inRow.spam_score }}',
      template_id: '={{ $json.inRow.template_id }}',
      ai_mode: '={{ $json.inRow.ai_mode }}',
      error: '={{ $json.inRow.error }}',
      wa_timestamp_ms: '={{ $json.inRow.wa_timestamp_ms }}',
      created_ms: '={{ $json.inRow.created_ms }}',
      execution_id: '={{ $json.inRow.execution_id }}',
      meta_json: '={{ $json.inRow.meta_json }}'
    }),
    dtInsert('Log Call Reply', [2920, 1100], 'eg_messages', {
      message_id: '={{ $json.outRow.message_id }}',
      conversation_id: '={{ $json.outRow.conversation_id }}',
      student_id: '={{ $json.outRow.student_id }}',
      direction: '={{ $json.outRow.direction }}',
      kind: '={{ $json.outRow.kind }}',
      body: '={{ $json.outRow.body }}',
      body_hash: '={{ $json.outRow.body_hash }}',
      status: '={{ $json.outRow.status }}',
      spam_score: '={{ $json.outRow.spam_score }}',
      template_id: '={{ $json.outRow.template_id }}',
      ai_mode: '={{ $json.outRow.ai_mode }}',
      error: '={{ $json.outRow.error }}',
      wa_timestamp_ms: '={{ $json.outRow.wa_timestamp_ms }}',
      created_ms: '={{ $json.outRow.created_ms }}',
      execution_id: '={{ $json.outRow.execution_id }}',
      meta_json: '={{ $json.outRow.meta_json }}'
    })
  ];

  return workflow('EG · 01 Inbound', nodes, [
    ['Inbound Webhook', 'Init'],
    ['Init', 'IF User'],
    ['Init', 'IF Rejected'],
    ['IF Rejected', 'Log Rejected', 0],
    ['Init', 'IF Takeover'],
    ['Init', 'IF Session'],
    ['Init', 'IF Media'],
    ['Init', 'IF Call'],
    ['IF Call', 'Get Call Student', 0],
    ['Get Call Student', 'Get Call Counselor'],
    ['Get Call Counselor', 'Build Call Reply'],
    ['Build Call Reply', 'IF Call Dry'],
    ['IF Call Dry', 'Call Dry Run', 0],
    ['IF Call Dry', 'Reject Call', 1],
    ['Reject Call', 'Check Reject'],
    ['Check Reject', 'Send Call Reply'],
    ['Send Call Reply', 'Check Call Send'],
    ['Call Dry Run', 'Call Result'],
    ['Check Call Send', 'Call Result'],
    ['Call Result', 'Log Call In'],
    ['Call Result', 'Log Call Reply'],
    ['IF User', 'Get Existing Message', 0],
    ['Get Existing Message', 'IF Already Handled'],
    ['IF Already Handled', 'Persist Inbound', 1],
    ['Persist Inbound', 'Debounce Plan'],
    ['Debounce Plan', 'Wait Debounce'],
    ['Wait Debounce', 'Get Pending Messages'],
    ['Get Pending Messages', 'Build Batch'],
    ['Build Batch', 'IF Batch Ready'],
    ['IF Batch Ready', 'IF Presence', 0],
    ['IF Batch Ready', 'Mark Buffered', 1],
    ['IF Presence', 'Send Seen', 0],
    ['IF Presence', 'Call Orchestrator', 1],
    ['Send Seen', 'Start Typing'],
    ['Start Typing', 'Call Orchestrator'],
    ['Call Orchestrator', 'Parse Orchestrator Ack'],
    ['Parse Orchestrator Ack', 'IF Ack Ok'],
    ['IF Ack Ok', 'IF Ack Accepted', 0],
    ['IF Ack Accepted', 'Mark Processed Pending', 1],
    ['IF Ack Ok', 'Retry Plan', 1],
    ['Mark Processed Pending', 'Mark Processed Buffered'],
    ['Retry Plan', 'Mark Retry'],
    ['IF Takeover', 'Get Takeover Conversation', 0],
    ['Get Takeover Conversation', 'Takeover Plan'],
    ['Takeover Plan', 'IF Takeover Row Exists'],
    ['IF Takeover Row Exists', 'Pause Chat', 0],
    ['IF Takeover Row Exists', 'Insert Takeover Conversation', 1],
    ['Takeover Plan', 'Log Human'],
    ['Log Human', 'IF Takeover Ops'],
    ['IF Takeover Ops', 'Takeover Ops', 0],
    ['IF Session', 'Session Plan', 0],
    ['Session Plan', 'Log Session'],
    ['Log Session', 'IF Session Alert'],
    ['IF Session Alert', 'Session Ops', 0],
    ['IF Media', 'Media Plan', 0],
    ['Media Plan', 'Log Media'],
    ['Log Media', 'Call Orchestrator Media']
  ]);
}

// ===========================================================================
//  EG · 02 Orchestrator
// ===========================================================================
function buildOrchestrator() {
  const nodes = [
    sticky([40, 20], `## EG · 02 Orchestrator

One execution per inbound turn. The hot path is:

1. Verify \`X-EG-Token\`.
2. Load conversation + student, reject duplicates, respect pause.
3. Acquire a **processing lease** on the conversation row (single-write insert
   for new conversations, \`version = N\` CAS update for existing ones).
4. Persist inbound row if not already persisted by \`EG · 01\`, then respond **202**.
5. Spam gate (persisted message history, per-chat/global windows, repetition).
6. Deterministic **Pre-Parse + KB detection**, calling \`EG · 03 Extract\` LLM
   only when freeform/unparsed profile text needs model extraction.
7. Ask bundled related questions (max 3), answer Endow KB FAQs, evaluate
   eligibility, assign a counselor, or hand off to a human.
8. Save conversation & student state after send; forward completed leads to CRM.

Sub-workflows are called through internal webhooks with \`X-EG-Token\`.
No instance-specific workflow IDs are stored.`, 720, 720),
    webhook('Orchestrator Webhook', [40, 760], 'eg-orchestrator', 'responseNode', 'eg-orchestrator'),
    code('Init', [280, 760], ['util'], `const expected = String($env.WEBHOOK_SHARED_SECRET || '');
const internal = String($env.EG_INTERNAL_TOKEN || '');
const h = $json.headers || {};
const got = String(h['x-eg-token'] || h['X-EG-Token'] || '');
const authorized = (expected.length > 0 && EG.util.safeEqual(got, expected))
  || (internal.length > 0 && EG.util.safeEqual(got, internal));
const b = $json.body || {};
const now = Date.now();
const cfg = {
  maxQuestions: Number($env.EG_MAX_QUESTIONS_PER_MESSAGE || EG.util.MAX_QUESTIONS_DEFAULT),
  replyMaxChars: Number($env.EG_REPLY_MAX_CHARS || 520),
  rateChatPerMin: Number($env.EG_RATE_CHAT_PER_MIN || 6),
  rateChatPer10Min: Number($env.EG_RATE_CHAT_PER_10MIN || 25),
  rateGlobalPerMin: Number($env.EG_RATE_GLOBAL_PER_MIN || 60),
  duplicateWindow: Number($env.EG_DUPLICATE_WINDOW || 5),
  pauseHours: Number($env.EG_PAUSE_HOURS || 24),
  cooldownMin: Number($env.EG_WARNING_COOLDOWN_MIN || 30),
  // Own TTL for the per-conversation processing lease. It must outlast the
  // slowest legitimate turn (extract + eligibility + assign + reply), which is
  // why it is no longer the assignment-lock variable.
  leaseSeconds: Number($env.EG_LEASE_TTL_SEC || 180),
  slaHours: Number($env.EG_ASSIGN_SLA_HOURS || 4)
};
return [{ json: {
  authorized,
  chatId: String(b.chatId || ''),
  text: String(b.text || ''),
  waId: String(b.waId || ''),
  ts: Number(b.ts || now),
  kind: String(b.kind || 'user'),
  message_ids: Array.isArray(b.message_ids) ? b.message_ids : [],
  persisted: b.persisted === true || b.recovered === true,
  now,
  cfg,
  executionId: String($execution.id || ('exec-' + now))
} }];`),
    ifNode('IF Authorized', [520, 760], '={{ $json.authorized }}', TRUE),
    respond('Respond Unauthorized', [760, 620], 401, "={{ JSON.stringify({ ok: false, status: 'unauthorized' }) }}"),

    dtGet('Get Conversation', [760, 760], 'eg_conversations', [
      { keyName: 'conversation_id', condition: 'eq', keyValue: '={{ $json.chatId }}' }
    ], { returnAll: false, limit: 1 }),
    dtGet('Get Student', [1000, 760], 'eg_students', [
      { keyName: 'student_id', condition: 'eq', keyValue: '={{ $("Init").first().json.chatId }}' }
    ], { returnAll: false, limit: 1 }),
    code('Hydrate', [1240, 760], ['state'], `const init = $('Init').first().json;
const convRow = $('Get Conversation').first().json || {};
const stuRow = $('Get Student').first().json || {};
let conv = EG.state.deserializeConversation(convRow && convRow.conversation_id ? convRow : null);
let student = EG.profile.deserializeStudent(stuRow && stuRow.student_id ? stuRow : null);
if (!conv.conversation_id) conv = EG.state.defaultConversation(init.chatId, init.now);
if (!student.student_id) student = EG.profile.defaultStudent(init.chatId, init.now);
const duplicate = !!conv.last_inbound_message_id && conv.last_inbound_message_id === init.waId;
const paused = EG.state.isPaused(conv, init.now);
// Manager duty hours: while the human manager is on duty the bot is silent.
// This is a pure time check, not a stored per-chat pause, so the chat resumes
// on the next message after her shift (or via the 18:05 catch-up sweep).
const duty = EG.util.dutyFromEnv($env, init.now);
const managerOnDuty = duty.onDuty;
const processingBusy = Number(conv.processing_expires_ms || 0) > init.now && !!conv.processing_owner && conv.processing_owner !== init.executionId;
const isNew = !convRow.conversation_id;
return [{ json: { init, conv, student, prevConv: conv, duplicate, paused, managerOnDuty, duty, processingBusy, isNew } }];`),
    ifNode('IF Duplicate', [1480, 620], '={{ $json.duplicate }}', TRUE),
    respond('Respond Duplicate', [1720, 520], 200, "={{ JSON.stringify({ ok: true, status: 'duplicate' }) }}"),
    ifNode('IF Manager On Duty', [1480, 690], '={{ $json.managerOnDuty }}', TRUE),
    respond('Respond Manager Duty', [1720, 720], 200, "={{ JSON.stringify({ ok: true, status: 'paused', reason: 'manager_on_duty' }) }}"),
    ifNode('IF Paused', [1480, 760], '={{ $json.paused }}', TRUE),
    // Paused conversations stay silent, but deterministic extraction still
    // runs: a name/phone typed while paused is saved and a language-switch
    // request is answered. Escalation never claims a counselor here.
    N('Paused Handle', 'n8n-nodes-base.code', 2, [1700, 860],
      { jsCode: inject(['leadstate']) + PAUSED_HANDLE_BODY },
      { id: 'eg-paused-handle' }),
    ifNode('IF Paused Action', [1960, 860], '={{ $json.action }}', { type: 'string', operation: 'equals' }, 'notify',
      { id: 'eg-if-paused-action', conditionId: 'f1c0e0a1-0001-4000-8000-000000000001' }),
    dtUpsert('Save Paused Student', [2200, 760], 'eg_students', [
      { keyName: 'student_id', condition: 'eq', keyValue: '={{ $json.studentRow.student_id }}' }
    ], mapTableCols('eg_students', '$json.studentRow'), { id: 'eg-save-paused-student' }),
    http('Notify Paused Update', [2440, 760], {
      url: "={{ $env.EG_INTERNAL_BASE_URL + '/webhook/eg-counselor-notify' }}",
      headers: { 'X-EG-Token': '={{ $env.EG_INTERNAL_TOKEN || $env.WEBHOOK_SHARED_SECRET }}' },
      // Save Paused Student replaces the item, so reference the handler.
      bodyExpression: "={{ JSON.stringify($('Paused Handle').first().json.notifyBody) }}",
      timeout: 45000,
      id: 'eg-notify-paused-update'
    }),
    ifNode('IF Paused Reply', [2680, 760], "={{ $('Paused Handle').first().json.payload ? true : false }}", TRUE, '',
      { id: 'eg-if-paused-reply', conditionId: 'f1c0e0a1-0002-4000-8000-000000000002' }),
    http('Paused Reply Call', [2920, 680], {
      url: "={{ $env.EG_INTERNAL_BASE_URL + '/webhook/eg-reply' }}",
      headers: { 'X-EG-Token': '={{ $env.EG_INTERNAL_TOKEN || $env.WEBHOOK_SHARED_SECRET }}' },
      bodyExpression: "={{ JSON.stringify($('Paused Handle').first().json.payload) }}",
      timeout: 45000,
      id: 'eg-paused-reply-call'
    }),
    respond('Respond Paused', [1720, 660], 200, "={{ JSON.stringify({ ok: true, status: 'paused', reason: ($json.conv && $json.conv.pause_reason) || '' }) }}"),
    ifNode('IF Busy', [1480, 900], '={{ $json.processingBusy }}', TRUE),
    respond('Respond Busy', [1720, 800], 409, "={{ JSON.stringify({ ok: false, status: 'busy' }) }}"),
    ifNode('IF New Conversation', [1720, 940], '={{ $json.isNew }}', TRUE),
    code('Seed Conversation', [1960, 840], ['state'], `const h = $('Hydrate').first().json;
const seeded = Object.assign({}, h.conv, {
  processing_owner: h.init.executionId,
  processing_expires_ms: h.init.now + h.init.cfg.leaseSeconds * 1000,
  version: 1
});
return [{ json: EG.state.serializeConversation(seeded) }];`),
    dtInsert('Insert Conversation', [2200, 840], 'eg_conversations'),

    code('Lease Plan', [1960, 1020], [], `const h = $('Hydrate').first().json;
const owner = h.init.executionId;
const expires = h.init.now + h.init.cfg.leaseSeconds * 1000;
const oldVersion = Number(h.conv.version || 0);
return [{ json: {
  owner,
  oldVersion,
  newVersion: oldVersion + 1,
  expires,
  filters: [
    { keyName: 'conversation_id', condition: 'eq', keyValue: h.init.chatId },
    { keyName: 'version', condition: 'eq', keyValue: oldVersion }
  ]
} }];`),
    dtUpdate('Acquire Lease', [2200, 1020], 'eg_conversations', [
      { keyName: 'conversation_id', condition: 'eq', keyValue: '={{ $json.filters[0].keyValue }}' },
      { keyName: 'version', condition: 'eq', keyValue: '={{ $json.oldVersion }}' }
    ], {
      processing_owner: '={{ $json.owner }}',
      processing_expires_ms: '={{ $json.expires }}',
      version: '={{ $json.newVersion }}'
    }),
    code('Check Lease', [2440, 1020], ['state'], `const row = $json || {};
const plan = $('Lease Plan').first().json;
const h = $('Hydrate').first().json;
const acquired = !!row.conversation_id && row.processing_owner === plan.owner && Number(row.version) === plan.newVersion;
const conv = row.conversation_id ? EG.state.deserializeConversation(row) : h.conv;
return [{ json: { acquired, conv, student: h.student, init: h.init } }];`),
    ifNode('IF Acquired', [2680, 1020], '={{ $json.acquired }}', TRUE),
    respond('Respond Lost Lease', [2920, 1120], 409, "={{ JSON.stringify({ ok: false, status: 'busy', reason: 'lease_lost' }) }}"),

    code('Inbound Row', [2920, 940], ['util'], `const h = $('Hydrate').first().json;
let conv = h.conv;
if (h.isNew) {
  conv = Object.assign({}, h.conv, {
    processing_owner: h.init.executionId,
    processing_expires_ms: h.init.now + h.init.cfg.leaseSeconds * 1000,
    version: 1
  });
} else {
  const lease = $('Check Lease').first().json;
  conv = lease.conv;
}
const init = h.init;
const row = {
  message_id: init.waId || ('in-' + init.now),
  conversation_id: init.chatId,
  student_id: init.chatId,
  direction: 'in',
  kind: init.kind === 'media' ? 'media' : 'text',
  body: String(init.text || (init.kind === 'media' ? '[media message]' : '')).slice(0, 4000),
  body_hash: EG.util.hash(init.text || ''),
  status: 'pending_process',
  spam_score: 0,
  template_id: '',
  ai_mode: '',
  error: '',
  wa_timestamp_ms: init.ts,
  created_ms: init.now,
  execution_id: init.executionId,
  meta_json: JSON.stringify({ message_ids: init.message_ids || [] })
};
return [{ json: { row, conv, student: h.student, init } }];`),
    ifNode('IF Persist Needed', [3160, 940], '={{ !$json.init.persisted }}', TRUE),
    dtUpsert('Insert Inbound', [3400, 860], 'eg_messages', [
      { keyName: 'message_id', condition: 'eq', keyValue: '={{ $json.row.message_id }}' }
    ], {
      message_id: '={{ $json.row.message_id }}',
      conversation_id: '={{ $json.row.conversation_id }}',
      student_id: '={{ $json.row.student_id }}',
      direction: '={{ $json.row.direction }}',
      kind: '={{ $json.row.kind }}',
      body: '={{ $json.row.body }}',
      body_hash: '={{ $json.row.body_hash }}',
      status: '={{ $json.row.status }}',
      spam_score: '={{ $json.row.spam_score }}',
      template_id: '={{ $json.row.template_id }}',
      ai_mode: '={{ $json.row.ai_mode }}',
      error: '={{ $json.row.error }}',
      wa_timestamp_ms: '={{ $json.row.wa_timestamp_ms }}',
      created_ms: '={{ $json.row.created_ms }}',
      execution_id: '={{ $json.row.execution_id }}',
      meta_json: '={{ $json.row.meta_json }}'
    }),
    // Respond 202 only after the inbound row is durable (either persisted in EG · 01
    // or written by Insert Inbound on direct /webhook/eg-orchestrator calls).
    respond('Respond Accepted', [3640, 940], 202, "={{ JSON.stringify({ ok: true, status: 'accepted' }) }}"),

    dtGet('Get Recent', [3880, 940], 'eg_messages', [
      { keyName: 'conversation_id', condition: 'eq', keyValue: '={{ $("Inbound Row").first().json.init.chatId }}' },
      { keyName: 'created_ms', condition: 'gte', keyValue: '={{ $("Inbound Row").first().json.init.now - 600000 }}' }
    ], { returnAll: true, limit: 100 }),
    dtGet('Get Global Recent', [4120, 940], 'eg_messages', [
      { keyName: 'created_ms', condition: 'gte', keyValue: '={{ $("Inbound Row").first().json.init.now - 60000 }}' },
      { keyName: 'direction', condition: 'eq', keyValue: 'in' }
    ], { returnAll: true, limit: 200 }),
    code('Spam Check', [4360, 940], ['spam'], `const base = $('Inbound Row').first().json;
const recentAll = $('Get Recent').all().map((i) => i.json).filter((r) => r && r.message_id);
const recent = recentAll.filter((r) => r.message_id !== base.row.message_id);
const globalRecent = $input.all().map((i) => i.json).filter((r) => r && r.message_id && r.message_id !== base.row.message_id && r.direction === 'in');
// Earliest created_ms of this inbound batch (every id EG · 01 concatenated),
// used to mark the whole burst when it is blocked or muted.
const batchIds = {};
for (const id of (base.init.message_ids || []).concat([base.row.message_id, base.init.waId])) {
  if (id) batchIds[String(id)] = true;
}
let batchStart = base.init.now;
for (const r of recentAll) {
  if (batchIds[String(r.message_id)] && Number(r.created_ms || 0) > 0) batchStart = Math.min(batchStart, Number(r.created_ms));
}
const spam = EG.spam.rateDecision({
  text: base.init.text,
  bodyHash: EG.util.hash(base.init.text || ''),
  messages: recent,
  globalCount: globalRecent.length,
  nowMs: base.init.now,
  config: {
    chatPerMin: base.init.cfg.rateChatPerMin,
    chatPer10Min: base.init.cfg.rateChatPer10Min,
    globalPerMin: base.init.cfg.rateGlobalPerMin,
    duplicateWindow: base.init.cfg.duplicateWindow
  }
});
const warn = spam.notify && EG.spam.shouldWarn(base.conv.flags_json && base.conv.flags_json.last_warning_ms, base.init.now, base.init.cfg.cooldownMin);
return [{ json: { init: base.init, conv: base.conv, student: base.student, spam, warn, recent, batchStart } }];`),
    ifNode('IF Spam Stop', [4600, 940], "={{ ['block','mute'].indexOf($json.spam.action) > -1 }}", TRUE),

    code('Spam Plan', [4840, 780], [], `const s = $('Spam Check').first().json;
const spam = s.spam;
const now = s.init.now;
const pause = spam.action === 'mute' ? {
  conversation_id: s.init.chatId,
  ai_paused: true,
  pause_reason: 'rate_limited',
  paused_until_ms: spam.mute_until_ms,
  updated_at: new Date(now).toISOString()
} : null;
const warning = s.warn && spam.action !== 'block';
const payload = warning ? {
  chatId: s.init.chatId,
  conversation_id: s.init.chatId,
  inbound_message_id: s.init.waId,
  language: s.conv.language || 'en',
  category: spam.action === 'mute' ? 'rate_limited' : 'spam_warning',
  recent_template_ids: Array.isArray(s.conv.recent_template_ids) ? s.conv.recent_template_ids : [],
  student: {},
  program: { program_id: s.student.target_program || '' },
  questions: [],
  facts: {},
  summary: ''
} : null;
return [{ json: {
  message_id: s.init.waId,
  chat_id: s.init.chatId,
  now_ms: now,
  window_start_ms: Number(s.batchStart || now),
  pause,
  warning,
  payload,
  status: spam.action === 'block' ? 'blocked' : 'rate_limited',
  spam_score: spam.score,
  flags_json: warning ? JSON.stringify(Object.assign({}, s.conv.flags_json || {}, { last_warning_ms: now })) : ''
} }];`),
    // Mark every message of the blocked/muted burst, not only the newest id:
    // older rows in the same batch would otherwise stay pending_process and be
    // re-run (and counted as failed recoveries) by the sweeper.
    dtUpdate('Update Spam Status', [5080, 780], 'eg_messages', [
      { keyName: 'conversation_id', condition: 'eq', keyValue: '={{ $json.chat_id }}' },
      { keyName: 'direction', condition: 'eq', keyValue: 'in' },
      { keyName: 'created_ms', condition: 'gte', keyValue: '={{ $json.window_start_ms }}' },
      { keyName: 'created_ms', condition: 'lte', keyValue: '={{ $json.now_ms }}' }
    ], {
      status: '={{ $json.status }}',
      spam_score: '={{ $json.spam_score }}',
      ai_mode: '={{ "spam" }}'
    }),
    dtUpdate('Release Spam Lease', [5320, 780], 'eg_conversations', [
      { keyName: 'conversation_id', condition: 'eq', keyValue: "={{ $('Spam Check').first().json.init.chatId }}" }
    ], {
      processing_owner: '',
      processing_expires_ms: 0,
      version: "={{ Number($('Inbound Row').first().json.conv.version || 0) + 1 }}"
    }),
    ifNode('IF Warning', [5080, 640], '={{ $json.warning }}', TRUE),
    http('Send Warning', [5320, 640], {
      url: "={{ $env.EG_INTERNAL_BASE_URL + '/webhook/eg-reply' }}",
      headers: { 'X-EG-Token': '={{ $env.EG_INTERNAL_TOKEN || $env.WEBHOOK_SHARED_SECRET }}' },
      bodyExpression: '={{ JSON.stringify($json.payload) }}',
      timeout: 30000,
      ignoreErrors: true
    }),
    dtUpdate('Mark Warning', [5560, 640], 'eg_conversations', [
      { keyName: 'conversation_id', condition: 'eq', keyValue: "={{ $('Spam Plan').first().json.payload.chatId }}" }
    ], {
      flags_json: "={{ $('Spam Plan').first().json.flags_json }}"
    }),
    ifNode('IF Spam Pause', [5080, 900], '={{ !!$json.pause }}', TRUE),
    dtUpdate('Pause Rate Limited', [5320, 900], 'eg_conversations', [
      { keyName: 'conversation_id', condition: 'eq', keyValue: '={{ $json.pause.conversation_id }}' }
    ], {
      ai_paused: '={{ $json.pause.ai_paused }}',
      pause_reason: '={{ $json.pause.pause_reason }}',
      paused_until_ms: '={{ $json.pause.paused_until_ms }}',
      updated_at: '={{ $json.pause.updated_at }}'
    }),

    ifNode('IF Throttle', [4840, 1060], "={{ $json.spam.action === 'throttle' }}", TRUE),
    waitNode('Throttle Wait', [5080, 1000], 20),

    // Deterministic Pre-Parse + KB detection (replaces external Jev HTTP call and
    // skips EG · 03 LLM extraction on greetings, KB FAQs, opt-outs, and clean answers).
    code('Pre-Parse', [5320, 1060], ['contracts', 'leadstate', 'kb'], `const s = $('Spam Check').first().json;
const text = String(s.init.text || '');
const state = EG.leadstate.load(s.conv.flags_json, s.student);
const decisions = EG.contracts.fallbackDecisions({ message: text, conversation: s.conv });
const parsed = text ? EG.leadstate.parseText(text) : { candidates: [], flags: {} };
const pendingCands = (text && state.pending) ? EG.leadstate.parsePending(text, state, state.pending) : [];
const topics = text ? EG.kb.detectTopics(text, 2) : [];
const trimmed = text.trim();
const wordCount = trimmed ? trimmed.split(/\\s+/).length : 0;
const nonGuaranteeDigits = /[\\d০-৯]/.test(trimmed.replace(/\\b(?:100|১০০|95|৯৫)\\s*%/g, ''));
const hasProfileCue = /(?<![a-z0-9\\u0980-\\u09ff])(hsc|ssc|bachelor|honours|hons|master|msc|bsc|bba|mba|phd|diploma|fazil|kamil|alim|dakhil|gpa|cgpa|ielts|toefl|pte|duolingo|topik|moi|eap|klp|name|naam|born|dob|jonmo|intake|এইচএসসি|এসএসসি|স্নাতক|অনার্স|মাস্টার্স|ডিপ্লোমা|ফাজিল|কামিল|আলিম|দাখিল|জিপিএ|সিজিপিএ|আইইএলটিএস|নাম|জন্ম)(?![a-z0-9\\u0980-\\u09ff])/i.test(trimmed);

const pendingKeys = state.pending
  ? (Array.isArray(state.pending.fields) && state.pending.fields.length ? state.pending.fields : (state.pending.key ? [state.pending.key] : []))
  : [];
const extractedSet = {};
for (const c of (parsed.candidates || []).concat(pendingCands || [])) {
  if (c && c.field) extractedSet[c.field] = true;
}
const allPendingMatched = pendingKeys.length > 0 && pendingKeys.every(function (k) {
  if (k === 'edu_snapshot') {
    return !!(extractedSet.last_education_gpa || extractedSet.last_education_year || extractedSet.hsc_gpa || extractedSet.bachelor_cgpa || extractedSet.ssc_gpa);
  }
  return !!extractedSet[k];
});

const llmConfigured = !!String($env.EG_LLM_BASE_URL || '').trim() && String($env.EG_EXTRACT_LLM_ENABLED || 'true') !== 'false';
const deterministicHit = (parsed.candidates || []).length > 0 || pendingCands.length > 0;
const isEmojiOnly = trimmed.length > 0 && /^[\\p{Emoji}\\p{Emoji_Component}\\s]+$/u.test(trimmed) && !/[a-z0-9\\u0980-\\u09ff]/i.test(trimmed);
const isOptOutText = /^(?:stop|unsubscribe|opt[\\s-]?out|remove me|no more messages|band koro|bondho koro|band kore dao)[.!]*$/i.test(trimmed)
  || /(?:do not|don'?t|please don'?t)\\s+(?:message|text|contact|call)\\s+me|(?:message|msg|mes+e?ge)\\s+(?:pathao|pathaben|deben|korben)\\s*na|আর\\s*মেসেজ\\s*(?:দেবেন|পাঠাবেন)\\s*না|মেসেজ\\s*পাঠাবেন\\s*না|বন্ধ\\s*করুন|unsubscribe|opt[\\s-]?out/i.test(trimmed);
const isClosing = topics.some(function (t) { return EG.kb && EG.kb.isClosingTopic(t); });
const isPureGreetingOrAck = (parsed.flags.greeting && wordCount <= 4 && !/\\?/.test(trimmed)) || parsed.flags.short_ack;
let skipReason = '';
if (!llmConfigured) skipReason = 'llm_disabled';
else if (s.init.kind === 'media' && !trimmed) skipReason = 'media_no_caption';
else if (!trimmed || isEmojiOnly) skipReason = 'empty_or_emoji';
else if (isOptOutText || isClosing || parsed.flags.asks_human || decisions.wantsHuman) skipReason = 'terminal_intent';
else if (isPureGreetingOrAck && !nonGuaranteeDigits && !hasProfileCue) skipReason = 'greeting_or_ack';
else if (topics.length > 0 && !nonGuaranteeDigits && !hasProfileCue && !deterministicHit) skipReason = 'kb_faq_only';
else if (allPendingMatched && wordCount <= 16 && !parsed.flags.correction_cue) skipReason = 'pending_matched_deterministically';
else if (!state.pending && deterministicHit && wordCount <= 10 && !parsed.flags.correction_cue) skipReason = 'short_deterministic_answer';
else if (!nonGuaranteeDigits && !hasProfileCue && !state.pending && wordCount <= 12) skipReason = 'short_warmup';

const needsLlm = !skipReason;
return [{ json: {
  needsLlm,
  skipReason,
  decisions,
  parsed,
  extractReq: needsLlm ? {
    chatId: s.init.chatId,
    conversation_id: s.init.chatId,
    message: text,
    student: s.student,
    pendingQuestion: (s.conv.last_question_keys || []).join(', '),
    language: s.conv.language || decisions.language || '',
    jev: decisions,
    preParsed: parsed
  } : null
} }];`),
    ifNode('IF Needs LLM', [5560, 1060], '={{ $json.needsLlm }}', TRUE),
    http('Extract Call', [5800, 980], {
      url: "={{ $env.EG_INTERNAL_BASE_URL + '/webhook/eg-extract' }}",
      headers: { 'X-EG-Token': '={{ $env.EG_INTERNAL_TOKEN || $env.WEBHOOK_SHARED_SECRET }}' },
      bodyExpression: '={{ JSON.stringify($json.extractReq) }}',
      timeout: 30000,
      ignoreErrors: true,
      maxTries: 2,
      waitBetweenTries: 800
    }),
    code('Parse Extract', [6040, 980], [], `function unwrap(v) {
  if (Array.isArray(v)) return v.length ? v[0] : {};
  if (v && v.body !== undefined) return v.body;
  return v || {};
}
const data = unwrap($json);
if (!data || data.error || data.ok === false) {
  return [{ json: { extraction: { ok: false, fields: {}, corrections: [], error: (data && data.error) || 'extract_failed' } } }];
}
return [{ json: { extraction: data } }];`),

    dtGet('Get Question Templates', [6280, 1060], 'eg_templates', [
      { keyName: 'active', condition: 'isTrue' }
    ], { returnAll: true }),
    dtGet('Get Complex Counselor', [6400, 1240], 'eg_counselors', [
      { keyName: 'email', condition: 'eq', keyValue: "={{ $env.EG_COMPLEX_COUNSELOR_EMAIL || 'nusrat@example.com' }}" }
    ], { returnAll: false, limit: 1 }),
    code('Turn', [6520, 1060], ['engine', 'state'], `const s = $('Spam Check').first().json;
const pre = $('Pre-Parse').first().json;
const jev = pre.decisions || {};
let ex = { ok: true, ai_mode: 'deterministic_only', fields: {}, corrections: [] };
if (pre.needsLlm) {
  try {
    const pe = $('Parse Extract').first().json;
    if (pe && pe.extraction) ex = pe.extraction;
  } catch (e) {}
}
let questionTemplates = [];
try { questionTemplates = $('Get Question Templates').all().map(function (i) { return i.json; }).filter(function (r) { return r && r.template_id; }); } catch (e) {}
let complexCounselor = {};
try { complexCounselor = $('Get Complex Counselor').first().json || {}; } catch (e) { complexCounselor = {}; }
const phoneFrom = function (v) {
  const t = String(v || '');
  if (/@lid/i.test(t)) return '';
  const d = t.replace(/[^0-9]/g, '');
  return d.length >= 10 ? d : '';
};
let conv = Object.assign({}, s.conv);
let student = Object.assign({}, s.student);
const state = EG.leadstate.load(conv.flags_json, student);
const lastMs = Number(conv.last_activity_ms || 0);
const isFirst = !conv.last_inbound_message_id || (s.init.now - lastMs > 8 * 60 * 60 * 1000);
const turn = EG.engine.runTurn({
  state: state,
  text: s.init.text,
  kind: s.init.kind,
  parsed: pre.parsed,
  extraction: ex,
  jev: jev,
  isFirst: isFirst,
  chatId: s.init.chatId,
  now: s.init.now,
  pending: state.pending,
  conversationLanguage: conv.language,
  questionTemplates: questionTemplates,
  counselorName: '',
  complexCounselorName: String(complexCounselor.name || ''),
  assignedCounselorId: String(student.assigned_counselor_id || ''),
  complexCounselorId: String(complexCounselor.counselor_id || ''),
  studentAge: student.age === null || student.age === undefined || student.age === '' ? null : Number(student.age),
  phoneFallback: phoneFrom(student.phone) || phoneFrom(s.init.chatId),
  needsPhone: String($env.EG_ASK_PHONE || 'true') !== 'false',
  packedQuestions: String($env.EG_PACK_QUESTIONS || 'false') === 'true'
});
conv.flags_json = Object.assign({}, conv.flags_json || {}, { lead: turn.state });
conv.language = turn.language;
conv.last_inbound_message_id = s.init.waId;
conv.last_activity_ms = s.init.now;
const pendingFields = turn.reply && turn.reply.fields && turn.reply.fields.length
  ? turn.reply.fields
  : (turn.reply && turn.reply.field ? [turn.reply.field] : []);
conv.pending_fields = pendingFields;
conv.last_question_keys = conv.pending_fields;
conv.last_affirmations = turn.state.last_affirmations || [];
conv.current_step = turn.action;
if (turn.action === 'human') {
  conv.state = 'human';
  conv.ai_paused = true;
  conv.pause_reason = turn.reason === 'complex_question' ? 'nusrat_handoff'
    : turn.reason === 'wrong_channel' ? 'wrong_channel'
    : 'user_requested';
  // A named handoff or a wrong-channel report is final: no timed resume.
  conv.paused_until_ms = (turn.reason === 'complex_question' || turn.reason === 'wrong_channel')
    ? 0
    : s.init.now + s.init.cfg.pauseHours * 3600000;
} else if (turn.action === 'final') {
  conv.state = 'evaluating';
} else if (turn.action === 'assigned') {
  conv.state = 'assigned';
} else if (turn.action === 'optout') {
  conv.state = 'closed';
  conv.current_step = 'opted_out';
  conv.ai_paused = true;
  conv.pause_reason = 'opted_out';
  conv.paused_until_ms = 0;
  conv.pending_fields = [];
  conv.last_question_keys = [];
  conv.flags_json.opted_out = true;
  conv.flags_json.opted_out_at_ms = s.init.now;
} else {
  conv.state = 'collecting';
}
student = EG.leadstate.toStudent(student, turn.state);
student.completeness = EG.profile.completeness(student, student.target_program);
const decision = {
  action: turn.action === 'final' ? 'evaluate'
    : turn.action === 'human' ? 'human'
    : turn.action === 'media' ? 'media'
    : turn.action === 'optout' ? 'optout'
    : turn.action === 'assigned' ? 'answer' : 'ask',
  reason: turn.reason || turn.action,
  question: turn.question || (turn.complex_handoff && turn.complex_handoff.question) || '',
  fields: conv.pending_fields
};
return [{ json: {
  init: s.init,
  student: student,
  studentRow: EG.profile.serializeStudent(student),
  conv: conv,
  prevConv: s.conv,
  decision: decision,
  turn: turn,
  jev: jev,
  extraction: ex,
  isFirst: isFirst
} }];`),
    ifNode('IF Question Template', [6760, 1240], "={{ !!($json.turn.reply && $json.turn.reply.template_id && $json.turn.reply.template_id !== 'engine') }}", TRUE),
    dtUpdate('Mark Question Template', [7000, 1240], 'eg_templates', [
      { keyName: 'template_id', condition: 'eq', keyValue: '={{ $("Turn").first().json.turn.reply.template_id }}' }
    ], {
      use_count: '={{ Number($("Turn").first().json.turn.reply.template_use_count || 0) + 1 }}',
      last_used_ms: '={{ Date.now() }}'
    }),

    // Only pre-save eg_students when EG · 05 Assign is about to read it (human / evaluate).
    // Normal ask / answer / media / optout turns save eg_students once in Save Student Final.
    ifNode('IF Needs Assign', [6760, 900], "={{ $json.decision.action === 'human' || $json.decision.action === 'evaluate' }}", TRUE),
    dtUpsert('Save Student', [7000, 620], 'eg_students', [
      { keyName: 'student_id', condition: 'eq', keyValue: '={{ $json.studentRow.student_id }}' }
    ], mapTableCols('eg_students', '$json.studentRow')),
    ifNode('IF Human', [7240, 620], '={{ $("Turn").first().json.decision.action }}', EQ, 'human'),

    // --- human ------------------------------------------------------------
    http('Assign Human', [7480, 460], {
      url: "={{ $env.EG_INTERNAL_BASE_URL + '/webhook/eg-assign' }}",
      headers: { 'X-EG-Token': '={{ $env.EG_INTERNAL_TOKEN || $env.WEBHOOK_SHARED_SECRET }}' },
      bodyExpression: "={{ JSON.stringify({ student_id: $('Turn').first().json.student.student_id, conversation_id: $('Turn').first().json.init.chatId, inbound_message_id: $('Turn').first().json.init.waId, program: $('Turn').first().json.student.target_program, assigned_by: 'human_request' }) }}",
      timeout: 30000,
      ignoreErrors: true
    }),
    code('Parse Human Assign', [7720, 460], [], `function unwrap(v) {
  if (Array.isArray(v)) return v.length ? v[0] : {};
  if (v && v.body !== undefined) return v.body;
  return v || {};
}
const d = unwrap($json);
return [{ json: d && d.action ? d : { action: 'error', error: 'assign_failed' } }];`),

    // --- evaluate -> eligibility -> assignment ----------------------------
    http('Eligibility Call', [7480, 660], {
      url: "={{ $env.EG_INTERNAL_BASE_URL + '/webhook/eg-eligibility' }}",
      headers: { 'X-EG-Token': '={{ $env.EG_INTERNAL_TOKEN || $env.WEBHOOK_SHARED_SECRET }}' },
      bodyExpression: "={{ JSON.stringify({ student: $('Turn').first().json.student, program_id: $('Turn').first().json.student.target_program }) }}",
      timeout: 30000,
      ignoreErrors: true
    }),
    code('Parse Eligibility', [7720, 660], [], `function unwrap(v) {
  if (Array.isArray(v)) return v.length ? v[0] : {};
  if (v && v.body !== undefined) return v.body;
  return v || {};
}
const d = unwrap($json);
if (!d || !d.category) {
  return [{ json: { eligibility: { category: 'Insufficient Information', summary: 'The preliminary check is temporarily unavailable.', missing_fields: [], universities: [], reasons: ['eligibility_failed'] } } }];
}
return [{ json: { eligibility: d } }];`),
    ifNode('IF Over Age', [7960, 500], "={{ (($json.eligibility && $json.eligibility.reasons) || []).includes('age_above') }}", TRUE),
    http('Assign Eval', [7960, 660], {
      url: "={{ $env.EG_INTERNAL_BASE_URL + '/webhook/eg-assign' }}",
      headers: { 'X-EG-Token': '={{ $env.EG_INTERNAL_TOKEN || $env.WEBHOOK_SHARED_SECRET }}' },
      bodyExpression: "={{ JSON.stringify({ student_id: $('Turn').first().json.student.student_id, conversation_id: $('Turn').first().json.init.chatId, inbound_message_id: $('Turn').first().json.init.waId, program: $('Turn').first().json.student.target_program, assigned_by: 'auto' }) }}",
      timeout: 30000,
      ignoreErrors: true
    }),
    code('Parse Eval Assign', [8200, 660], [], `function unwrap(v) {
  if (Array.isArray(v)) return v.length ? v[0] : {};
  if (v && v.body !== undefined) return v.body;
  return v || {};
}
const d = unwrap($json);
return [{ json: d && d.action ? d : { action: 'error', error: 'assign_failed' } }];`),

    // --- complex-question handoff / wrong-channel report ------------------
    ifNode('IF Handoff', [6640, 1240], "={{ $json.decision.action === 'human' && $json.decision.reason === 'complex_question' }}", TRUE),
    ifNode('IF Wrong Channel', [6860, 1320], "={{ $json.decision.action === 'human' && $json.decision.reason === 'wrong_channel' }}", TRUE),
    dtUpsert('Save Handoff Student', [6860, 1160], 'eg_students', [
      { keyName: 'student_id', condition: 'eq', keyValue: '={{ $json.studentRow.student_id }}' }
    ], mapTableCols('eg_students', '$json.studentRow')),
    http('Assign Handoff', [7100, 1160], {
      url: "={{ $env.EG_INTERNAL_BASE_URL + '/webhook/eg-assign' }}",
      headers: { 'X-EG-Token': '={{ $env.EG_INTERNAL_TOKEN || $env.WEBHOOK_SHARED_SECRET }}' },
      bodyExpression: "={{ JSON.stringify({ student_id: $('Turn').first().json.student.student_id, conversation_id: $('Turn').first().json.init.chatId, inbound_message_id: $('Turn').first().json.init.waId, program: $('Turn').first().json.student.target_program, assigned_by: 'handoff', counselor_email: ($env.EG_COMPLEX_COUNSELOR_EMAIL || 'nusrat@example.com'), reason: 'complex_question', question: ($('Turn').first().json.decision.question || ''), phone: ($('Turn').first().json.turn.phone || $('Turn').first().json.student.phone || '') }) }}",
      timeout: 30000,
      ignoreErrors: true
    }),
    ifNode('IF Handoff Assigned', [7340, 1300], "={{ $json.action === 'assign' && !!$json.assignment && !!$json.assignment.counselor_id }}", TRUE),
    code('Parse Handoff', [7340, 1160], [], `function unwrap(v) {
  if (Array.isArray(v)) return v.length ? v[0] : {};
  if (v && v.body !== undefined) return v.body;
  return v || {};
}
const d = unwrap($json);
return [{ json: d && d.action ? d : { action: 'error', error: 'handoff_failed' } }];`),
    dtUpsert('Save Wrong Student', [6860, 1480], 'eg_students', [
      { keyName: 'student_id', condition: 'eq', keyValue: '={{ $json.studentRow.student_id }}' }
    ], mapTableCols('eg_students', '$json.studentRow')),
    http('Notify Wrong Channel', [7100, 1480], {
      url: "={{ $env.EG_INTERNAL_BASE_URL + '/webhook/eg-counselor-notify' }}",
      headers: { 'X-EG-Token': '={{ $env.EG_INTERNAL_TOKEN || $env.WEBHOOK_SHARED_SECRET }}' },
      bodyExpression: "={{ JSON.stringify({ kind: 'wrong_channel', student_id: $('Turn').first().json.student.student_id, conversation_id: $('Turn').first().json.init.chatId, counselor_id: $('Turn').first().json.student.assigned_counselor_id, question: ($('Turn').first().json.decision.question || $('Turn').first().json.init.text || ''), phone: ($('Turn').first().json.turn.phone || $('Turn').first().json.student.phone || '') }) }}",
      timeout: 30000,
      ignoreErrors: true
    }),

    // --- single unified reply payload builder -----------------------------
    code('Build Reply Payload', [8440, 900], ['state', 'voice', 'profile', 'matcher'], `function nodeJson(name) {
  try { return $('' + name).first().json; } catch (e) { return null; }
}
const m = $('Turn').first().json;
const action = m.decision.action;
let student = Object.assign({}, m.student);
let conv = Object.assign({}, m.conv);
const recentTemplateIds = Array.isArray(m.prevConv && m.prevConv.recent_template_ids) ? m.prevConv.recent_template_ids : [];
const payload = {
  chatId: m.init.chatId,
  conversation_id: m.init.chatId,
  inbound_message_id: m.init.waId,
  language: m.turn.language,
  category: action === 'optout' ? 'opt_out' : 'engine',
  template_id: action === 'optout' ? 'engine' : ((m.turn.reply && m.turn.reply.template_id) || ''),
  recent_template_ids: recentTemplateIds,
  student: student,
  program: { program_id: student.target_program || '', name: student.target_program || '' },
  reply_text: (m.turn.reply && m.turn.reply.text) || '',
  is_summary: false,
  is_first: m.isFirst,
  packed: !!(m.turn.reply && m.turn.reply.packed),
  lead_state: m.turn.state,
  questions: (action === 'ask' && m.turn.reply && m.turn.reply.question) ? [m.turn.reply.question] : [],
  facts: { student_name: student.full_name || '', program: student.target_program || '' },
  summary: ''
};

if (action === 'human') {
  const humanReason = String((m.decision && m.decision.reason) || '');
  if (humanReason === 'wrong_channel') {
    // Assigned lead wrote to the bot channel: report it to the owner and stay
    // silent. Neither the bot nor the handoff counselor replies to this chat.
    conv = Object.assign({}, m.conv);
    conv.state = 'human';
    conv.ai_paused = true;
    conv.pause_reason = 'wrong_channel';
    conv.paused_until_ms = 0;
    conv.current_step = 'wrong_channel';
    conv.pending_fields = [];
    conv.last_question_keys = [];
    payload.student = student;
    payload.reply_text = '';
    payload.silent = true;
    payload.counselor = { name: '' };
    payload.facts = { next_step: 'Reported to the assigned counselor; no automatic reply.' };
  } else {
    const handed = nodeJson('Parse Handoff') || {};
    const humanAsg = nodeJson('Parse Human Assign') || {};
    const handoff = humanReason === 'complex_question';
    // Only a real assignment to a named counselor counts. A missing counselor,
    // a failed call, a busy lock or an existing owner falls back to the normal
    // Assign Human path, so the lead still gets an owner or a queued row.
    const handoffAssigned = !!(handed.action === 'assign' && handed.assignment && handed.assignment.counselor_id);
    const asg = handoffAssigned ? handed : (humanAsg.action ? humanAsg : handed);
    const settledHandoff = handoff && handoffAssigned;
    const handoffFailed = handoff && !settledHandoff;
    conv = EG.state.pause(conv, settledHandoff ? 'nusrat_handoff' : 'user_requested', m.init.now, m.init.cfg.pauseHours);
    if (settledHandoff) conv.paused_until_ms = 0;
    conv.state = 'human';
    conv.current_step = settledHandoff ? 'nusrat_handoff' : 'human';
    if (asg.assignment) {
      student.assigned_counselor_id = asg.assignment.counselor_id || '';
      student.assignment_status = asg.assignment.counselor_id ? 'assigned' : 'queued';
    }
    const counselor = asg.counselor || {};
    payload.student = student;
    payload.reply_text = payload.reply_text || (settledHandoff
      ? EG.voice.composeComplexHandoff(m.turn.state, { language: m.turn.language, counselorName: counselor.name || '' }).text
      : EG.voice.composeHandoff(m.turn.state, { language: m.turn.language }).text);
    if (handoffFailed) payload.reply_text = EG.voice.composeHandoff(m.turn.state, { language: m.turn.language }).text;
    payload.counselor = { name: counselor.name || '' };
    payload.facts = {
      counselor_name: counselor.name || '',
      next_step: settledHandoff ? 'The lead was handed to the complex-question counselor.' : 'A counselor will reply here.'
    };
  }
} else if (action === 'evaluate') {
  const elWrap = nodeJson('Parse Eligibility') || {};
  const el = elWrap.eligibility || { category: 'Insufficient Information', summary: '', missing_fields: [], universities: [], reasons: [], shortlist: [] };
  const reasons = Array.isArray(el.reasons) ? el.reasons : [];
  const ageOver = reasons.indexOf('age_above') > -1;
  const ageLimit = Number((el.age_gate && el.age_gate.limit) || 30);
  const asg = ageOver ? {} : (nodeJson('Parse Eval Assign') || {});
  const counselor = asg.counselor || {};
  const assigned = !ageOver && !!(asg.assignment && asg.assignment.counselor_id);
  const queued = !ageOver && !!(asg.assignment && !asg.assignment.counselor_id);
  const assignState = ageOver ? 'age_declined' : (assigned ? 'assigned' : (queued ? 'queued' : 'failed'));
  student.assigned_counselor_id = assigned ? (asg.assignment.counselor_id || '') : '';
  student.assignment_status = ageOver ? 'not_eligible' : assignState;
  if (ageOver) {
    // A hard age rejection is not a real lead: no counselor, no follow-up.
    conv.state = 'closed';
    conv.current_step = 'age_declined';
    conv.ai_paused = true;
    conv.pause_reason = 'not_eligible';
    conv.paused_until_ms = 0;
    conv.pending_fields = [];
    conv.last_question_keys = [];
  } else {
    conv.state = assigned ? 'assigned' : 'advising';
    conv.current_step = assigned ? 'assigned' : ('assignment_' + assignState);
  }
  let text = EG.voice.composeFinal(m.turn.state, {
    language: m.turn.language,
    counselorName: assigned ? (counselor.name || '') : '',
    eligibilityCategory: el.category,
    assignmentState: assignState,
    ageOver: ageOver,
    ageLimit: ageLimit
  }).text;
  const topics = (m.turn.topics && m.turn.topics.length) ? m.turn.topics : (m.turn.topic ? [m.turn.topic] : []);
  if (topics.length) {
    const ans = EG.voice.composeAnswer(m.turn.state, topics, null, { language: m.turn.language });
    if (ans && ans.text) text = ans.text + String.fromCharCode(10, 10) + text;
  }
  const shortlistText = ageOver ? '' : EG.matcher.describe(el.shortlist, m.turn.language, { fx: { bdtPerKrw: Number($env.EG_FX_BDT_PER_KRW || 0) || null } });
  if (shortlistText) {
    const shortlistLabel = m.turn.language === 'bn' ? 'সম্ভাব্য বিশ্ববিদ্যালয় (শীট থেকে)' : m.turn.language === 'banglish' ? 'Possible universities (sheet theke)' : 'Suggested universities';
    text = text + String.fromCharCode(10, 10) + shortlistLabel + ': ' + shortlistText;
  }
  student.eligibility_status = el.category;
  student.eligibility_json = JSON.stringify(el);
  payload.student = student;
  payload.reply_text = text;
  payload.is_summary = true;
  payload.questions = [];
  payload.missing = el.missing_fields || [];
  payload.eligibility = { category: el.category, summary: el.summary, universities: el.universities, reasons: el.reasons, shortlist: el.shortlist || [], age_gate: el.age_gate || null };
  payload.counselor = { name: assigned ? (counselor.name || '') : '' };
  payload.facts = {
    student_name: student.full_name || '',
    program: student.target_program || '',
    eligibility_category: el.category,
    eligibility_summary: el.summary,
    counselor_name: assigned ? (counselor.name || '') : '',
    shortlist: shortlistText,
    next_step: ageOver
      ? 'The age limit applies; no counselor handoff was made.'
      : (assigned
        ? (counselor.name ? counselor.name + ' will message you here.' : 'A counselor will message you here.')
        : (assignState === 'queued'
          ? 'Our team will assign a counselor and message you here.'
          : 'Our team has your profile and will assign a counselor.'))
  };
  payload.summary = el.summary;
} else if (action === 'optout') {
  payload.reply_text = payload.reply_text || EG.voice.composeOptOut({ language: m.turn.language }).text;
  payload.questions = [];
  payload.facts = {};
} else if (action === 'media') {
  payload.facts = {};
}

return [{ json: { payload, student, conv, prevConv: m.prevConv, init: m.init, decision: m.decision, turn: m.turn, extraction: m.extraction } }];`),

    // --- shared reply + persistence --------------------------------------
    // Re-read the conversation right before replying: a human takeover or an
    // admin pause that landed while this turn was running must silence the reply.
    dtGet('Recheck Pause', [8560, 900], 'eg_conversations', [
      { keyName: 'conversation_id', condition: 'eq', keyValue: "={{ $('Build Reply Payload').first().json.payload.chatId }}" }
    ], { returnAll: false, limit: 1 }),
    code('Reply Gate', [8680, 900], [], `const built = $('Build Reply Payload').first().json;
const payload = Object.assign({}, built.payload);
let row = {};
try { row = $input.first().json || {}; } catch (e) { row = {}; }
const reason = String(row.pause_reason || '');
const tookOver = row.conversation_id && row.ai_paused === true && ['human_takeover', 'admin', 'admin_closed'].indexOf(reason) > -1;
if (payload.silent !== true && tookOver) payload.silent = true;
return [{ json: { payload, silent: payload.silent === true, took_over: tookOver, pause_reason: reason } }];`),
    ifNode('IF Silent', [8800, 1080], '={{ $json.payload && $json.payload.silent === true }}', TRUE),
    code('Skip Reply', [8800, 1080], [], `return [{ json: { sent: false, silent: true, text: '', template_id: '', error: '' } }];`),
    http('Reply Call', [8680, 900], {
      url: "={{ $env.EG_INTERNAL_BASE_URL + '/webhook/eg-reply' }}",
      headers: { 'X-EG-Token': '={{ $env.EG_INTERNAL_TOKEN || $env.WEBHOOK_SHARED_SECRET }}' },
      bodyExpression: '={{ JSON.stringify($json.payload) }}',
      timeout: 45000,
      ignoreErrors: true
    }),
    code('Parse Reply Result', [8920, 900], [], `function unwrap(v) {
  if (Array.isArray(v)) return v.length ? v[0] : {};
  if (v && v.body !== undefined) return v.body;
  return v || {};
}
const d = unwrap($json);
return [{ json: d && d.sent !== undefined ? d : { sent: false, error: 'reply_failed' } }];`),
    code('Finalize', [9160, 900], ['state', 'profile'], `function nodeJson(name) {
  try { return $('' + name).first().json; } catch (e) { return null; }
}
const built = nodeJson('Build Reply Payload');
const result = $json || {};
const now = built && built.init ? built.init.now : Date.now();
let conv = built ? Object.assign({}, built.conv) : {};
let student = built ? Object.assign({}, built.student) : {};
if (!built) return [{ json: { error: 'no_build_payload' } }];
const silent = result.silent === true;
const sendFailed = result.sent !== true;
if (silent) {
  // Intentional no-send (wrong-channel report): keep the paused conversation
  // and do not record an outbound message or an error.
} else if (!sendFailed) {
  conv = EG.state.recordOutbound(conv, result.text || '', result.template_id || '', now);
} else {
  const action = built.decision ? String(built.decision.action || '') : '';
  const mustPersist = action === 'optout' || action === 'human';
  if (!mustPersist) conv = Object.assign({}, built.prevConv);
  conv.last_error = String(result.error || 'send_failed').slice(0, 300);
}
conv.last_inbound_message_id = built.init.waId;
conv.last_activity_ms = now;
conv.processing_owner = '';
conv.processing_expires_ms = 0;
conv.version = Number(conv.version || 0) + 1;
student.updated_at = new Date(now).toISOString();
const spam = (function () { try { return $('Spam Check').first().json.spam; } catch (e) { return { score: 0 }; } })();
const leadState = built.turn && built.turn.state ? built.turn.state : null;
const obs = (built.turn && built.turn.observability) || {};
const fieldCount = leadState && leadState.fields
  ? Object.keys(leadState.fields).filter(function (k) {
      const e = leadState.fields[k];
      const v = e && typeof e === 'object' && Object.prototype.hasOwnProperty.call(e, 'value') ? e.value : e;
      return v !== null && v !== undefined && v !== '' && !(Array.isArray(v) && !v.length);
    }).length
  : 0;
return [{ json: {
  convRow: EG.state.serializeConversation(conv),
  studentRow: EG.profile.serializeStudent(student),
  message: {
    message_id: built.init.waId,
    conversation_id: built.init.chatId,
    window_start_ms: Math.max(0, Math.min(Number(built.init.ts || now), now) - 120000),
    created_ms: now,
    status: silent ? 'skipped' : (result.sent === true ? 'processed' : 'failed'),
    spam_score: spam.score || 0,
    ai_mode: result.ai_mode || '',
    template_id: result.template_id || '',
    error: silent ? '' : String(result.error || '').slice(0, 500)
  },
  turnRow: {
    turn_id: String(built.init.waId || ('turn-' + now)),
    conversation_id: String(built.init.chatId || ''),
    message_id: String(built.init.waId || ''),
    language: String(built.conv && built.conv.language || ''),
    action: built.decision ? String(built.decision.action) : '',
    stage: String(conv.state || ''),
    fields_collected: fieldCount,
    fields_missing: Array.isArray(conv.pending_fields) ? conv.pending_fields.length : 0,
    sent: result.sent === true,
    ai_mode: String(obs.ai_mode || (built.extraction && built.extraction.ai_mode) || result.ai_mode || ''),
    candidate_sources: JSON.stringify(obs.candidate_sources || (built.turn && built.turn.candidate_sources) || []),
    applied: JSON.stringify(obs.applied || (built.turn && built.turn.applied) || []),
    rejected: JSON.stringify(obs.rejected || (built.turn && built.turn.rejected) || []),
    conflicts: JSON.stringify(obs.conflicts || (built.turn && built.turn.conflicts) || []),
    ask_count: Number(obs.ask_count !== undefined ? obs.ask_count : (built.turn && built.turn.ask_count) || 0),
    created_ms: now,
    created_at: new Date(now).toISOString()
  },
  action: built.decision ? built.decision.action : '',
  reason: built.decision ? built.decision.reason : '',
  sent: result.sent === true,
  // The version this execution leased. Save Conversation Final only updates
  // when the stored row still has this version, so a human takeover, an admin
  // command or another turn that landed mid-flight is never overwritten.
  convVersionExpected: Number((built.conv && built.conv.version) || 0)
} }];`),
    // --- lead forwarding (outbound POST, never blocks the reply) -----------
    code('Build Lead Sync', [9400, 1140], ['leadforward'], `function nodeJson(name) {
  try { return $('' + name).first().json; } catch (e) { return null; }
}
const built = nodeJson('Build Reply Payload');
const f = nodeJson('Finalize') || {};
const student = built ? built.student : {};
let el = {};
try { el = JSON.parse(student.eligibility_json || '{}'); } catch (e) { el = {}; }
const baseAction = String(f.reason || f.action || (built && built.decision && built.decision.reason) || (built && built.decision && built.decision.action) || '');
const alreadyLead = !!(student.assignment_status || student.assigned_counselor_id || student.eligibility_status);
// A complex-question handoff is a real lead only once the age rule can be
// confirmed: never forward an unknown-age or over-30 handoff to the CRM.
const complexHandoff = baseAction === 'complex_question';
const handoffDob = String(student.date_of_birth || '');
const handoffAge = handoffDob ? EG.util.ageFromDob(handoffDob, Date.now()) : EG.util.int(student.age, null);
const handoffAgeOk = handoffAge !== null && handoffAge <= (EG.util.MAX_LEAD_AGE || 30);
if (complexHandoff && !handoffAgeOk) return [];
const action = complexHandoff ? 'complex_question' : ((baseAction === 'final' || baseAction === 'human') ? baseAction : (alreadyLead ? 'update' : baseAction));
const actions = String($env.EG_LEAD_SYNC_ON || 'final,update').split(',').map((s) => s.trim()).filter(Boolean);
if (complexHandoff && actions.indexOf('complex_question') < 0) actions.push('complex_question');
const check = EG.leadforward.shouldForward({
  enabled: String($env.EG_LEAD_SYNC_ENABLED || 'true') !== 'false',
  actions: actions,
  action: action,
  student,
  eligibility: el
});
if (!check.ok) return [];
return [{ json: {
  student,
  conversation: built ? built.conv : {},
  eligibility: {
    category: student.eligibility_status || el.category || '',
    summary: el.summary || '',
    universities: el.universities || [],
    reasons: el.reasons || [],
    shortlist: el.shortlist || []
  },
  assignment: {
    counselor_id: student.assigned_counselor_id || '',
    status: student.assignment_status || ''
  },
  counselor: {},
  source: String($env.EG_LEAD_SOURCE_SLUG || 'whatsapp'),
  campaign: String($env.EG_LEAD_CAMPAIGN || ''),
  branch: String($env.EG_LEAD_BRANCH_REF || ''),
  collected_by: String($env.EG_LEAD_COLLECTED_BY_REF || ''),
  trigger: action === 'update' ? 'orchestrator_update' : 'orchestrator'
} }];`),
    http('Lead Sync Call', [9640, 1140], {
      url: "={{ $env.EG_INTERNAL_BASE_URL + '/webhook/eg-lead-sync' }}",
      headers: { 'X-EG-Token': '={{ $env.EG_INTERNAL_TOKEN || $env.WEBHOOK_SHARED_SECRET }}' },
      bodyExpression: '={{ JSON.stringify($json) }}',
      timeout: 20000,
      ignoreErrors: true
    }),
    dtUpdate('Save Conversation Final', [9400, 740], 'eg_conversations', [
      { keyName: 'conversation_id', condition: 'eq', keyValue: '={{ $("Finalize").first().json.convRow.conversation_id }}' },
      { keyName: 'version', condition: 'eq', keyValue: '={{ $("Finalize").first().json.convVersionExpected }}' }
    ], mapTableCols('eg_conversations', '$("Finalize").first().json.convRow'), { continueOnFail: true }),
    dtUpsert('Save Student Final', [9400, 880], 'eg_students', [
      { keyName: 'student_id', condition: 'eq', keyValue: '={{ $("Finalize").first().json.studentRow.student_id }}' }
    ], mapTableCols('eg_students', '$("Finalize").first().json.studentRow'), { continueOnFail: true }),
    dtUpdate('Update Inbound Final', [9400, 1000], 'eg_messages', [
      { keyName: 'conversation_id', condition: 'eq', keyValue: "={{ $('Finalize').first().json.message.conversation_id }}" },
      { keyName: 'direction', condition: 'eq', keyValue: 'in' },
      { keyName: 'created_ms', condition: 'gte', keyValue: "={{ $('Finalize').first().json.message.window_start_ms }}" },
      { keyName: 'created_ms', condition: 'lte', keyValue: "={{ $('Finalize').first().json.message.created_ms }}" }
    ], {
      status: "={{ $('Finalize').first().json.message.status }}",
      spam_score: "={{ $('Finalize').first().json.message.spam_score }}",
      ai_mode: "={{ $('Finalize').first().json.message.ai_mode }}",
      template_id: "={{ $('Finalize').first().json.message.template_id }}",
      error: "={{ $('Finalize').first().json.message.error }}"
    }, { continueOnFail: true }),
    dtInsert('Save Turn', [9400, 600], 'eg_turns', mapTableCols('eg_turns', '$("Finalize").first().json.turnRow'), { continueOnFail: true })
  ];

  return workflow('EG · 02 Orchestrator', nodes, [
    ['Orchestrator Webhook', 'Init'],
    ['Init', 'IF Authorized'],
    ['IF Authorized', 'Respond Unauthorized', 1],
    ['IF Authorized', 'Get Conversation', 0],
    ['Get Conversation', 'Get Student'],
    ['Get Student', 'Hydrate'],
    ['Hydrate', 'IF Duplicate'],
    ['IF Duplicate', 'Respond Duplicate', 0],
    ['IF Duplicate', 'IF Manager On Duty', 1],
    ['IF Manager On Duty', 'Respond Manager Duty', 0],
    ['IF Manager On Duty', 'IF Paused', 1],
    ['IF Paused', 'Paused Handle', 0],
    ['Paused Handle', 'IF Paused Action'],
    ['IF Paused Action', 'Save Paused Student', 0],
    ['IF Paused Action', 'Respond Paused', 1],
    ['Save Paused Student', 'Notify Paused Update'],
    ['Notify Paused Update', 'IF Paused Reply'],
    ['IF Paused Reply', 'Paused Reply Call', 0],
    ['IF Paused Reply', 'Respond Paused', 1],
    ['Paused Reply Call', 'Respond Paused'],
    ['IF Paused', 'IF Busy', 1],
    ['IF Busy', 'Respond Busy', 0],
    ['IF Busy', 'IF New Conversation', 1],
    ['IF New Conversation', 'Seed Conversation', 0],
    ['Seed Conversation', 'Insert Conversation'],
    ['Insert Conversation', 'Inbound Row'],
    ['IF New Conversation', 'Lease Plan', 1],
    ['Lease Plan', 'Acquire Lease'],
    ['Acquire Lease', 'Check Lease'],
    ['Check Lease', 'IF Acquired'],
    ['IF Acquired', 'Inbound Row', 0],
    ['IF Acquired', 'Respond Lost Lease', 1],
    ['Inbound Row', 'IF Persist Needed'],
    ['IF Persist Needed', 'Insert Inbound', 0],
    ['IF Persist Needed', 'Respond Accepted', 1],
    ['Insert Inbound', 'Respond Accepted'],
    ['Respond Accepted', 'Get Recent'],
    ['Get Recent', 'Get Global Recent'],
    ['Get Global Recent', 'Spam Check'],
    ['Spam Check', 'IF Spam Stop'],
    ['IF Spam Stop', 'Spam Plan', 0],
    ['IF Spam Stop', 'IF Throttle', 1],
    ['Spam Plan', 'Update Spam Status'],
    ['Spam Plan', 'IF Warning'],
    ['IF Warning', 'Send Warning', 0],
    ['Send Warning', 'Mark Warning'],
    ['Spam Plan', 'IF Spam Pause'],
    ['IF Spam Pause', 'Pause Rate Limited', 0],
    ['Spam Plan', 'Release Spam Lease'],
    ['IF Throttle', 'Throttle Wait', 0],
    ['IF Throttle', 'Pre-Parse', 1],
    ['Throttle Wait', 'Pre-Parse'],
    ['Pre-Parse', 'IF Needs LLM'],
    ['IF Needs LLM', 'Extract Call', 0],
    ['IF Needs LLM', 'Get Question Templates', 1],
    ['Extract Call', 'Parse Extract'],
    ['Parse Extract', 'Get Question Templates'],
    ['Get Question Templates', 'Get Complex Counselor'],
    ['Get Complex Counselor', 'Turn'],
    ['Turn', 'IF Handoff'],
    ['IF Handoff', 'Save Handoff Student', 0],
    ['IF Handoff', 'IF Wrong Channel', 1],
    ['Save Handoff Student', 'Assign Handoff'],
    ['Assign Handoff', 'Parse Handoff'],
    ['Parse Handoff', 'IF Handoff Assigned'],
    ['IF Handoff Assigned', 'Build Reply Payload', 0],
    ['IF Handoff Assigned', 'Assign Human', 1],
    ['IF Wrong Channel', 'Save Wrong Student', 0],
    ['IF Wrong Channel', 'IF Question Template', 1],
    ['IF Wrong Channel', 'IF Needs Assign', 1],
    ['Save Wrong Student', 'Notify Wrong Channel'],
    ['Notify Wrong Channel', 'Build Reply Payload'],
    ['IF Question Template', 'Mark Question Template', 0],
    ['IF Needs Assign', 'Save Student', 0],
    ['IF Needs Assign', 'Build Reply Payload', 1],
    ['Save Student', 'IF Human'],
    ['IF Human', 'Assign Human', 0],
    ['Assign Human', 'Parse Human Assign'],
    ['Parse Human Assign', 'Build Reply Payload'],
    ['IF Human', 'Eligibility Call', 1],
    ['Eligibility Call', 'Parse Eligibility'],
    ['Parse Eligibility', 'IF Over Age'],
    ['IF Over Age', 'Build Reply Payload', 0],
    ['IF Over Age', 'Assign Eval', 1],
    ['Assign Eval', 'Parse Eval Assign'],
    ['Parse Eval Assign', 'Build Reply Payload'],
    ['Build Reply Payload', 'Recheck Pause'],
    ['Recheck Pause', 'Reply Gate'],
    ['Reply Gate', 'IF Silent'],
    ['IF Silent', 'Skip Reply', 0],
    ['IF Silent', 'Reply Call', 1],
    ['Skip Reply', 'Finalize'],
    ['Reply Call', 'Parse Reply Result'],
    ['Parse Reply Result', 'Finalize'],
    ['Finalize', 'Save Turn'],
    ['Finalize', 'Save Conversation Final'],
    ['Finalize', 'Save Student Final'],
    ['Finalize', 'Update Inbound Final'],
    ['Finalize', 'Build Lead Sync'],
    ['Build Lead Sync', 'Lead Sync Call']
  ]);
}

// ===========================================================================
//  EG · 03 Extract
// ===========================================================================
function buildExtract() {
  const nodes = [
    sticky([40, 20], `## EG · 03 Extract

Receives one message plus the known profile and Jev decisions.

* Calls the OpenAI-compatible model with \`response_format: json_object\`.
* Validates every field against the profile schema.
* One repair retry on invalid JSON.
* If the model fails entirely, returns a small deterministic extraction
  (GPA, IELTS/TOEFL/PTE/Duolingo, TOPIK, programme, intake) instead of blocking
  the conversation.
* Never invents a value. Low-confidence values stay out of the profile.`, 640, 440),
    webhook('Extract Webhook', [40, 480], 'eg-extract', 'lastNode', 'eg-extract'),
    code('Init', [280, 480], ['util'], `const expected = String($env.WEBHOOK_SHARED_SECRET || '');
const internal = String($env.EG_INTERNAL_TOKEN || '');
const h = $json.headers || {};
const got = String(h['x-eg-token'] || h['X-EG-Token'] || '');
const authorized = (expected.length > 0 && EG.util.safeEqual(got, expected))
  || (internal.length > 0 && EG.util.safeEqual(got, internal));
const b = $json.body || {};
return [{ json: {
  authorized,
  chatId: String(b.chatId || ''),
  conversation_id: String(b.conversation_id || b.chatId || ''),
  message: String(b.message || ''),
  student: b.student || {},
  pendingQuestion: String(b.pendingQuestion || ''),
  language: String(b.language || ''),
  jev: b.jev || {},
  preParsed: b.preParsed || null
} }];`),
    ifNode('IF Authorized', [520, 480], '={{ $json.authorized }}', TRUE),
    code('Unauthorized', [760, 340], [], `return [{ json: { error: 'unauthorized' } }];`),
    code('Build Prompt', [760, 480], ['contracts'], `const it = $('Init').first().json;
const p = EG.contracts.buildExtractionPrompt({
  message: it.message,
  student: it.student,
  pendingQuestion: it.pendingQuestion,
  language: it.language,
  model: String($env.EG_LLM_MODEL || '')
});
return [{ json: { body: p.body, system: p.system, user: p.user, init: it } }];`),
    // 12 s per model call, no HTTP-level retry: EG · 03 does its own repair
    // retry, so the worst case (12 + 12 s) stays inside the orchestrator's 30 s
    // Extract Call. Before, 30 s x retries here outlived the caller and left
    // orphaned runs still spending tokens after the turn had moved on.
    http('LLM Call', [1000, 480], {
      url: "={{ $env.EG_LLM_BASE_URL + '/v1/chat/completions' }}",
      headers: {
        Authorization: "={{ 'Bearer ' + $env.EG_LLM_API_KEY }}",
        'Content-Type': 'application/json',
        'x-opencode-session': "={{ String($env.EG_LLM_SESSION_PREFIX || 'eg') + '-' + $json.init.conversation_id }}"
      },
      bodyExpression: '={{ JSON.stringify($json.body) }}',
      timeout: 12000,
      ignoreErrors: true
    }),
    code('Parse', [1240, 480], ['contracts'], `function unwrap(v) {
  if (Array.isArray(v)) return v.length ? v[0] : {};
  if (v && v.body !== undefined) return v.body;
  return v || {};
}
const raw = unwrap($json);
if (raw.error) return [{ json: { retry: true, error: 'upstream: ' + String(raw.error.message || raw.error), extraction: null } }];
const choice = raw.choices && raw.choices[0];
const content = choice && choice.message ? choice.message.content : '';
if (!content) return [{ json: { retry: true, error: 'empty_content', extraction: null } }];
let cleaned = String(content).split(String.fromCharCode(96).repeat(3)).join('').trim();
if (cleaned.slice(0, 4).toLowerCase() === 'json') cleaned = cleaned.slice(4).trim();
let parsed = null;
try { parsed = JSON.parse(cleaned); } catch (e) { return [{ json: { retry: true, error: 'json_parse', extraction: null } }]; }
if (!parsed || typeof parsed !== 'object') return [{ json: { retry: true, error: 'not_object', extraction: null } }];
if (!parsed.fields && !parsed.language && !parsed.intent) return [{ json: { retry: true, error: 'empty_object', extraction: null } }];
const extraction = EG.contracts.validateExtraction(parsed);
return [{ json: { retry: false, error: '', extraction } }];`),
    code('Union Parse+Deterministic', [1360, 600], ['contracts', 'leadstate', 'profile'], `// Always-run deterministic union: the code parser must never be suppressed
// by an empty model answer. Run leadstate.parseText on every message, merge its
// candidates with the model extraction, and mark empty-but-plausible answers as
// retry-worthy.
const it = $('Build Prompt').first().json.init;
const model = $json || {};
const extraction = model.extraction || null;
const text = String(it.message || '');

// 1. Reuse Pre-Parse deterministic candidates when supplied by EG · 02,
//    or compute parseText locally on direct /webhook/eg-extract calls.
let det = (it.preParsed && Array.isArray(it.preParsed.candidates)) ? it.preParsed : null;
if (!det) {
  det = { candidates: [], flags: {} };
  try { det = EG.leadstate.parseText(text); } catch (e) { /* parser must never break the turn */ }
}

// 2. Union: model fields first (validated), then code candidates the model missed.
const out = Object.assign({}, extraction || {});
out.fields = Object.assign({}, (extraction && extraction.fields) || {});
out.errors = (extraction && extraction.errors) ? extraction.errors.slice() : [];
out.notes = (extraction && extraction.notes) ? String(extraction.notes) : '';
const modelFieldCount = Object.keys(out.fields).length;

// Alias map: common model key names -> profile field names.
const ALIAS = {
  full_name: 'name', student_name: 'name',
  target_intake: 'intake', planned_intake: 'intake',
  date_of_birth: 'dob', birth_date: 'dob',
  phone_number: 'phone', mobile: 'phone',
  target_program: 'programme_level', program: 'programme_level',
  subject: 'programme_field', major: 'programme_field',
  english: 'language', english_test: 'language'
};
for (const k of Object.keys(ALIAS)) {
  if (out.fields[k] !== undefined && out.fields[ALIAS[k]] === undefined) {
    out.fields[ALIAS[k]] = out.fields[k];
    delete out.fields[k];
  }
}

// 3. Code candidates fill gaps; the model wins only when it produced a value.
const fieldSources = {};
for (const k of Object.keys(out.fields)) {
  if (out.fields[k] !== undefined && out.fields[k] !== null && out.fields[k] !== '') fieldSources[k] = 'model';
}
const codeByField = {};
for (const c of (det.candidates || [])) {
  if (!c || !c.field) continue;
  if (codeByField[c.field] === undefined) codeByField[c.field] = c;
}
for (const field of Object.keys(codeByField)) {
  if (out.fields[field] === undefined || out.fields[field] === null || out.fields[field] === '') {
    out.fields[field] = codeByField[field].value;
    fieldSources[field] = 'parseText';
  }
}

// 4. Empty-but-plausible answers are retry-worthy: the model returned nothing
//    while the text clearly carries facts (digits, level words, a date…).
const hasFacts = /[\\d০-৯]/.test(text) || /(?<![a-z0-9\\u0980-\\u09ff])(hsc|ssc|bachelor|master|msc|bsc|bba|mba|phd|diploma|gpa|cgpa|ielts|toefl|pte|duolingo|topik|name|born|dob|intake|january|february|march|april|may|june|july|august|september|october|november|december|এইচএসসি|এসএসসি|স্নাতক|স্নাতকোত্তর|মাস্টার্স|ডিপ্লোমা|পিএইচডি|জিপিএ|সিজিপিএ)(?![a-z0-9\\u0980-\\u09ff])/i.test(text);
const looksGreeting = /^(hi|hello|hey|salam|assalam(?:u alaikum)?|good (?:morning|afternoon|evening))\\b/i.test(text.trim());
const retryWorthy = modelFieldCount === 0 && Object.keys(out.fields).length === 0 && hasFacts && !looksGreeting;

// 5. If the model failed outright, keep the existing fallback contract.
if (!extraction && Object.keys(out.fields).length === 0) {
  const detExtract = EG.profile.deterministicExtract(text);
  out.fields = detExtract.fields || {};
  for (const k of Object.keys(out.fields)) fieldSources[k] = 'fallback';
  out.notes = (out.notes ? out.notes + ' | ' : '') + 'deterministic fallback';
}

if (retryWorthy && modelFieldCount === 0) {
  out.notes = (out.notes ? out.notes + ' | ' : '') + 'empty model answer with facts in text';
}
// Retry only when there is still something to gain: a failed model with no code
// fields, or a valid-but-empty model answer while the text clearly has facts.
const modelFailed = model.retry === true;
const codeFound = Object.keys(out.fields).length > 0;
return [{ json: { retry: modelFailed ? !codeFound : retryWorthy, error: model.error || '', extraction: out, field_sources: fieldSources } }];`),
    ifNode('IF Retry', [1480, 480], '={{ $json.retry }}', TRUE),
    code('Build Retry', [1720, 380], [], `const prev = $('Parse').first().json;
const first = $('Build Prompt').first().json;
const body = Object.assign({}, first.body);
body.messages = (first.body.messages || []).concat([
  { role: 'user', content: 'Your previous output was invalid (' + String(prev.error || 'unknown') + '). Return ONLY the JSON object described in the system prompt. No markdown.' }
]);
return [{ json: { body, init: first.init } }];`),
    http('LLM Retry', [1960, 380], {
      url: "={{ $env.EG_LLM_BASE_URL + '/v1/chat/completions' }}",
      headers: {
        Authorization: "={{ 'Bearer ' + $env.EG_LLM_API_KEY }}",
        'Content-Type': 'application/json',
        'x-opencode-session': "={{ String($env.EG_LLM_SESSION_PREFIX || 'eg') + '-' + $json.init.conversation_id }}"
      },
      bodyExpression: '={{ JSON.stringify($json.body) }}',
      timeout: 12000,
      ignoreErrors: true
    }),
    code('Parse Retry', [2200, 380], ['contracts'], `function unwrap(v) {
  if (Array.isArray(v)) return v.length ? v[0] : {};
  if (v && v.body !== undefined) return v.body;
  return v || {};
}
const raw = unwrap($json);
const choice = raw.choices && raw.choices[0];
const content = choice && choice.message ? choice.message.content : '';
if (!content) return [{ json: { retry: false, error: 'empty_retry', extraction: null } }];
let cleaned = String(content).split(String.fromCharCode(96).repeat(3)).join('').trim();
if (cleaned.slice(0, 4).toLowerCase() === 'json') cleaned = cleaned.slice(4).trim();
let parsed = null;
try { parsed = JSON.parse(cleaned); } catch (e) { return [{ json: { retry: false, error: 'retry_parse', extraction: null } }]; }
return [{ json: { retry: false, error: '', extraction: EG.contracts.validateExtraction(parsed) } }];`),
    code('Finalize', [2440, 480], ['contracts'], `function nodeJson(name) {
  try { return $('' + name).first().json; } catch (e) { return null; }
}
const it = $('Build Prompt').first().json.init;
const union = nodeJson('Union Parse+Deterministic');
const retry = nodeJson('Parse Retry');
// Base = the always-run union (code candidates + first model attempt).
let extraction = union && union.extraction ? union.extraction : null;
const fieldSources = Object.assign({}, (union && union.field_sources) || {});
let mode = Object.values(fieldSources).some((v) => v === 'model') ? 'hybrid' : (Object.keys(fieldSources).length ? 'deterministic' : 'hybrid');
// A successful retry wins field-by-field; code fields stay as the base.
if (retry && retry.extraction && Object.keys(retry.extraction.fields || {}).length) {
  const base = extraction || { fields: {}, errors: [], notes: '' };
  extraction = Object.assign({}, base, retry.extraction);
  extraction.fields = Object.assign({}, base.fields || {}, retry.extraction.fields);
  for (const k of Object.keys(retry.extraction.fields)) fieldSources[k] = 'model';
  mode = 'hybrid';
}
const parseError = union ? (union.error || '') : '';
if (!extraction || (Object.keys(extraction.fields || {}).length === 0 && parseError)) {
  const det = EG.profile.deterministicExtract(it.message || '');
  extraction = {
    ok: true,
    fields: det.fields || {},
    language: det.language || '',
    intent: '',
    asksForHuman: false,
    isSpam: false,
    corrections: [],
    notes: 'deterministic fallback',
    errors: parseError ? [parseError] : []
  };
  for (const k of Object.keys(extraction.fields)) fieldSources[k] = 'fallback';
  mode = 'fallback';
}
const jev = it.jev || {};
const language = extraction.language || jev.language || EG.profile.inferLanguage(it.message || '');
const intent = extraction.intent && extraction.intent !== 'unknown' ? extraction.intent : (jev.intent || 'provide_info');
const asksForHuman = extraction.asksForHuman === true || jev.wantsHuman === true;
const isSpam = extraction.isSpam === true || jev.isSpam === true;
return [{ json: {
  ok: true,
  ai_mode: mode,
  field_sources: fieldSources,
  fields: extraction.fields || {},
  corrections: extraction.corrections || [],
  language,
  intent,
  asksForHuman,
  isSpam,
  notes: extraction.notes || '',
  errors: extraction.errors || [],
  jev
} }];`)
  ];

  return workflow('EG · 03 Extract', nodes, [
    ['Extract Webhook', 'Init'],
    ['Init', 'IF Authorized'],
    ['IF Authorized', 'Unauthorized', 1],
    ['IF Authorized', 'Build Prompt', 0],
    ['Build Prompt', 'LLM Call'],
    ['LLM Call', 'Parse'],
    ['Parse', 'Union Parse+Deterministic', 0],
    ['Union Parse+Deterministic', 'IF Retry'],
    ['IF Retry', 'Build Retry', 0],
    ['IF Retry', 'Finalize', 1],
    ['Build Retry', 'LLM Retry'],
    ['LLM Retry', 'Parse Retry'],
    ['Parse Retry', 'Finalize']
  ]);
}

// ===========================================================================
//  EG · 04 Eligibility
// ===========================================================================
function buildEligibility() {
  const nodes = [
    sticky([40, 20], `## EG · 04 Eligibility

100% deterministic. No model is called.

* Loads the programme and its active requirement rows.
* Empty requirement = skipped, never zero.
* Missing mandatory data = **Insufficient Information**, never a fail.
* No configured row = **Insufficient Information**, never Eligible.
* A university-specific row overrides the \`university_id = *\` baseline.
* Returns per-university results plus the best overall category.`, 620, 400),
    webhook('Eligibility Webhook', [40, 440], 'eg-eligibility', 'lastNode', 'eg-eligibility'),
    code('Init', [280, 440], ['util'], `const expected = String($env.WEBHOOK_SHARED_SECRET || '');
const internal = String($env.EG_INTERNAL_TOKEN || '');
const h = $json.headers || {};
const got = String(h['x-eg-token'] || h['X-EG-Token'] || '');
const authorized = (expected.length > 0 && EG.util.safeEqual(got, expected))
  || (internal.length > 0 && EG.util.safeEqual(got, internal));
const b = $json.body || {};
return [{ json: {
  authorized,
  student: b.student || {},
  program_id: String(b.program_id || (b.student && b.student.target_program) || '')
} }];`),
    ifNode('IF Authorized', [520, 440], '={{ $json.authorized }}', TRUE),
    code('Unauthorized', [760, 300], [], `return [{ json: { error: 'unauthorized' } }];`),
    dtGet('Get Programme', [760, 440], 'eg_programs', [
      { keyName: 'program_id', condition: 'eq', keyValue: '={{ $json.program_id }}' }
    ], { returnAll: false, limit: 1 }),
    dtGet('Get Requirements', [1000, 440], 'eg_requirements', [
      { keyName: 'program_id', condition: 'eq', keyValue: '={{ $("Init").first().json.program_id }}' },
      { keyName: 'active', condition: 'isTrue' }
    ], { returnAll: true }),
    dtGet('Get Universities', [1120, 440], 'eg_universities', [
      { keyName: 'active', condition: 'isTrue' }
    ], { returnAll: true, limit: 500 }),
    code('Evaluate', [1300, 440], ['eligibility', 'matcher'], `const init = $('Init').first().json;
const row = $('Get Programme').first().json || {};
const requirements = $('Get Requirements').all().map((i) => i.json).filter((r) => r && r.requirement_id);
const universities = $input.all().map((i) => i.json).filter((u) => u && u.university_key);
const program = row && row.program_id ? row : { program_id: init.program_id, min_age: null, max_age: null };
const eligibility = EG.eligibility.evaluate({ student: init.student, program, requirements, nowMs: Date.now() });
// Deterministic shortlist from the sheet mirror. Fees travel only when the
// sheet published them; no exchange rate is invented.
eligibility.shortlist = EG.matcher.shortlist({
  student: init.student,
  universities,
  requirements,
  limit: 3,
  nowMs: Date.now(),
  fx: {
    bdtPerKrw: Number($env.EG_FX_BDT_PER_KRW || 0) || undefined,
    usdPerKrw: Number($env.EG_FX_USD_PER_KRW || 0) || undefined
  }
});
return [{ json: eligibility }];`)
  ];

  return workflow('EG · 04 Eligibility', nodes, [
    ['Eligibility Webhook', 'Init'],
    ['Init', 'IF Authorized'],
    ['IF Authorized', 'Unauthorized', 1],
    ['IF Authorized', 'Get Programme', 0],
    ['Get Programme', 'Get Requirements'],
    ['Get Requirements', 'Get Universities'],
    ['Get Universities', 'Evaluate']
  ]);
}

// ===========================================================================
//  EG · 05 Assign
// ===========================================================================
function buildAssign() {
  const lockFilters = [
    { keyName: 'conversation_id', condition: 'eq', keyValue: "={{ $('Build Lock Plan').first().json.filters[0].keyValue }}" },
    { keyName: 'version', condition: 'eq', keyValue: "={{ $('Build Lock Plan').first().json.version }}" },
    { keyName: 'assignment_lease_owner', condition: 'eq', keyValue: "={{ $('Build Lock Plan').first().json.owner }}" }
  ];
  const releaseColumns = {
    assignment_lease_owner: '',
    assignment_lease_expires_ms: 0,
    version: "={{ $('Build Lock Plan').first().json.version + 1 }}"
  };
  const assignmentCols = (prefix) => ({
    assignment_id: `={{ ${prefix}.assignment_id }}`,
    student_id: `={{ ${prefix}.student_id }}`,
    conversation_id: `={{ ${prefix}.conversation_id }}`,
    counselor_id: `={{ ${prefix}.counselor_id }}`,
    program: `={{ ${prefix}.program }}`,
    status: `={{ ${prefix}.status }}`,
    reason: `={{ ${prefix}.reason }}`,
    assigned_by: `={{ ${prefix}.assigned_by }}`,
    assigned_at_ms: `={{ ${prefix}.assigned_at_ms }}`,
    sla_due_ms: `={{ ${prefix}.sla_due_ms }}`,
    closed_at_ms: `={{ ${prefix}.closed_at_ms }}`,
    notes: `={{ ${prefix}.notes }}`,
    created_at: `={{ ${prefix}.created_at }}`,
    version: `={{ ${prefix}.version }}`
  });

  const nodes = [
    sticky([40, 20], `## EG · 05 Assign

The only place a counselor is assigned.

Data Tables have no transactions and no atomic increment, so every assignment
runs inside **one global CAS lock** (\`eg_conversations.__assignment_lock__\`).

1. Read the lock row, compute \`version = N\`, write \`version = N+1\` only if the
   stored version is still N. A concurrent execution loses and queues.
2. While holding the lock, read **all** assignment rows. Active assignment
   count is the workload source of truth; \`eg_counselors.active_assignments\`
   is only a display cache.
3. Filter active + programme match, then sort by current workload:
   lowest load → highest priority → oldest last assignment → id.
4. Insert (or update a queued placeholder) exactly one assignment row.
5. Release the lock with owner + version. Crashed locks expire after 90 s and
   are cleared by \`EG · 07 Sweeper\`.

If the lock row is missing it is created in this execution and the lock taken
immediately; a missing row is never treated as "busy". If the lock is genuinely
busy the student is queued and the sweeper retries. A queued row is promoted in
place once a counselor is free, so a student never ends up with two rows.`, 700, 540),
    webhook('Assign Webhook', [40, 600], 'eg-assign', 'lastNode', 'eg-assign'),
    code('Init', [280, 600], ['util'], `const expected = String($env.WEBHOOK_SHARED_SECRET || '');
const internal = String($env.EG_INTERNAL_TOKEN || '');
const h = $json.headers || {};
const got = String(h['x-eg-token'] || h['X-EG-Token'] || '');
const authorized = (expected.length > 0 && EG.util.safeEqual(got, expected))
  || (internal.length > 0 && EG.util.safeEqual(got, internal));
const b = $json.body || {};
return [{ json: {
  authorized,
  student_id: String(b.student_id || ''),
  conversation_id: String(b.conversation_id || b.student_id || ''),
  program: String(b.program || ''),
  assignment_id: String(b.assignment_id || ''),
  assigned_by: String(b.assigned_by || 'auto'),
  counselor_email: String(b.counselor_email || ''),
  reason: String(b.reason || ''),
  question: String(b.question || ''),
  phone: String(b.phone || '')
} }];`),
    ifNode('IF Authorized', [520, 600], '={{ $json.authorized }}', TRUE),
    code('Unauthorized', [760, 460], [], `return [{ json: { error: 'unauthorized' } }];`),
    dtGet('Get Lock Row', [760, 600], 'eg_conversations', [
      { keyName: 'conversation_id', condition: 'eq', keyValue: '__assignment_lock__' }
    ], { returnAll: false, limit: 1 }),
    code('Build Lock Plan', [1000, 600], ['assignment'], `const it = $('Init').first().json;
const row = $json && $json.conversation_id ? $json : null;
const plan = EG.assignment.lockPlan({
  lockRow: row,
  owner: String($execution.id || ('assign-' + Date.now())),
  nowMs: Date.now(),
  ttlSec: Number($env.EG_ASSIGN_LOCK_TTL_SEC || 90)
});
return [{ json: plan }];`),
    ifNode('IF Lock Free', [1240, 600], '={{ $json.acquired && !$json.needsInsert }}', TRUE),
    ifNode('IF Lock Needs Insert', [1480, 780], '={{ $json.needsInsert === true }}', TRUE),
    dtInsert('Insert Lock Row', [1720, 780], 'eg_conversations', {
      conversation_id: "={{ $('Build Lock Plan').first().json.lock_id }}",
      student_id: '__system__',
      state: 'lock',
      pending_fields: '[]',
      asked_fields: '{}',
      last_question_keys: '[]',
      recent_outbound_hashes: '[]',
      recent_template_ids: '[]',
      last_affirmations: '[]',
      flags_json: '{}',
      assignment_lease_owner: "={{ $('Build Lock Plan').first().json.owner }}",
      assignment_lease_expires_ms: "={{ $('Build Lock Plan').first().json.lease_expires_ms }}",
      version: "={{ $('Build Lock Plan').first().json.version }}",
      ai_paused: '={{ false }}',
      last_activity_ms: '={{ Date.now() }}',
      created_at: '={{ new Date().toISOString() }}',
      updated_at: '={{ new Date().toISOString() }}'
    }),
    dtUpdate('Acquire Lock', [1480, 600], 'eg_conversations', [
      { keyName: 'conversation_id', condition: 'eq', keyValue: '={{ $json.filters[0].keyValue }}' },
      { keyName: 'version', condition: 'eq', keyValue: '={{ $json.filters[1].keyValue }}' }
    ], {
      assignment_lease_owner: '={{ $json.columns.assignment_lease_owner }}',
      assignment_lease_expires_ms: '={{ $json.columns.assignment_lease_expires_ms }}',
      version: '={{ $json.columns.version }}'
    }),
    dtGet('Get Lock After Insert', [1960, 780], 'eg_conversations', [
      { keyName: 'conversation_id', condition: 'eq', keyValue: '__assignment_lock__' }
    ], { returnAll: false, limit: 1 }),
    code('Check Lock', [1720, 600], [], `const row = $json || {};
const plan = $('Build Lock Plan').first().json;
const acquired = !!row.conversation_id && row.assignment_lease_owner === plan.owner && Number(row.version) === plan.version;
return [{ json: { acquired, plan } }];`),
    ifNode('IF Lock Acquired', [1960, 600], '={{ $json.acquired }}', TRUE),

    dtGet('Get Student', [2200, 600], 'eg_students', [
      { keyName: 'student_id', condition: 'eq', keyValue: '={{ $("Init").first().json.student_id }}' }
    ], { returnAll: false, limit: 1 }),
    dtGet('Get Counselors', [2440, 600], 'eg_counselors', [
      { keyName: 'active', condition: 'isTrue' }
    ], { returnAll: true }),
    // Unbounded on purpose: the existing-assignment check and the workload
    // count must see every row. A fixed limit here could miss a settled
    // assignment and insert a duplicate. Archive old closed rows instead.
    dtGet('Get All Assignments', [2680, 600], 'eg_assignments', [
      { keyName: 'assignment_id', condition: 'isNotEmpty' }
    ], { returnAll: true }),
    code('Compute', [2920, 600], ['assignment'], `const it = $('Init').first().json;
const student = $('Get Student').first().json || {};
if (!student.student_id) return [{ json: { result: { action: 'error', error: 'student_missing' } } }];
const counselors = $('Get Counselors').all().map((i) => i.json).filter((c) => c && c.counselor_id);
const assignments = $input.all().map((i) => i.json).filter((a) => a && a.assignment_id);
const slaHours = Number($env.EG_ASSIGN_SLA_HOURS || 4);

// Explicit handover: a named counselor (complex question) bypasses the
// rotation but still uses the lock. It only applies when no settled row exists.
const wantedEmail = String(it.counselor_email || '').toLowerCase();
if (wantedEmail) {
  const explicit = counselors.find((c) => String(c.email || '').toLowerCase() === wantedEmail) || null;
  if (!explicit) return [{ json: { result: { action: 'error', error: 'counselor_not_found' } } }];
  const settled = assignments.filter((a) => String(a.student_id) === String(student.student_id)
    && ['assigned', 'active'].indexOf(String(a.status)) > -1);
  if (settled.length) return [{ json: { result: { action: 'existing', assignment: settled[0], reason: 'already_assigned' } } }];
  const queued = assignments.find((a) => String(a.student_id) === String(student.student_id)
    && String(a.status) === 'queued') || null;
  const assignment = EG.assignment.buildAssignment({
    student,
    counselor: explicit,
    conversationId: it.conversation_id || student.wa_chat_id,
    program: it.program || student.target_program,
    nowMs: Date.now(),
    assignedBy: it.assigned_by || 'handoff',
    slaHours,
    reason: it.reason || 'complex_question'
  });
  if (queued) {
    assignment.assignment_id = String(queued.assignment_id) || assignment.assignment_id;
    assignment.conversation_id = String(queued.conversation_id) || assignment.conversation_id;
    assignment.created_at = String(queued.created_at) || assignment.created_at;
    assignment.version = Number(queued.version || 0);
  }
  return [{ json: { result: { action: 'assign', counselor: explicit, load: null, assignment: assignment, promoted: !!queued, explicit: true } } }];
}

const result = EG.assignment.assignForStudent({
  student,
  counselors,
  assignments,
  program: it.program || student.target_program,
  excludeEmails: String($env.EG_COMPLEX_COUNSELOR_EMAIL || 'nusrat@example.com'),
  nowMs: Date.now(),
  assignedBy: it.assigned_by || 'auto',
  slaHours: slaHours
});
return [{ json: { result } }];`),
    ifNode('IF Assign', [3160, 600], "={{ $json.result.action === 'assign' }}", TRUE),
    ifNode('IF Queue', [3160, 780], "={{ $json.result.action === 'queue' }}", TRUE),
    ifNode('IF Existing', [3160, 960], "={{ $json.result.action === 'existing' }}", TRUE),
    code('Error Out', [3640, 1120], [], `return [{ json: { action: 'error', error: 'student_missing' } }];`),
    dtUpdate('Release Error', [3400, 1120], 'eg_conversations', lockFilters, releaseColumns),

    // --- assign -----------------------------------------------------------
    ifNode('IF Queued Assign', [3400, 420], '={{ $json.result.promoted === true }}', TRUE),
    dtUpdate('Update Assigned Row', [3640, 340], 'eg_assignments', [
      { keyName: 'assignment_id', condition: 'eq', keyValue: "={{ $('Compute').first().json.result.assignment.assignment_id }}" }
    ], assignmentCols("$('Compute').first().json.result.assignment")),
    dtInsert('Insert Assignment', [3640, 500], 'eg_assignments', assignmentCols("$('Compute').first().json.result.assignment")),
    dtUpdate('Update Student Assigned', [3880, 420], 'eg_students', [
      { keyName: 'student_id', condition: 'eq', keyValue: "={{ $('Init').first().json.student_id }}" }
    ], {
      assigned_counselor_id: "={{ $('Compute').first().json.result.assignment.counselor_id }}",
      assignment_status: '={{ "assigned" }}',
      updated_at: '={{ new Date().toISOString() }}'
    }),
    dtUpdate('Release Assigned', [4120, 420], 'eg_conversations', lockFilters, releaseColumns),
    http('Notify Counselor', [4360, 420], {
      url: "={{ $env.EG_INTERNAL_BASE_URL + '/webhook/eg-counselor-notify' }}",
      headers: { 'X-EG-Token': '={{ $env.EG_INTERNAL_TOKEN || $env.WEBHOOK_SHARED_SECRET }}' },
      bodyExpression: "={{ JSON.stringify({ assignment_id: $('Compute').first().json.result.assignment.assignment_id, student_id: $('Compute').first().json.result.assignment.student_id, counselor_id: $('Compute').first().json.result.assignment.counselor_id, conversation_id: $('Compute').first().json.result.assignment.conversation_id, kind: $('Compute').first().json.result.assignment.reason === 'complex_question' ? 'complex_question' : 'assignment', question: $('Init').first().json.question, phone: $('Init').first().json.phone }) }}",
      timeout: 10000,
      ignoreErrors: true
    }),
    code('Assigned Out', [4600, 420], [], `const r = $('Compute').first().json.result;
return [{ json: { action: 'assign', assignment: r.assignment, counselor: r.counselor, load: r.load, candidates: r.candidates } }];`),

    // --- queue ------------------------------------------------------------
    ifNode('IF Queued Queue', [3400, 760], "={{ !!$('Init').first().json.assignment_id }}", TRUE),
    dtUpdate('Update Queued Row', [3640, 680], 'eg_assignments', [
      { keyName: 'assignment_id', condition: 'eq', keyValue: "={{ $('Init').first().json.assignment_id }}" }
    ], assignmentCols("$('Compute').first().json.result.assignment")),
    dtInsert('Insert Queue', [3640, 840], 'eg_assignments', assignmentCols("$('Compute').first().json.result.assignment")),
    dtUpdate('Update Student Queued', [3880, 760], 'eg_students', [
      { keyName: 'student_id', condition: 'eq', keyValue: "={{ $('Init').first().json.student_id }}" }
    ], {
      assigned_counselor_id: '',
      assignment_status: '={{ "queued" }}',
      updated_at: '={{ new Date().toISOString() }}'
    }),
    dtUpdate('Release Queued', [4120, 760], 'eg_conversations', lockFilters, releaseColumns),
    code('Queued Out', [4360, 760], [], `const r = $('Compute').first().json.result;
return [{ json: { action: 'queue', assignment: r.assignment, reason: r.reason, candidates: r.candidates } }];`),

    // --- existing ---------------------------------------------------------
    dtUpdate('Release Existing', [3400, 960], 'eg_conversations', lockFilters, releaseColumns),
    code('Existing Out', [3640, 960], [], `const r = $('Compute').first().json.result;
return [{ json: { action: 'existing', assignment: r.assignment } }];`),

    // --- contention -------------------------------------------------------
    dtGet('Get Contention Student', [2200, 780], 'eg_students', [
      { keyName: 'student_id', condition: 'eq', keyValue: '={{ $("Init").first().json.student_id }}' }
    ], { returnAll: false, limit: 1 }),
    code('Build Contention Queue', [2440, 780], ['assignment'], `const init = $('Init').first().json;
const row = $('Get Contention Student').first().json || {};
if (!row.student_id) return [{ json: { action: 'error', error: 'student_missing' } }];
if (init.assignment_id) return [{ json: { action: 'busy', skip_insert: true, assignment_id: init.assignment_id } }];
const assignment = EG.assignment.buildQueued({
  student: row,
  conversationId: init.conversation_id,
  program: init.program || row.target_program,
  nowMs: Date.now(),
  reason: 'lock_busy',
  slaHours: Number($env.EG_ASSIGN_SLA_HOURS || 4)
});
return [{ json: { action: 'busy', skip_insert: false, assignment } }];`),
    ifNode('IF Contention Insert', [2680, 780], '={{ !$json.skip_insert }}', TRUE),
    dtInsert('Insert Contention Queue', [2920, 700], 'eg_assignments', assignmentCols('$json.assignment')),
    code('Contention Out', [3160, 780], [], `const d = $('Build Contention Queue').first().json;
return [{ json: { action: d.action || 'busy', queued: !d.skip_insert, assignment: d.assignment || null } }];`)
  ];

  return workflow('EG · 05 Assign', nodes, [
    ['Assign Webhook', 'Init'],
    ['Init', 'IF Authorized'],
    ['IF Authorized', 'Unauthorized', 1],
    ['IF Authorized', 'Get Lock Row', 0],
    ['Get Lock Row', 'Build Lock Plan'],
    ['Build Lock Plan', 'IF Lock Free'],
    ['IF Lock Free', 'Acquire Lock', 0],
    ['IF Lock Free', 'IF Lock Needs Insert', 1],
    ['IF Lock Needs Insert', 'Insert Lock Row', 0],
    ['IF Lock Needs Insert', 'Get Contention Student', 1],
    ['Insert Lock Row', 'Get Lock After Insert'],
    ['Get Lock After Insert', 'Check Lock'],
    ['Acquire Lock', 'Check Lock'],
    ['Check Lock', 'IF Lock Acquired'],
    ['IF Lock Acquired', 'Get Student', 0],
    ['IF Lock Acquired', 'Get Contention Student', 1],
    ['Get Student', 'Get Counselors'],
    ['Get Counselors', 'Get All Assignments'],
    ['Get All Assignments', 'Compute'],
    ['Compute', 'IF Assign'],
    ['IF Assign', 'IF Queued Assign', 0],
    ['IF Assign', 'IF Queue', 1],
    ['IF Queue', 'IF Queued Queue', 0],
    ['IF Queue', 'IF Existing', 1],
    ['IF Existing', 'Release Existing', 0],
    ['IF Existing', 'Release Error', 1],
    ['Release Error', 'Error Out'],
    ['Release Existing', 'Existing Out'],

    ['IF Queued Assign', 'Update Assigned Row', 0],
    ['IF Queued Assign', 'Insert Assignment', 1],
    ['Update Assigned Row', 'Update Student Assigned'],
    ['Insert Assignment', 'Update Student Assigned'],
    ['Update Student Assigned', 'Release Assigned'],
    ['Release Assigned', 'Notify Counselor'],
    ['Notify Counselor', 'Assigned Out'],

    ['IF Queued Queue', 'Update Queued Row', 0],
    ['IF Queued Queue', 'Insert Queue', 1],
    ['Update Queued Row', 'Update Student Queued'],
    ['Insert Queue', 'Update Student Queued'],
    ['Update Student Queued', 'Release Queued'],
    ['Release Queued', 'Queued Out'],

    ['Get Contention Student', 'Build Contention Queue'],
    ['Build Contention Queue', 'IF Contention Insert'],
    ['IF Contention Insert', 'Insert Contention Queue', 0],
    ['IF Contention Insert', 'Contention Out', 1],
    ['Insert Contention Queue', 'Contention Out']
  ]);
}

// ===========================================================================
//  EG · 06 Reply
// ===========================================================================
function buildReply() {
  const nodes = [
    sticky([40, 20], `## EG · 06 Reply

The only place a WhatsApp message is sent.

1. The orchestrator supplies a finished, policy-compliant text (\`reply_text\`).
   Replying is deterministic: the composer in \`lib/voice.cjs\` owns wording.
2. Before every send the **outbound guard** runs (forbidden phrases, re-asks,
   greeting, thanks budget, length, repetition).
3. On a violation the reply is regenerated with the violation as feedback
   (max 2 retries). A hard fallback is used if all attempts fail. Nothing is
   silently stripped.
4. Template categories still work for the sweeper; they pass through the same
   guard and are repaired by the same composer.
5. A send failure is logged and returned; it is never treated as success.
6. \`EG_DRY_RUN=true\` skips WAHA and returns a dry-run success.`, 660, 520),
    webhook('Reply Webhook', [40, 580], 'eg-reply', 'lastNode', 'eg-reply'),
    code('Init', [280, 580], ['util'], `const expected = String($env.WEBHOOK_SHARED_SECRET || '');
const internal = String($env.EG_INTERNAL_TOKEN || '');
const h = $json.headers || {};
const got = String(h['x-eg-token'] || h['X-EG-Token'] || '');
const authorized = (expected.length > 0 && EG.util.safeEqual(got, expected))
  || (internal.length > 0 && EG.util.safeEqual(got, internal));
const b = $json.body || {};
return [{ json: {
  authorized,
  chatId: String(b.chatId || ''),
  conversation_id: String(b.conversation_id || b.chatId || ''),
  inbound_message_id: String(b.inbound_message_id || ''),
  language: String(b.language || 'en'),
  category: String(b.category || 'answer'),
  template_id: String(b.template_id || ''),
  student: b.student || {},
  program: b.program || {},
  questions: Array.isArray(b.questions) ? b.questions : [],
  missing: Array.isArray(b.missing) ? b.missing : [],
  eligibility: b.eligibility || null,
  counselor: b.counselor || null,
  facts: b.facts || {},
  summary: String(b.summary || ''),
  text: String(b.reply_text || ''),
  is_summary: b.is_summary === true,
  is_first: b.is_first === true,
  isPacked: b.packed === true,
  lead_state: b.lead_state || { fields: {} },
  recent_template_ids: Array.isArray(b.recent_template_ids) ? b.recent_template_ids : null,
  recent_outbound_hashes: Array.isArray(b.recent_outbound_hashes) ? b.recent_outbound_hashes : [],
  seed: String(b.seed || ''),
  thanksBudget: 1,
  dryRun: String($env.EG_DRY_RUN || 'false') === 'true',
  maxChars: Number($env.EG_REPLY_MAX_CHARS || 520),
  maxQuestions: Number($env.EG_MAX_QUESTIONS_PER_MESSAGE || EG.util.MAX_QUESTIONS_DEFAULT)
} }];`),
    ifNode('IF Authorized', [520, 580], '={{ $json.authorized }}', TRUE),
    code('Unauthorized', [760, 440], [], `return [{ json: { sent: false, error: 'unauthorized' } }];`),
    dtGet('Get Recent Outbound', [760, 580], 'eg_messages', [
      { keyName: 'conversation_id', condition: 'eq', keyValue: '={{ $("Init").first().json.conversation_id }}' },
      { keyName: 'direction', condition: 'eq', keyValue: 'out' },
      { keyName: 'created_ms', condition: 'gte', keyValue: '={{ Date.now() - 300000 }}' }
    ], { returnAll: true, limit: 20 }),
    code('Check Duplicate Reply', [1000, 580], ['util'], `const init = $('Init').first().json;
const rows = $input.all().map((i) => i.json).filter((r) => r && r.message_id);
if (!init.inbound_message_id) return [{ json: { duplicate: false } }];
const hit = rows.find((r) => {
  const meta = EG.util.parseJsonObject(r.meta_json, {});
  return meta.inbound_message_id === init.inbound_message_id;
});
return [{ json: hit ? { duplicate: true, row: hit } : { duplicate: false } }];`),
    ifNode('IF Duplicate Reply', [1240, 580], '={{ $json.duplicate }}', TRUE),
    code('Duplicate Reply Out', [1480, 460], [], `const d = $('Check Duplicate Reply').first().json;
return [{ json: {
  sent: true,
  duplicate: true,
  message_id: d.row.message_id,
  text: d.row.body,
  template_id: d.row.template_id,
  ai_mode: d.row.ai_mode,
  error: ''
} }];`),
    ifNode('IF Needs Conversation', [1480, 580], '={{ $("Init").first().json.recent_template_ids === null }}', TRUE),
    dtGet('Get Conversation', [1600, 500], 'eg_conversations', [
      { keyName: 'conversation_id', condition: 'eq', keyValue: '={{ $("Init").first().json.conversation_id }}' }
    ], { returnAll: false, limit: 1 }),
    ifNode('IF Has Text', [1720, 580], '={{ !!$("Init").first().json.text }}', TRUE),
    dtGet('Get Templates', [1720, 760], 'eg_templates', [
      { keyName: 'category', condition: 'eq', keyValue: '={{ $("Init").first().json.category }}' }
    ], { returnAll: true }),
    code('Select Template', [1960, 760], ['templates'], `const init = $('Init').first().json;
const rows = $input.all().map((i) => i.json).filter((r) => r && r.template_id);
const conv = (function () { try { return $('Get Conversation').first().json; } catch (e) { return {}; } })() || {};
const recent = init.recent_template_ids !== null ? init.recent_template_ids : EG.util.asArray(conv.recent_template_ids, []);
const template = EG.templates.selectTemplate({
  templates: rows,
  category: init.category,
  language: init.language,
  recentIds: recent,
  seed: init.seed || init.conversation_id || init.chatId
});
if (!template) return [{ json: { error: 'no_template' } }];
const slots = EG.templates.composeSlots({
  student: init.student,
  program: init.program,
  counselor: init.counselor,
  questions: init.questions,
  missing: init.missing,
  eligibility: init.eligibility,
  summary: init.summary,
  nextStep: init.facts && init.facts.next_step,
  agency: String($env.AGENCY_NAME || 'Endow Global Education')
});
const text = EG.templates.fill(template.body, slots);
return [{ json: { template, text, slots } }];`),
    ifNode('IF Template', [2200, 760], '={{ !$json.error }}', TRUE),
    code('No Template Out', [2440, 660], [], `return [{ json: { sent: false, error: 'no_template', text: '', template_id: '', ai_mode: 'template' } }];`),
    code('Candidate', [2440, 580], [], `const init = $('Init').first().json;
if (init.text) {
  return [{ json: { text: init.text, template_id: init.template_id || 'engine', ai_mode: 'engine', template_use_count: 0, has_template: false } }];
}
const t = $('Select Template').first().json;
if (!t || t.error) return [{ json: { text: '', template_id: '', ai_mode: 'template', template_use_count: 0, has_template: false } }];
return [{ json: {
  text: t.text,
  template_id: t.template.template_id,
  ai_mode: 'template',
  template_use_count: Number(t.template.use_count || 0),
  has_template: true
} }];`),
    code('Validate', [2680, 580], ['outbound'], `const init = $('Init').first().json;
const c = $('Candidate').first().json;
const conv = (function () { try { return $('Get Conversation').first().json; } catch (e) { return {}; } })() || {};
const rows = (function () { try { return $('Get Recent Outbound').all().map((i) => i.json); } catch (e) { return []; } })();
const history = rows.filter((r) => r && r.body && r.status !== 'failed').map((r) => r.body).slice(-4);
const state = init.lead_state || { fields: {} };
const name = (init.student && init.student.full_name) || '';
const prevTpl = (init.recent_template_ids !== null ? init.recent_template_ids : EG.util.asArray(conv.recent_template_ids, []))[0] || '';
const guard = EG.outbound.validate({
  text: c.text,
  state: state,
  history: history,
  isFirst: init.is_first,
  name: name,
  language: init.language,
  isSummary: init.is_summary,
  maxChars: init.maxChars,
  maxQuestions: init.maxQuestions,
  isPacked: init.isPacked === true,
  thanksBudget: init.thanksBudget,
  thanksEarned: false,
  recentHashes: init.recent_outbound_hashes || [],
  templateId: c.template_id,
  previousTemplateId: prevTpl
});
return [{ json: Object.assign({}, c, { guard: guard }) }];`),
    ifNode('IF Valid', [2920, 580], '={{ $json.guard.ok }}', TRUE),
    code('Repair', [2920, 760], ['outbound', 'voice', 'leadstate'], `const init = $('Init').first().json;
const val = $('Validate').first().json;
const state = init.lead_state || { fields: {} };
const rows = (function () { try { return $('Get Recent Outbound').all().map((i) => i.json); } catch (e) { return []; } })();
const history = rows.filter((r) => r && r.body && r.status !== 'failed').map((r) => r.body).slice(-4);
let violations = (val.guard && val.guard.violations) || [];
let attempts = 0;
// Only intake replies are repaired into a question. A follow-up, a hand-off or
// a rate-limit notice must never gain an unrelated "what is your GPA?" tail.
const INTAKE = ['ask_profile', 'engine', 'answer', 'confirm_profile'];
const isIntake = INTAKE.indexOf(init.category) > -1;
const el = init.eligibility || {};
const ageOver = ((el.reasons || []).indexOf('age_above') > -1);
const ageLimit = Number((el.age_gate && el.age_gate.limit) || 30);
const validate = function (text) {
  return EG.outbound.validate({
    text: text,
    state: state,
    history: history,
    isFirst: false,
    name: (init.student && init.student.full_name) || '',
    language: init.language,
    isSummary: init.is_summary,
    maxChars: init.maxChars,
    maxQuestions: init.maxQuestions,
    isPacked: init.isPacked === true,
    thanksBudget: init.thanksBudget,
    thanksEarned: false
  });
};
for (let i = 1; i <= 2; i++) {
  attempts = i;
  let cand;
  if (init.is_summary) {
    cand = EG.voice.composeFinal(state, {
      language: init.language,
      counselorName: (init.counselor && init.counselor.name) || '',
      eligibilityCategory: (init.eligibility && init.eligibility.category) || '',
      ageOver: ageOver,
      ageLimit: ageLimit
    });
  } else if (!isIntake) {
    cand = { text: EG.outbound.categoryFallback(init.category, init.language) };
  } else {
    const q = EG.leadstate.nextPrompt(state, { packed: init.isPacked === true });
    if (q) {
      cand = EG.voice.regenerate({
        kind: 'ask',
        state: state,
        q: q,
        opts: { language: init.language, seed: (init.conversation_id || '') + '|repair', attempt: i, ack: '' }
      }, violations);
    } else {
      cand = EG.voice.safeFallback(state, { language: init.language });
    }
  }
  const v = validate(cand.text);
  if (v.ok) {
    return [{ json: Object.assign({}, val, {
      text: cand.text,
      template_id: 'engine_repaired',
      ai_mode: 'engine_repaired',
      guard: v,
      warning: 'guard_repaired:' + violations.map((x) => x.code + (x.detail ? '(' + x.detail + ')' : '')).join(',')
    }) }];
  }
  violations = v.violations;
}
const fb = EG.voice.safeFallback(state, { language: init.language });
let text = fb.text;
let handoffFallback = false;
if (!validate(text).ok) {
  // Count trailing consecutive guard fallbacks in recent outbound rows
  // (created_ms ascending; a non-fallback row breaks the run).
  const sortedRows = rows.slice().sort(function (a, b) { return (Number(a.created_ms || 0) - Number(b.created_ms || 0)); });
  let priorFallbacks = 0;
  for (let i = sortedRows.length - 1; i >= 0; i--) {
    const m = sortedRows[i].ai_mode || '';
    const t = sortedRows[i].template_id || '';
    if (m === 'guard_fallback' || m === 'guard_handoff' || t === 'engine_fallback' || t === 'engine_handoff') priorFallbacks++;
    else break;
  }
  const lang = init.language;
  // Prefer a deterministic re-ask of the pending question. For Banglish
  // the voice composer emits Latin script, never Bengali script.
  const q2 = EG.leadstate.nextPrompt(state, { packed: init.isPacked === true });
  let reask = '';
  if (q2) {
    try {
      reask = EG.voice.composeAsk(state, q2, { language: lang, seed: (init.conversation_id || '') + '|guard-fallback', attempt: 3, ack: '' }).text || '';
    } catch (e) { reask = ''; }
  }
  if (reask && validate(reask).ok) {
    text = reask;
  } else if (priorFallbacks >= 1) {
    // Second consecutive guard fallback: escalate to a counselor at
    // message level (flagged on the outbound row; no pause here).
    handoffFallback = true;
    text = lang === 'bn'
      ? 'দুঃখিত, আবার সমস্যা হচ্ছে — আমাদের কাউন্সেলরকে জানাচ্ছি, তিনি এখানেই সাহায্য করবেন।'
      : lang === 'banglish'
        ? 'Dukkho, abar somossa hochche — amader counselor-ke janachchi, uni ekhanei sahajjo korben.'
        : 'Sorry, I am having trouble again — I am passing this to our counselor, who will help you here.';
  } else {
    // First fallback: language-aware, no counselor claim, and no English
    // text when the student is speaking Banglish or Bengali.
    text = lang === 'bn'
      ? 'একটু বিস্তারিত লিখে জানাবেন?'
      : lang === 'banglish'
        ? 'Ektu bistarito likhe janaben?'
        : 'Could you please write a bit more detail?';
  }
}
return [{ json: Object.assign({}, val, {
  text: text,
  template_id: handoffFallback ? 'engine_handoff' : 'engine_fallback',
  ai_mode: handoffFallback ? 'guard_handoff' : 'guard_fallback',
  warning: (handoffFallback ? 'guard_handoff:' : 'guard_fallback:') + violations.map((x) => x.code).join(','),
  guard: { ok: true, attempts: attempts, fell_back: true, handoff: handoffFallback }
}) }];`),

    ifNode('IF Dry Run', [3160, 580], "={{ $('Init').first().json.dryRun }}", TRUE),
    code('Dry Run', [3400, 480], ['util'], `const init = $('Init').first().json;
const selected = $json;
const text = selected.text || '';
return [{ json: {
  sent: true,
  dry_run: true,
  text,
  body_hash: EG.util.hash(text),
  template_id: selected.template_id || '',
  ai_mode: selected.ai_mode || 'engine',
  message_id: 'dry-' + Date.now(),
  warning: selected.warning || '',
  guard: selected.guard || null,
  error: ''
} }];`),
    http('Send Text', [3400, 680], {
      url: 'http://waha:3000/api/sendText',
      headers: { 'X-Api-Key': '={{ $env.WAHA_API_KEY }}' },
      bodyExpression: "={{ JSON.stringify({ session: 'default', chatId: $('Init').first().json.chatId, text: $('IF Dry Run').first().json.text }) }}",
      timeout: 10000,
      ignoreErrors: true
    }),
    code('Check Send', [3640, 680], ['util'], `function unwrap(v) {
  if (Array.isArray(v)) return v.length ? v[0] : {};
  if (v && v.body !== undefined) return v.body;
  return v || {};
}
const selected = $('IF Dry Run').first().json;
const raw = unwrap($json);
if (raw.error) {
  return [{ json: { sent: false, text: selected.text, body_hash: EG.util.hash(selected.text || ''), template_id: selected.template_id, ai_mode: selected.ai_mode, message_id: '', warning: selected.warning || '', guard: selected.guard || null, error: String(raw.error.message || raw.error).slice(0, 400) } }];
}
const id = raw.id || (raw._data && raw._data.id) || (raw.key && raw.key.id) || ('out-' + Date.now());
return [{ json: { sent: true, text: selected.text, body_hash: EG.util.hash(selected.text || ''), template_id: selected.template_id, ai_mode: selected.ai_mode, message_id: String(id), warning: selected.warning || '', guard: selected.guard || null, error: '' } }];`),

    code('Message Meta', [3880, 460], ['leadstate'], `const init = $('Init').first().json;
const selected = $json;
const state = init.lead_state || { fields: {} };
const fields = Object.keys(state.fields || {}).filter((k) => EG.leadstate.hasValue(state, k));
return [{ json: Object.assign({}, selected, {
  meta_json: JSON.stringify({
    inbound_message_id: init.inbound_message_id || '',
    guard: selected.guard || null,
    lead_fields: fields
  })
}) }];`),
    dtInsert('Log Outbound', [4120, 580], 'eg_messages', {
      message_id: '={{ $json.message_id }}',
      conversation_id: '={{ $("Init").first().json.conversation_id }}',
      student_id: '={{ $("Init").first().json.student.student_id }}',
      direction: '={{ "out" }}',
      kind: '={{ "text" }}',
      body: '={{ $json.text }}',
      body_hash: '={{ $json.body_hash }}',
      status: '={{ $json.sent ? ($json.dry_run ? "dry_run" : "sent") : "failed" }}',
      spam_score: 0,
      template_id: '={{ $json.template_id }}',
      ai_mode: '={{ $json.ai_mode }}',
      error: '={{ $json.warning || $json.error || "" }}',
      wa_timestamp_ms: '={{ Date.now() }}',
      created_ms: '={{ Date.now() }}',
      execution_id: '={{ String($execution.id) }}',
      meta_json: '={{ $json.meta_json }}'
    }),
    ifNode('IF Real Template', [4120, 680], "={{ $('Candidate').first().json.has_template }}", TRUE),
    dtUpdate('Update Template Use', [4360, 680], 'eg_templates', [
      { keyName: 'template_id', condition: 'eq', keyValue: '={{ $("Candidate").first().json.template_id }}' }
    ], {
      use_count: "={{ $('Candidate').first().json.template_use_count + 1 }}",
      last_used_ms: '={{ Date.now() }}'
    }),
    code('Respond', [4360, 580], [], `const r = $('Log Outbound').first().json || {};
return [{ json: {
  sent: r.status !== 'failed',
  message_id: r.message_id || '',
  text: r.body || '',
  template_id: r.template_id || '',
  ai_mode: r.ai_mode || '',
  guard_warning: r.error || '',
  error: r.status === 'failed' ? (r.error || 'failed') : ''
} }];`)
  ];

  return workflow('EG · 06 Reply', nodes, [
    ['Reply Webhook', 'Init'],
    ['Init', 'IF Authorized'],
    ['IF Authorized', 'Unauthorized', 1],
    ['IF Authorized', 'Get Recent Outbound', 0],
    ['Get Recent Outbound', 'Check Duplicate Reply'],
    ['Check Duplicate Reply', 'IF Duplicate Reply'],
    ['IF Duplicate Reply', 'Duplicate Reply Out', 0],
    ['IF Duplicate Reply', 'IF Needs Conversation', 1],
    ['IF Needs Conversation', 'Get Conversation', 0],
    ['IF Needs Conversation', 'IF Has Text', 1],
    ['Get Conversation', 'IF Has Text'],
    ['IF Has Text', 'Candidate', 0],
    ['IF Has Text', 'Get Templates', 1],
    ['Get Templates', 'Select Template'],
    ['Select Template', 'IF Template'],
    ['IF Template', 'No Template Out', 1],
    ['IF Template', 'Candidate', 0],
    ['Candidate', 'Validate'],
    ['Validate', 'IF Valid'],
    ['IF Valid', 'IF Dry Run', 0],
    ['IF Valid', 'Repair', 1],
    ['Repair', 'IF Dry Run'],
    ['IF Dry Run', 'Dry Run', 0],
    ['IF Dry Run', 'Send Text', 1],
    ['Dry Run', 'Message Meta'],
    ['Send Text', 'Check Send'],
    ['Check Send', 'Message Meta'],
    ['Message Meta', 'Log Outbound'],
    ['Log Outbound', 'IF Real Template'],
    ['IF Real Template', 'Update Template Use', 0],
    ['IF Real Template', 'Respond', 1],
    ['Update Template Use', 'Respond'],
    ['No Template Out', 'Respond']
  ]);
}

function buildSweeper() {
  const nodes = [
    sticky([40, 20], `## EG · 07 Sweeper

**Every minute**

1. **Release expired assignment locks** so a crashed assignment cannot block
   the queue for more than \`EG_ASSIGN_LOCK_TTL_SEC\`.
2. **Process one queued assignment.** Calls \`EG · 05 Assign\` with the queued
   row's \`assignment_id\`; 05 either assigns it or leaves it queued.
3. **Recover** messages left \`pending_process\` by a crash, restart or busy
   lease (45 s–24 h old, max 3 attempts, then \`failed\` + ops alert).

**Every five minutes**

4. **Follow up** one idle conversation per run (24 h, max 3 nudges).
5. **Close** conversations idle beyond \`EG_IDLE_CLOSE_HOURS\`.
6. **Prune** messages older than \`EG_RETENTION_DAYS\` and closed conversations
   older than \`EG_RETENTION_CLOSED_DAYS\` once per day.
7. **Heartbeat** \`EG_OPS_HEARTBEAT_URL\` so an external monitor notices a dead
   sweeper.

**Daily (09:00 Asia/Dhaka)**

8. **Digest** yesterday's turns to \`EG_OPS_ALERT_URL\`.

One queued item per minute is deliberate: Data Tables have no atomics, so a
small serial worker is safer than parallel assignment.`, 660, 560),
    scheduleTrigger('Every Minute', [40, 520], 1),
    scheduleTrigger('Every 5 Minutes', [40, 1640], 5),
    cronTrigger('Daily Digest', [40, 1840], '0 9 * * *'),

    // 1. stale lock
    dtUpdate('Release Expired Lock', [280, 240], 'eg_conversations', [
      { keyName: 'conversation_id', condition: 'eq', keyValue: '__assignment_lock__' },
      { keyName: 'assignment_lease_expires_ms', condition: 'lt', keyValue: '={{ Date.now() }}' }
    ], {
      assignment_lease_owner: '',
      assignment_lease_expires_ms: 0
    }),

    // 2. queued assignment — read a page of the oldest queued rows and rotate
    // through them, so one student who can never be placed (no counselor handles
    // their programme) cannot starve everyone behind them.
    dtGet('Get Queued', [280, 460], 'eg_assignments', [
      { keyName: 'status', condition: 'eq', keyValue: 'queued' }
    ], { returnAll: false, limit: 10, orderBy: ['assigned_at_ms', 'ASC'] }),
    code('Pick Queued', [400, 460], [], `const rows = $input.all().map((i) => i.json).filter((r) => r && r.assignment_id);
if (!rows.length) return [{ json: {} }];
rows.sort((a, b) => Number(a.assigned_at_ms || 0) - Number(b.assigned_at_ms || 0));
const slot = Math.floor(Date.now() / 60000) % rows.length;
return [{ json: rows[slot] }];`),
    ifNode('IF Queued', [520, 460], '={{ $json.assignment_id }}', NOT_EMPTY),
    dtGet('Get Queued Student', [760, 460], 'eg_students', [
      { keyName: 'student_id', condition: 'eq', keyValue: '={{ $json.student_id }}' }
    ], { returnAll: false, limit: 1 }),
    code('Build Assign Call', [1000, 460], [], `const q = $('Pick Queued').first().json;
return [{ json: {
  student_id: q.student_id,
  conversation_id: q.conversation_id,
  program: q.program,
  assignment_id: q.assignment_id,
  assigned_by: 'sweeper'
} }];`),
    http('Assign Queued', [1240, 460], {
      url: "={{ $env.EG_INTERNAL_BASE_URL + '/webhook/eg-assign' }}",
      headers: { 'X-EG-Token': '={{ $env.EG_INTERNAL_TOKEN || $env.WEBHOOK_SHARED_SECRET }}' },
      bodyExpression: '={{ JSON.stringify($json) }}',
      timeout: 30000,
      ignoreErrors: true
    }),
    code('Parse Assign Queued', [1480, 460], ['util'], `function unwrap(v) {
  if (Array.isArray(v)) return v.length ? v[0] : {};
  if (v && v.body !== undefined) return v.body;
  return v || {};
}
const d = unwrap($json);
// The assignment and the counselor notice are internal and always run; only
// the student-facing "counselor assigned" message waits for the manager's
// shift to end, because the bot must stay silent while she is on duty.
const managerOnDuty = EG.util.dutyFromEnv($env, Date.now()).onDuty;
return [{ json: Object.assign(d && d.action ? d : { action: 'error', error: 'assign_failed' }, { managerOnDuty }) }];`),
    ifNode('IF Assigned Now', [1720, 460], "={{ $json.action === 'assign' && $json.managerOnDuty !== true }}", TRUE),
    dtGet('Get Queued Conversation', [1960, 360], 'eg_conversations', [
      { keyName: 'conversation_id', condition: 'eq', keyValue: '={{ $("Pick Queued").first().json.conversation_id }}' }
    ], { returnAll: false, limit: 1 }),
    code('Build Assigned Reply', [2200, 360], ['profile', 'leadstate'], `const q = $('Pick Queued').first().json;
const s = $('Get Queued Student').first().json || {};
const c = $('Get Queued Conversation').first().json || {};
const a = $('Parse Assign Queued').first().json || {};
const counselor = a.counselor || {};
const flags = EG.util.parseJsonObject(c.flags_json, {});
const leadState = EG.leadstate.load(flags, s);
const payload = {
  chatId: q.conversation_id,
  conversation_id: q.conversation_id,
  language: c.language || 'en',
  category: 'counselor_assigned',
  student: s,
  program: { program_id: q.program || s.target_program || '', name: q.program || '' },
  questions: [],
  facts: {
    student_name: s.full_name || '',
    program: q.program || s.target_program || '',
    counselor_name: counselor.name || '',
    next_step: 'Your counselor will review the profile and contact you.'
  },
  counselor: { name: counselor.name || '' },
  lead_state: leadState,
  summary: EG.profile.profileSummary(s)
};
return [{ json: { payload } }];`),
    http('Reply Assigned', [2440, 360], {
      url: "={{ $env.EG_INTERNAL_BASE_URL + '/webhook/eg-reply' }}",
      headers: { 'X-EG-Token': '={{ $env.EG_INTERNAL_TOKEN || $env.WEBHOOK_SHARED_SECRET }}' },
      bodyExpression: '={{ JSON.stringify($json.payload) }}',
      timeout: 30000,
      ignoreErrors: true
    }),

    // 2b. recover messages left pending by a crash, restart or busy lease
    dtGet('Get Recoverable', [280, 1520], 'eg_messages', [
      { keyName: 'status', condition: 'eq', keyValue: 'pending_process' },
      { keyName: 'created_ms', condition: 'lt', keyValue: '={{ Date.now() - 45000 }}' },
      { keyName: 'created_ms', condition: 'gt', keyValue: '={{ Date.now() - 86400000 }}' }
    ], { returnAll: true, limit: 10, orderBy: ['created_ms', 'ASC'] }),
    code('Recover Plan', [520, 1520], ['util'], `const rows = $input.all()
  .map((i) => i.json)
  .filter((r) => r && r.message_id && r.status === 'pending_process' && String(r.conversation_id || '').indexOf('__') !== 0);
if (!rows.length) return [{ json: {} }];
// Recovery is batched by conversation: one orchestrator turn for the whole
// backlog, never one reply per stranded message.
const groups = {};
for (const r of rows) {
  const id = String(r.conversation_id || '');
  if (!id) continue;
  (groups[id] = groups[id] || []).push(r);
}
const ids = Object.keys(groups);
if (!ids.length) return [{ json: {} }];
ids.sort((a, b) => {
  const amin = Math.min.apply(null, groups[a].map((r) => Number(r.created_ms || 0)));
  const bmin = Math.min.apply(null, groups[b].map((r) => Number(r.created_ms || 0)));
  return amin - bmin;
});
const id = ids[0];
const batch = groups[id].sort((a, b) => Number(a.created_ms || 0) - Number(b.created_ms || 0));
let attempts = 0;
for (const r of batch) {
  let meta = {};
  try { meta = JSON.parse(r.meta_json || '{}') || {}; } catch (e) { meta = {}; }
  attempts = Math.max(attempts, Number(meta.recovery_attempts || 0));
}
const newest = batch[batch.length - 1];
const texts = batch.map((r) => String(r.body || '').trim()).filter(Boolean);
return [{ json: {
  message_id: String(newest.message_id),
  conversation_id: id,
  message_ids: batch.map((r) => String(r.message_id)),
  text: texts.join('\\n').slice(0, 8000),
  waId: String(newest.message_id),
  ts: Number(newest.wa_timestamp_ms || newest.created_ms || Date.now()),
  max_created_ms: Math.max.apply(null, batch.map((r) => Number(r.created_ms || 0))),
  attempts,
  exhausted: attempts >= 3,
  meta_json: JSON.stringify({ recovery_attempts: attempts })
} }];`),
    ifNode('IF Recovery Exhausted', [760, 1520], '={{ $json.conversation_id && $json.exhausted }}', TRUE),
    dtUpdate('Mark Recovery Failed', [1000, 1420], 'eg_messages', [
      { keyName: 'conversation_id', condition: 'eq', keyValue: '={{ $json.conversation_id }}' },
      { keyName: 'status', condition: 'eq', keyValue: 'pending_process' },
      { keyName: 'created_ms', condition: 'lte', keyValue: '={{ $json.max_created_ms }}' }
    ], {
      status: 'failed',
      error: 'recovery_exhausted_after_3'
    }),
    ifNode('IF Recovery Ops', [1240, 1420], '={{ !!$env.EG_OPS_WEBHOOK_URL }}', TRUE),
    http('Recovery Ops', [1480, 1420], {
      url: '={{ $env.EG_OPS_WEBHOOK_URL }}',
      bodyExpression: "={{ JSON.stringify({ text: 'Message recovery exhausted for ' + $('Recover Plan').first().json.conversation_id + ' after ' + $('Recover Plan').first().json.attempts + ' attempts' }) }}",
      ignoreErrors: true
    }),
    ifNode('IF Recovery Ready', [1000, 1560], '={{ $json.conversation_id }}', NOT_EMPTY),
    http('Call Recover', [1240, 1560], {
      url: "={{ $env.EG_INTERNAL_BASE_URL + '/webhook/eg-orchestrator' }}",
      headers: { 'X-EG-Token': '={{ $env.EG_INTERNAL_TOKEN || $env.WEBHOOK_SHARED_SECRET }}' },
      bodyExpression: "={{ JSON.stringify({ kind: 'user', chatId: $('Recover Plan').first().json.conversation_id, text: $('Recover Plan').first().json.text, waId: $('Recover Plan').first().json.waId, ts: $('Recover Plan').first().json.ts, message_ids: $('Recover Plan').first().json.message_ids, recovered: true }) }}",
      timeout: '={{ Number($env.EG_ORCH_TIMEOUT_MS || 12000) }}',
      ignoreErrors: true
    }),
    code('Parse Recovery Ack', [1480, 1560], [], `function unwrap(v) {
  if (Array.isArray(v)) return v.length ? v[0] : {};
  if (v && v.body !== undefined) return v.body;
  return v || {};
}
const d = unwrap($json);
const status = String(d.status || (d.error ? 'error' : 'unknown'));
const ok = status === 'accepted' || status === 'duplicate' || status === 'paused';
return [{ json: { ok, status, error: d.error ? String(d.error.message || d.error).slice(0, 300) : '' } }];`),
    ifNode('IF Recovery Ok', [1720, 1560], '={{ $json.ok }}', TRUE),
    dtUpdate('Mark Recovery Done', [1960, 1460], 'eg_messages', [
      { keyName: 'conversation_id', condition: 'eq', keyValue: "={{ $('Recover Plan').first().json.conversation_id }}" },
      { keyName: 'status', condition: 'eq', keyValue: 'pending_process' },
      { keyName: 'created_ms', condition: 'lte', keyValue: "={{ $('Recover Plan').first().json.max_created_ms }}" }
    ], { status: 'processed', error: '' }),
    code('Bump Recovery', [1960, 1660], [], `const p = $('Recover Plan').first().json;
const ack = $json || {};
// A live processing lease on the same chat is transient, not a failed
// delivery: leave the attempt counter alone and try again next sweep.
if (String(ack.status || '') === 'busy') return [];
let meta = {};
try { meta = JSON.parse(p.meta_json || '{}') || {}; } catch (e) { meta = {}; }
meta.recovery_attempts = Number(p.attempts || 0) + 1;
meta.last_recovery_error = String(ack.error || ack.status || 'not_accepted').slice(0, 200);
return [{ json: { conversation_id: p.conversation_id, max_created_ms: p.max_created_ms, meta_json: JSON.stringify(meta) } }];`),
    dtUpdate('Save Recovery Attempt', [2200, 1660], 'eg_messages', [
      { keyName: 'conversation_id', condition: 'eq', keyValue: '={{ $json.conversation_id }}' },
      { keyName: 'status', condition: 'eq', keyValue: 'pending_process' },
      { keyName: 'created_ms', condition: 'lte', keyValue: '={{ $json.max_created_ms }}' }
    ], { meta_json: '={{ $json.meta_json }}' }),

    // 3. follow-up (ordered by most recent activity so closed legacy rows cannot starve active chats)
    dtGet('Get Conversations', [280, 680], 'eg_conversations', [
      { keyName: 'conversation_id', condition: 'isNotEmpty' }
    ], { returnAll: true, limit: 200, orderBy: ['last_activity_ms', 'DESC'] }),
    code('Select Followup', [520, 680], ['state', 'util'], `const now = Date.now();
// Manager duty hours: while the human manager is on duty the bot sends no
// proactive nudges. Inbound replies are handled by EG · 02.
const duty = EG.util.dutyFromEnv($env, now);
if (duty.onDuty) return [{ json: {} }];
// Dhaka quiet hours: never open a proactive conversation at night. Inbound
// replies are unaffected; only the nudge is delayed to the next sweep.
const quiet = EG.util.quietHours(
  now,
  Number($env.EG_QUIET_HOURS_START || 22),
  Number($env.EG_QUIET_HOURS_END || 9),
  Number($env.EG_QUIET_HOURS_OFFSET_MIN || 360)
);
if (quiet) return [{ json: {} }];
const rows = $input.all().map((i) => i.json).filter((r) => r && r.conversation_id && r.conversation_id !== '__assignment_lock__');
const cfg = { followupHours: Number($env.EG_FOLLOWUP_HOURS || 24), followupMax: Number($env.EG_FOLLOWUP_MAX || 3) };
const hit = rows.map((r) => EG.state.deserializeConversation(r)).find((c) => EG.state.shouldFollowUp(c, now, cfg));
return [{ json: hit ? { conversation: hit } : {} }];`),
    ifNode('IF Followup', [760, 680], '={{ $json.conversation.conversation_id }}', NOT_EMPTY),
    dtGet('Get Followup Student', [1000, 680], 'eg_students', [
      { keyName: 'student_id', condition: 'eq', keyValue: '={{ $json.conversation.student_id }}' }
    ], { returnAll: false, limit: 1 }),
    code('Build Followup Payload', [1240, 680], ['profile', 'leadstate'], `const c = $('Select Followup').first().json.conversation;
const s = $('Get Followup Student').first().json || {};
const flags = EG.util.parseJsonObject(c.flags_json, {});
const leadState = EG.leadstate.load(flags, s);
const nextQ = EG.leadstate.nextPrompt(leadState);
const payload = {
  chatId: c.conversation_id,
  conversation_id: c.conversation_id,
  language: c.language || 'en',
  category: 'followup',
  student: s,
  program: { program_id: s.target_program || '', name: s.target_program || '' },
  questions: [],
  facts: {
    student_name: s.full_name || '',
    program: s.target_program || '',
    next_missing: nextQ ? (nextQ.label || nextQ.field || '') : ''
  },
  summary: EG.profile.profileSummary(s),
  lead_state: leadState,
  recent_template_ids: Array.isArray(c.recent_template_ids) ? c.recent_template_ids : [],
  recent_outbound_hashes: Array.isArray(c.recent_outbound_hashes) ? c.recent_outbound_hashes : [],
  seed: String(c.conversation_id || '') + '|followup|' + String(c.nudge_count || 0)
};
return [{ json: { payload } }];`),
    http('Reply Followup', [1480, 680], {
      url: "={{ $env.EG_INTERNAL_BASE_URL + '/webhook/eg-reply' }}",
      headers: { 'X-EG-Token': '={{ $env.EG_INTERNAL_TOKEN || $env.WEBHOOK_SHARED_SECRET }}' },
      bodyExpression: '={{ JSON.stringify($json.payload) }}',
      timeout: 30000,
      ignoreErrors: true
    }),
    ifNode('IF Followup Sent', [1600, 680], '={{ $json.sent }}', TRUE),
    code('Build Followup Update', [1720, 680], ['state'], `const c = $('Select Followup').first().json.conversation;
const r = $('Reply Followup').first().json || {};
const now = Date.now();
const conv = EG.state.deserializeConversation(c);
const updated = EG.state.recordOutbound(conv, String(r.text || ''), String(r.template_id || ''), now);
const row = EG.state.serializeConversation(updated);
return [{ json: {
  conversation_id: row.conversation_id,
  nudge_count: Number(c.nudge_count || 0) + 1,
  current_step: 'followup',
  recent_template_ids: row.recent_template_ids,
  last_outbound_hash: row.last_outbound_hash,
  recent_outbound_hashes: row.recent_outbound_hashes,
  last_activity_ms: now,
  updated_at: new Date(now).toISOString()
} }];`),
    dtUpdate('Update Followup', [1960, 680], 'eg_conversations', [
      { keyName: 'conversation_id', condition: 'eq', keyValue: '={{ $json.conversation_id }}' }
    ], {
      nudge_count: '={{ $json.nudge_count }}',
      current_step: '={{ $json.current_step }}',
      recent_template_ids: '={{ $json.recent_template_ids }}',
      last_outbound_hash: '={{ $json.last_outbound_hash }}',
      recent_outbound_hashes: '={{ $json.recent_outbound_hashes }}',
      last_activity_ms: '={{ $json.last_activity_ms }}',
      updated_at: '={{ $json.updated_at }}'
    }),

    // 4. idle close
    code('Select Idle', [520, 900], ['state'], `const now = Date.now();
const rows = $input.all().map((i) => i.json).filter((r) => r && r.conversation_id && r.conversation_id !== '__assignment_lock__');
const cfg = { idleCloseHours: Number($env.EG_IDLE_CLOSE_HOURS || 72) };
const out = rows
  .map((r) => EG.state.deserializeConversation(r))
  .filter((c) => EG.state.shouldClose(c, now, cfg))
  .slice(0, 20)
  .map((c) => ({
    conversation_id: c.conversation_id,
    state: 'closed',
    current_step: 'idle_closed',
    ai_paused: true,
    pause_reason: 'idle_closed',
    paused_until_ms: 0,
    updated_at: new Date(now).toISOString()
  }));
return out.length ? out.map((json) => ({ json })) : [{ json: {} }];`),
    ifNode('IF Idle', [760, 900], '={{ $json.conversation_id }}', NOT_EMPTY),
    dtUpdate('Close Idle', [1000, 900], 'eg_conversations', [
      { keyName: 'conversation_id', condition: 'eq', keyValue: '={{ $json.conversation_id }}' }
    ], {
      state: '={{ $json.state }}',
      current_step: '={{ $json.current_step }}',
      ai_paused: '={{ $json.ai_paused }}',
      pause_reason: '={{ $json.pause_reason }}',
      paused_until_ms: '={{ $json.paused_until_ms }}',
      updated_at: '={{ $json.updated_at }}'
    }),

    // 5. retention
    dtGet('Get Retention Row', [280, 1120], 'eg_conversations', [
      { keyName: 'conversation_id', condition: 'eq', keyValue: '__assignment_lock__' }
    ], { returnAll: false, limit: 1 }),
    ifNode('IF Retention Due', [520, 1120], '={{ Date.now() - Number($json.last_retention_ms || 0) > 86400000 }}', TRUE),
    dtDelete('Delete Old Messages', [760, 1120], 'eg_messages', [
      { keyName: 'created_ms', condition: 'lt', keyValue: '={{ Date.now() - Number($env.EG_RETENTION_DAYS || 90) * 86400000 }}' }
    ]),
    dtUpdate('Update Retention', [1000, 1120], 'eg_conversations', [
      { keyName: 'conversation_id', condition: 'eq', keyValue: '__assignment_lock__' }
    ], {
      last_retention_ms: '={{ Date.now() }}'
    }),
    // Funnel counters follow the message retention (eg_turns holds no message text).
    dtDelete('Delete Old Turns', [1120, 1120], 'eg_turns', [
      { keyName: 'created_ms', condition: 'lt', keyValue: '={{ Date.now() - Number($env.EG_RETENTION_DAYS || 90) * 86400000 }}' }
    ]),
    // Conversation rows are removed only when closed AND past the longer
    // window, so a closed chat never loses the audit trail while the messages
    // it references are still inside EG_RETENTION_DAYS.
    dtDelete('Delete Old Conversations', [1240, 1120], 'eg_conversations', [
      { keyName: 'state', condition: 'eq', keyValue: 'closed' },
      { keyName: 'last_activity_ms', condition: 'lt', keyValue: '={{ Date.now() - Number($env.EG_RETENTION_CLOSED_DAYS || 365) * 86400000 }}' }
    ]),

    // 6. WAHA health (driven by Every 5 Minutes — no duplicate 5-min trigger)
    http('WAHA Health', [300, 1400], {
      url: 'http://waha:3000/api/sessions/default',
      headers: { 'X-Api-Key': '={{ $env.WAHA_API_KEY }}' },
      method: 'GET',
      timeout: 5000,
      ignoreErrors: true
    }),
    code('Build WAHA Health', [540, 1400], ['util'], `const j = $json || {};
const status = String(j.status || (j.engine && j.engine.state) || 'UNKNOWN').toUpperCase();
const down = status !== 'WORKING';
if (!down) return [{ json: { down: false, status } }];
const now = Date.now();
const row = {
  message_id: 'waha-health-' + now,
  conversation_id: '__ops__',
  student_id: '',
  direction: 'system',
  kind: 'session',
  body: 'WAHA health check: session is ' + status,
  body_hash: EG.util.hash('waha|' + status),
  status: 'error',
  spam_score: 0,
  template_id: '',
  ai_mode: 'system',
  error: 'waha_not_working',
  wa_timestamp_ms: now,
  created_ms: now,
  execution_id: String($execution.id || ''),
  meta_json: JSON.stringify({ status, source: 'health_check' })
};
return [{ json: { down: true, status, row, alert: 'WAHA health: session is ' + status } }];`),
    ifNode('IF WAHA Down', [780, 1400], '={{ $json.down }}', TRUE),
    dtInsert('Log WAHA Health', [1020, 1400], 'eg_messages', {
      message_id: '={{ $json.row.message_id }}',
      conversation_id: '={{ $json.row.conversation_id }}',
      student_id: '={{ $json.row.student_id }}',
      direction: '={{ $json.row.direction }}',
      kind: '={{ $json.row.kind }}',
      body: '={{ $json.row.body }}',
      body_hash: '={{ $json.row.body_hash }}',
      status: '={{ $json.row.status }}',
      spam_score: '={{ $json.row.spam_score }}',
      template_id: '={{ $json.row.template_id }}',
      ai_mode: '={{ $json.row.ai_mode }}',
      error: '={{ $json.row.error }}',
      wa_timestamp_ms: '={{ $json.row.wa_timestamp_ms }}',
      created_ms: '={{ $json.row.created_ms }}',
      execution_id: '={{ $json.row.execution_id }}',
      meta_json: '={{ $json.row.meta_json }}'
    }),
    ifNode('IF WAHA Ops', [1260, 1400], '={{ !!$env.EG_OPS_WEBHOOK_URL }}', TRUE),
    http('WAHA Ops', [1500, 1400], {
      url: '={{ $env.EG_OPS_WEBHOOK_URL }}',
      bodyExpression: "={{ JSON.stringify({ text: $('Build WAHA Health').first().json.alert }) }}",
      ignoreErrors: true
    }),

    // 7. heartbeat — proves the sweeper is alive, not just that it is not erroring
    ifNode('IF Heartbeat URL', [280, 1900], '={{ !!$env.EG_OPS_HEARTBEAT_URL }}', TRUE),
    http('Heartbeat', [520, 1900], {
      url: '={{ $env.EG_OPS_HEARTBEAT_URL }}',
      method: 'GET',
      timeout: 5000,
      ignoreErrors: true
    }),

    // 8. daily digest from eg_turns (no PII: counts only)
    dtGet('Get Digest Turns', [280, 2100], 'eg_turns', [
      { keyName: 'created_ms', condition: 'gte', keyValue: '={{ Date.now() - 86400000 }}' }
    ], { returnAll: true, limit: 5000 }),
    code('Build Digest', [520, 2100], [], `const rows = $input.all().map((i) => i.json).filter((r) => r && r.turn_id);
const conversations = new Set();
const languages = {};
let sent = 0;
let finished = 0;
for (const r of rows) {
  if (r.conversation_id) conversations.add(String(r.conversation_id));
  const lang = String(r.language || 'unknown');
  languages[lang] = (languages[lang] || 0) + 1;
  if (r.sent === true) sent += 1;
  if (String(r.action || '') === 'evaluate') finished += 1;
}
const langText = Object.keys(languages).sort().map((k) => k + '=' + languages[k]).join(' ');
return [{ json: {
  text: 'EG digest (24h): ' + rows.length + ' turns, ' + conversations.size + ' chats, '
    + sent + ' sent, ' + finished + ' completed' + (langText ? ' — ' + langText : ''),
  turns: rows.length
} }];`),
    ifNode('IF Digest URL', [760, 2100], '={{ !!$env.EG_OPS_ALERT_URL }}', TRUE),
    http('Digest Ops', [1000, 2100], {
      url: '={{ $env.EG_OPS_ALERT_URL }}',
      bodyExpression: "={{ JSON.stringify({ text: $('Build Digest').first().json.text }) }}",
      ignoreErrors: true
    }),

    // 9. manager duty catch-up — once per duty day, five minutes after the
    // shift ends, hand the manager's unanswered chats from the shift back to
    // the bot. The marker lives in the lock row's flags_json, so no new
    // Data Table column is needed.
    dtGet('Get Duty Row', [280, 2320], 'eg_conversations', [
      { keyName: 'conversation_id', condition: 'eq', keyValue: '__assignment_lock__' }
    ], { returnAll: false, limit: 1 }),
    code('Duty Catchup Plan', [520, 2320], ['util'], `const now = Date.now();
const row = $('Get Duty Row').first().json || {};
const duty = EG.util.dutyFromEnv($env, now);
const flags = EG.util.parseJsonObject(row.flags_json, {});
const graceMs = 5 * 60 * 1000;
const due = duty.enabled
  && duty.isDutyDay
  && !duty.crossesMidnight
  && now >= duty.todayEndMs + graceMs
  && now < duty.localDayStartMs + 86400000
  && flags.duty_catchup_day !== duty.date;
const nextFlags = Object.assign({}, flags, { duty_catchup_day: duty.date });
return [{ json: due ? {
  due: true,
  dayKey: duty.date,
  windowStartMs: duty.todayStartMs,
  windowEndMs: duty.todayEndMs,
  now,
  flags_json: JSON.stringify(nextFlags)
} : { due: false } }];`),
    ifNode('IF Duty Catchup Due', [760, 2320], '={{ $json.due }}', TRUE),
    dtGet('Get Duty Messages', [1000, 2320], 'eg_messages', [
      { keyName: 'created_ms', condition: 'gte', keyValue: "={{ $('Duty Catchup Plan').first().json.windowStartMs }}" }
    ], { returnAll: true, orderBy: ['created_ms', 'ASC'] }),
    code('Build Duty Catchup', [1240, 2320], ['util'], `const plan = $('Duty Catchup Plan').first().json;
const rows = $input.all().map((i) => i.json).filter((r) => r && r.message_id);
const list = EG.util.dutyUnanswered(rows, plan.windowStartMs, plan.windowEndMs);
if (!list.length) return [{ json: {} }];
return list.map((p) => ({ json: {
  kind: 'user',
  chatId: p.chatId,
  text: p.text,
  waId: p.waId,
  ts: p.ts,
  message_ids: p.message_ids,
  persisted: true
} }));`),
    ifNode('IF Duty Catchup Ready', [1480, 2320], '={{ $json.chatId }}', NOT_EMPTY),
    http('Call Duty Catchup', [1720, 2320], {
      url: "={{ $env.EG_INTERNAL_BASE_URL + '/webhook/eg-orchestrator' }}",
      headers: { 'X-EG-Token': '={{ $env.EG_INTERNAL_TOKEN || $env.WEBHOOK_SHARED_SECRET }}' },
      bodyExpression: "={{ JSON.stringify($json) }}",
      timeout: '={{ Number($env.EG_ORCH_TIMEOUT_MS || 12000) }}',
      ignoreErrors: true
    }),
    // Only mark the duty day done when every catch-up call was acknowledged.
    // Anything else (busy lease, timeout, restart) leaves the marker unset so
    // the next sweep retries; chats answered meanwhile answer 'duplicate'.
    code('Parse Duty Ack', [1960, 2320], [], `function unwrap(v) {
  if (Array.isArray(v)) return v.length ? v[0] : {};
  if (v && v.body !== undefined) return v.body;
  return v || {};
}
const items = $input.all();
const statuses = [];
let ok = 0;
for (const it of items) {
  const d = unwrap(it && it.json);
  const status = String(d.status || (d.error ? 'error' : 'unknown'));
  statuses.push(status);
  if (status === 'accepted' || status === 'duplicate' || status === 'paused') ok++;
}
return [{ json: {
  total: items.length,
  ok,
  all_ok: items.length > 0 && ok === items.length,
  statuses: statuses.slice(0, 20)
} }];`),
    ifNode('IF Duty Ack Ok', [2120, 2320], '={{ $json.all_ok }}', TRUE),
    dtUpdate('Mark Duty Catchup Done', [2360, 2320], 'eg_conversations', [
      { keyName: 'conversation_id', condition: 'eq', keyValue: '__assignment_lock__' }
    ], {
      flags_json: "={{ $('Duty Catchup Plan').first().json.flags_json }}"
    })
  ];

  return workflow('EG · 07 Sweeper', nodes, [
    ['Every Minute', 'Release Expired Lock'],
    ['Every Minute', 'Get Queued'],
    ['Get Queued', 'Pick Queued'],
    ['Pick Queued', 'IF Queued'],
    ['IF Queued', 'Get Queued Student', 0],
    ['Get Queued Student', 'Build Assign Call'],
    ['Build Assign Call', 'Assign Queued'],
    ['Assign Queued', 'Parse Assign Queued'],
    ['Parse Assign Queued', 'IF Assigned Now'],
    ['IF Assigned Now', 'Get Queued Conversation', 0],
    ['Get Queued Conversation', 'Build Assigned Reply'],
    ['Build Assigned Reply', 'Reply Assigned'],
    ['Every Minute', 'Get Recoverable'],
    ['Get Recoverable', 'Recover Plan'],
    ['Recover Plan', 'IF Recovery Exhausted'],
    ['IF Recovery Exhausted', 'Mark Recovery Failed', 0],
    ['Mark Recovery Failed', 'IF Recovery Ops'],
    ['IF Recovery Ops', 'Recovery Ops', 0],
    ['IF Recovery Exhausted', 'IF Recovery Ready', 1],
    ['IF Recovery Ready', 'Call Recover', 0],
    ['Call Recover', 'Parse Recovery Ack'],
    ['Parse Recovery Ack', 'IF Recovery Ok'],
    ['IF Recovery Ok', 'Mark Recovery Done', 0],
    ['IF Recovery Ok', 'Bump Recovery', 1],
    ['Bump Recovery', 'Save Recovery Attempt'],
    ['Every 5 Minutes', 'Get Conversations'],
    ['Get Conversations', 'Select Followup'],
    ['Select Followup', 'IF Followup'],
    ['IF Followup', 'Get Followup Student', 0],
    ['Get Followup Student', 'Build Followup Payload'],
    ['Build Followup Payload', 'Reply Followup'],
    ['Reply Followup', 'IF Followup Sent'],
    ['IF Followup Sent', 'Build Followup Update', 0],
    ['Build Followup Update', 'Update Followup'],
    ['Get Conversations', 'Select Idle'],
    ['Select Idle', 'IF Idle'],
    ['IF Idle', 'Close Idle', 0],
    ['Every 5 Minutes', 'Get Retention Row'],
    ['Get Retention Row', 'IF Retention Due'],
    ['IF Retention Due', 'Delete Old Messages', 0],
    ['Delete Old Messages', 'Update Retention'],
    ['Update Retention', 'Delete Old Turns'],
    ['Delete Old Turns', 'Delete Old Conversations'],
    ['Every 5 Minutes', 'IF Heartbeat URL'],
    ['IF Heartbeat URL', 'Heartbeat', 0],
    ['Every 5 Minutes', 'WAHA Health'],
    ['WAHA Health', 'Build WAHA Health'],
    ['Build WAHA Health', 'IF WAHA Down'],
    ['IF WAHA Down', 'Log WAHA Health', 0],
    ['Log WAHA Health', 'IF WAHA Ops'],
    ['IF WAHA Ops', 'WAHA Ops', 0],
    ['Daily Digest', 'Get Digest Turns'],
    ['Get Digest Turns', 'Build Digest'],
    ['Build Digest', 'IF Digest URL'],
    ['IF Digest URL', 'Digest Ops', 0],
    ['Every 5 Minutes', 'Get Duty Row'],
    ['Get Duty Row', 'Duty Catchup Plan'],
    ['Duty Catchup Plan', 'IF Duty Catchup Due'],
    ['IF Duty Catchup Due', 'Get Duty Messages', 0],
    ['Get Duty Messages', 'Build Duty Catchup'],
    ['Build Duty Catchup', 'IF Duty Catchup Ready'],
    ['IF Duty Catchup Ready', 'Call Duty Catchup', 0],
    ['IF Duty Catchup Ready', 'Mark Duty Catchup Done', 1],
    ['Call Duty Catchup', 'Parse Duty Ack'],
    ['Parse Duty Ack', 'IF Duty Ack Ok'],
    ['IF Duty Ack Ok', 'Mark Duty Catchup Done', 0]
  ], { executionTimeout: 50 });
}

// ===========================================================================
//  EG · 10 Lead Sync — outbound POST to the separate CRM website
// ===========================================================================
function buildLeadSync() {
  const syncCols = {
    sync_id: '={{ $json.row.sync_id }}',
    student_id: '={{ $json.row.student_id }}',
    conversation_id: '={{ $json.row.conversation_id }}',
    reference: '={{ $json.row.reference }}',
    idempotency_key: '={{ $json.row.idempotency_key }}',
    payload_json: '={{ $json.row.payload_json }}',
    status: '={{ $json.row.status }}',
    attempt: '={{ $json.row.attempt }}',
    http_status: '={{ $json.row.http_status }}',
    remote_lead_id: '={{ $json.row.remote_lead_id }}',
    error: '={{ $json.row.error }}',
    next_retry_ms: '={{ $json.row.next_retry_ms }}',
    created_at: '={{ $json.row.created_at }}',
    updated_at: '={{ $json.row.updated_at }}',
    last_attempt_at: '={{ $json.row.last_attempt_at }}'
  };

  const nodes = [
    board('Board · 1 Ingress', [20, 20], `## 🟦 BLUE BOARD — 1 · INGRESS

\`POST /webhook/eg-lead-sync\`, header \`X-EG-Token\`.

Called by **EG · 02 Orchestrator** after \`Finalize\` when the intake is complete
(\`action = final\`). It is also safe to call by hand for a replay.

**In:** \`{ student, conversation, eligibility, assignment, counselor, source, campaign }\`
**Out:** \`{ ok, status, reference, remote_lead_id, attempt, error }\`

The webhook always answers **200**; the body carries the outcome. A failure here
never blocks or rolls back the WhatsApp reply — the reply has already been sent.`, 980, 480, 5),

    board('Board · 2 Map', [260, 560], `## 🟪 PURPLE BOARD — 2 · MAP + VALIDATE

\`lib/leadforward.cjs\` does the mapping (no model, no guessing):

| internal | leads column |
|---|---|
| student.full_name | \`full_name\` |
| student.phone / wa_chat_id | \`phone\`, \`phone_normalized\` |
| student.date_of_birth / gender | \`date_of_birth\`, \`gender\` |
| target_program + programme_field | \`interest\` |
| eligibility_status | \`lead_quality\` (NOT_ELIGIBLE → cold, COUNSELOR_REVIEW → warm) |
| conversation_id | \`whatsapp_id\` → receiver appends it to \`notes\` |
| env \`EG_LEAD_SOURCE_SLUG\` | \`source_ref\` → resolved to \`source_id\` by the receiver |
| env \`EG_LEAD_BRANCH_REF\` | \`branch_ref\` → resolved against \`branches.code\` (\`BD\`, \`KR\`) |

\`reference\` = \`EG-\` + 21 chars, derived from student + programme + intake + month.
Same lead ⇒ same reference ⇒ the receiver can de-duplicate safely. The portal
stores it in \`leads.external_reference\` and keeps its own \`LC-000123\` reference.

\`qualification_status=pending\`, \`current_status=new\`, \`priority=normal\` are always sent.
Validation mirrors the Laravel rules; **422-class problems are caught here**, before
the network call, and logged with \`status=invalid\`.`, 980, 340, 6),

    board('Board · 3 Errors', [260, 900], `## 🟥 RED BOARD — 3 · VALIDATION FAILURES

A payload that fails validation is **never sent**. It is written to
\`eg_lead_sync\` with \`status=invalid\` and the exact field:rule list, so the
operator can fix the profile and replay.

Terminal responses (401, 403, 404, 409-conflict, other 4xx) also land here in
spirit: they are logged as \`failed\` / \`auth_failed\` and **not retried**, because
repeating them cannot succeed.`, 760, 300, 3),

    board('Board · 4 Dedupe', [980, 800], `## ⬜ GREY BOARD — 4 · DEDUPE

\`eg_lead_sync\` is keyed by \`sync_id = ls-<hash(reference)>\`.

* \`sent\` or \`duplicate\` already on file → return \`status=duplicate\` without a
  second network call.
* \`failed\` / \`invalid\` → fall through and try again.
* \`sending\` older than the lease → picked up by the retry queue on board 6.

The receiver also keys on the same value: the Endow portal stores \`reference\`
in \`leads.external_reference\` and checks it before its phone/email heuristic, so
a race that slips past this check returns **200 duplicate**, not a double lead.
A known phone with a *new* reference is merged into the existing lead
(\`updated: true\`) instead of being discarded.`, 1000, 300, 7),

    board('Board · 5 Send', [1220, 1100], `## 🟩 GREEN BOARD — 5 · SEND + CLASSIFY

\`POST $env.EG_LEAD_API_URL\` — for the Endow portal:
\`https://<host>/api/integrations/whatsapp/leads\`.

Headers: \`Authorization: Bearer $env.EG_LEAD_API_TOKEN\`,
\`Idempotency-Key\`, \`X-EG-Reference\`, \`X-EG-Source\`, \`Accept: application/json\`.

The token must equal the portal's \`WHATSAPP_AI_INTEGRATION_KEY\`; the portal's
own \`reference\` stays \`LC-000123\` and our reference is kept beside it in
\`leads.external_reference\`.

\`neverError + fullResponse\` means every HTTP status is inspected, not thrown:

| status | outcome | retry |
|---|---|---|
| 200 / 201 | \`created\` (or \`duplicate\` if the body says so) | no |
| 200 \`duplicate:true\` | \`duplicate\` (\`updated:true\` = merged) | no |
| 409 | \`duplicate\` / \`conflict\` | no |
| 422 | \`validation_error\` + field errors | no |
| 401 / 403 | \`auth_error\` | no |
| 429 | \`rate_limited\` (honours \`Retry-After\`) | yes |
| 408 / 5xx / no response | \`timeout\` / \`server_error\` / \`network_error\` | yes |

Every attempt is written back to \`eg_lead_sync\`; the final row is the audit trail.`, 1500, 300, 4),

    board('Board · 6 Retry', [2400, 1360], `## 🟨 YELLOW BOARD — 6 · BOUNDED RETRY

No in-workflow wait or fast retry lane: a retryable failure answers
\`queued_retry\` immediately with \`next_retry_ms = now + 60 s\`, and the slow
lane sends the stored \`payload_json\` again. Total attempts are capped at
\`EG_LEAD_SYNC_MAX_ATTEMPTS + 3\`; 429 honours \`Retry-After\` (bounded).
Exhausted rows end with \`next_retry_ms = 0\`.`, 700, 260, 1),

    board('Board · 7 Queue', [20, 1620], `## ⬜ GREY BOARD — 7 · RETRY QUEUE

\`Schedule Trigger\` (5 min) → \`eg_lead_sync\` where \`next_retry_ms > 0\`.

One row per run, oldest due first. The stored \`payload_json\` is replayed verbatim,
so the retry is byte-identical to the original request and the
\`Idempotency-Key\` still matches.

Set \`EG_LEAD_SYNC_ENABLED=false\` to pause forwarding; set
\`EG_LEAD_API_URL\` empty to run in "log only" mode (\`status=skipped\`).`, 1000, 260, 7),

    // --- ingress -----------------------------------------------------------
    webhook('Lead Sync Webhook', [60, 440], 'eg-lead-sync', 'lastNode', 'eg-lead-sync'),
    code('Init', [300, 440], ['util'], `const expected = String($env.WEBHOOK_SHARED_SECRET || '');
const internal = String($env.EG_INTERNAL_TOKEN || '');
const h = $json.headers || {};
const got = String(h['x-eg-token'] || h['X-EG-Token'] || '');
const authorized = (expected.length > 0 && EG.util.safeEqual(got, expected))
  || (internal.length > 0 && EG.util.safeEqual(got, internal));
const b = $json.body || {};
const reasons = (b.eligibility && b.eligibility.reasons) || [];
return [{ json: {
  authorized,
  ageBlocked: reasons.indexOf('age_above') > -1,
  enabled: String($env.EG_LEAD_SYNC_ENABLED || 'true') !== 'false',
  student: b.student || {},
  conversation: b.conversation || {},
  eligibility: b.eligibility || {},
  assignment: b.assignment || {},
  counselor: b.counselor || {},
  source: String(b.source || $env.EG_LEAD_SOURCE_SLUG || 'whatsapp'),
  campaign: String(b.campaign || $env.EG_LEAD_CAMPAIGN || ''),
  branch: String(b.branch || $env.EG_LEAD_BRANCH_REF || ''),
  collected_by: String(b.collected_by || $env.EG_LEAD_COLLECTED_BY_REF || ''),
  trigger: String(b.trigger || 'orchestrator')
} }];`),
    ifNode('IF Authorized', [540, 440], '={{ $json.authorized }}', TRUE),
    code('Unauthorized', [780, 340], [], `return [{ json: { ok: false, status: 'unauthorized', error: 'missing or invalid X-EG-Token' } }];`),
    ifNode('IF Age Blocked', [540, 340], '={{ $json.ageBlocked }}', TRUE),
    code('Blocked Out', [780, 220], [], `return [{ json: { ok: false, status: 'skipped', reason: 'age_above' } }];`),
    ifNode('IF Enabled', [540, 640], '={{ $json.enabled }}', TRUE),
    code('Disabled Out', [780, 520], [], `return [{ json: { ok: false, status: 'disabled', reason: 'EG_LEAD_SYNC_ENABLED=false' } }];`),

    // --- map + validate (single Code node) ---------------------------------
    code('Build Payload', [300, 660], ['leadforward'], `const it = $('Init').first().json;
const maxAttempts = Number($env.EG_LEAD_SYNC_MAX_ATTEMPTS || 4);
const p = EG.leadforward.prepare({
  student: it.student,
  conversation: it.conversation,
  eligibility: it.eligibility,
  assignment: it.assignment,
  counselor: it.counselor,
  options: {
    nowMs: Date.now(),
    sourceRef: it.source,
    sourceId: $env.EG_LEAD_SOURCE_ID || '',
    sourceDetails: 'WhatsApp · ' + String(it.conversation.conversation_id || it.student.wa_chat_id || ''),
    campaign: it.campaign,
    branchRef: it.branch,
    branchId: $env.EG_LEAD_BRANCH_ID || '',
    collectedByRef: it.collected_by,
    collectedById: $env.EG_LEAD_COLLECTED_BY_ID || '',
    token: String($env.EG_LEAD_API_TOKEN || ''),
    includeMeta: String($env.EG_LEAD_INCLUDE_META || 'true') !== 'false',
    strictEnums: String($env.EG_LEAD_STRICT_ENUMS || 'false') === 'true',
    shortlist: (it.eligibility && it.eligibility.shortlist) || [],
    maxAttempts
  }
});
const v = p.validation || { ok: false, errors: [{ field: 'payload', rule: 'missing', message: 'no payload' }], warnings: [] };
return [{ json: {
  payload: p.payload,
  row: p.row,
  headers: p.headers,
  idempotencyKey: p.idempotencyKey,
  maxAttempts: p.maxAttempts,
  valid: v.ok,
  errors: v.errors,
  warnings: v.warnings
} }];`),
    ifNode('IF Valid', [780, 660], '={{ $json.valid }}', TRUE),
    ifNode('IF Configured', [1020, 660], '={{ !!$env.EG_LEAD_API_URL }}', TRUE),

    // --- invalid -----------------------------------------------------------
    code('Build Invalid Row', [300, 980], ['leadforward'], `const p = $('Build Payload').first().json;
const now = new Date().toISOString();
const errs = p.errors || [];
// A payload with no usable name/phone is an incomplete profile, not a broken
// integration call: record it as skipped so the sync table stays a health
// signal instead of filling with invalid rows for half-finished chats.
const profileFields = { full_name: true, phone: true, phone_normalized: true };
const onlyMissingProfile = errs.length > 0 && errs.every((e) => profileFields[e.field] && e.rule === 'required');
const status = onlyMissingProfile ? 'skipped' : 'invalid';
const error = onlyMissingProfile
  ? 'incomplete_profile: missing ' + errs.map((e) => e.field).join(', ')
  : errs.map((e) => e.field + ':' + e.rule).join(', ');
const row = Object.assign({}, p.row, {
  status: status,
  error: error.slice(0, 1000),
  next_retry_ms: 0,
  updated_at: now
});
return [{ json: {
  row,
  response: {
    ok: false,
    status: status,
    reference: p.payload.reference,
    errors: p.errors,
    warnings: p.warnings
  }
} }];`),
    dtUpsert('Save Invalid', [540, 980], 'eg_lead_sync', [
      { keyName: 'sync_id', condition: 'eq', keyValue: '={{ $json.row.sync_id }}' }
    ], syncCols),
    code('Respond Invalid', [780, 980], [], `return [{ json: $('Build Invalid Row').first().json.response }];`),

    // --- not configured ----------------------------------------------------
    code('Skip Out', [1260, 560], [], `const p = $('Build Payload').first().json;
return [{ json: {
  ok: false,
  status: 'skipped',
  reason: 'EG_LEAD_API_URL is empty',
  reference: p.payload.reference
} }];`),

    // --- dedupe ------------------------------------------------------------
    dtGet('Check Existing', [1020, 880], 'eg_lead_sync', [
      { keyName: 'sync_id', condition: 'eq', keyValue: '={{ $("Build Payload").first().json.row.sync_id }}' }
    ], { returnAll: false, limit: 1 }),
    code('Compare Existing', [1140, 880], ['leadforward'], `const existing = $('Check Existing').first().json || {};
const p = $('Build Payload').first().json;
const terminal = existing.status === 'sent' || existing.status === 'duplicate';
let oldPayload = {};
try { oldPayload = JSON.parse(existing.payload_json || '{}'); } catch (e) { oldPayload = {}; }
// Re-POST only when the enquiry actually changed. The receiver merges by
// reference and answers duplicate+updated=true, so a changed profile becomes
// an update instead of being silently dropped for ever.
const same = terminal && !!existing.sync_id && EG.leadforward.isSameEnquiry(oldPayload, p.payload);
return [{ json: {
  same: same,
  terminal: terminal,
  changed: terminal && !same,
  existing: existing
} }];`),
    ifNode('IF Already Sent', [1380, 880], '={{ $json.same }}', TRUE),
    code('Build Duplicate Response', [1620, 780], [], `const existing = $('Check Existing').first().json || {};
const p = $('Build Payload').first().json;
return [{ json: {
  ok: true,
  status: 'duplicate',
  reference: p.payload.reference,
  remote_lead_id: existing.remote_lead_id || '',
  http_status: Number(existing.http_status || 0),
  attempt: Number(existing.attempt || 0),
  message: 'lead already forwarded with the same data'
} }];`),

    // --- send --------------------------------------------------------------
    code('Build Sync Row', [1260, 1180], ['leadforward'], `const p = $('Build Payload').first().json;
const now = Date.now();
const row = Object.assign({}, p.row, {
  status: 'sending',
  attempt: 1,
  next_retry_ms: now + 120000,
  last_attempt_at: new Date(now).toISOString(),
  updated_at: new Date(now).toISOString()
});
return [{ json: { payload: p.payload, row, headers: p.headers, attempt: 1, maxAttempts: p.maxAttempts } }];`),
    dtUpsert('Save Pending', [1500, 1180], 'eg_lead_sync', [
      { keyName: 'sync_id', condition: 'eq', keyValue: '={{ $json.row.sync_id }}' }
    ], syncCols),
    code('Prepare Send', [1740, 1180], ['leadforward'], `const s = $('Build Sync Row').first().json;
return [{ json: {
  payload: s.payload,
  row: s.row,
  headers: EG.leadforward.requestHeaders({
    token: String($env.EG_LEAD_API_TOKEN || ''),
    reference: s.payload.reference,
    source: String($env.EG_LEAD_SOURCE_SLUG || 'whatsapp'),
    idempotencyKey: s.row.idempotency_key
  }),
  attempt: s.attempt,
  maxAttempts: s.maxAttempts
} }];`),
    N('Send Lead', 'n8n-nodes-base.httpRequest', 4.2, [1980, 1180], {
      method: 'POST',
      url: '={{ $env.EG_LEAD_API_URL }}',
      authentication: 'none',
      sendHeaders: true,
      headerParameters: {
        parameters: [
          { name: 'Authorization', value: '={{ $json.headers.Authorization }}' },
          { name: 'Accept', value: '={{ $json.headers.Accept }}' },
          { name: 'Content-Type', value: '={{ $json.headers["Content-Type"] }}' },
          { name: 'Idempotency-Key', value: '={{ $json.headers["Idempotency-Key"] }}' },
          { name: 'X-EG-Reference', value: '={{ $json.headers["X-EG-Reference"] }}' },
          { name: 'X-EG-Source', value: '={{ $json.headers["X-EG-Source"] }}' }
        ]
      },
      sendBody: true,
      specifyBody: 'json',
      jsonBody: '={{ JSON.stringify($json.payload) }}',
      options: {
        timeout: '={{ Math.min(Number($env.EG_LEAD_SYNC_TIMEOUT_MS || 15000), 10000) }}',
        response: { response: { fullResponse: true, neverError: true } }
      }
    }, { continueOnFail: true }),
    code('Parse Response', [2220, 1180], ['leadforward'], `function nodeAll(name) {
  try { return $('' + name).all().map((i) => i.json); } catch (e) { return []; }
}
// One request per item, so pair each response with its own request state.
// The ingress path ran Prepare Send (1 item); the retry queue ran Build Retry
// Request (up to 10). Never read .first() here: item 2..10 would reuse it.
const retryStates = nodeAll('Build Retry Request');
const sendStates = nodeAll('Prepare Send');
const states = retryStates.length ? retryStates : sendStates;
const inputs = $input.all();
const out = [];
for (let i = 0; i < inputs.length; i++) {
  const state = states[i] || states[0] || {};
  const r = inputs[i].json || {};
  const err = r.error || {};
  const status = Number(r.statusCode || err.httpCode || err.status || 0);
  let body = r.body;
  if (body === undefined) {
    if (err.response && err.response.body !== undefined) body = err.response.body;
    else if (err.description) body = err.description;
    else if (err.message) body = err.message;
    else body = {};
  }
  const result = EG.leadforward.classifyResponse({ status, body, headers: r.headers || {} });
  const attempt = Number(state.attempt || 1);
  const maxAttempts = Number(state.maxAttempts || 4);
  const retryable = EG.leadforward.shouldRetry(result, attempt, { maxAttempts });
  const delayMs = retryable
    ? EG.leadforward.nextRetryMs(attempt, {
        maxAttempts,
        seed: state.row && state.row.reference,
        retryAfterMs: result.retryAfterMs
      })
    : 0;
  out.push({ json: {
    payload: state.payload || {},
    row: state.row || {},
    headers: state.headers || {},
    attempt,
    maxAttempts,
    result,
    retryable,
    retryDelayMs: delayMs,
    retryDelaySec: Math.max(1, Math.round(delayMs / 1000))
  } });
}
return out;`),

    // --- finalize ----------------------------------------------------------
    code('Finalize Result', [2700, 1180], ['leadforward'], `const out = [];
for (const item of $input.all()) {
  const p = item.json || {};
  const result = p.result || {};
  const status = EG.leadforward.syncStatus(result.outcome);
  const now = Date.now();
  const slowCap = Number(p.maxAttempts || 4) + 3;
  const retryLater = result.retryable === true && Number(p.attempt || 0) < slowCap;
  const row = Object.assign({}, p.row, {
    status,
    attempt: Number(p.attempt || 0),
    http_status: Number(result.httpStatus || 0),
    remote_lead_id: result.leadId || '',
    error: (status === 'sent' || status === 'duplicate')
      ? ''
      : String(result.message || result.outcome || 'unknown').slice(0, 1000),
    // First retry is one minute away: the WhatsApp reply already went out, so
    // the retry must not sit behind a 15-minute backoff for a transient 5xx.
    next_retry_ms: retryLater ? now + 60 * 1000 : 0,
    updated_at: new Date(now).toISOString(),
    last_attempt_at: new Date(now).toISOString()
  });
  out.push({ json: {
    row,
    response: {
      ok: status === 'sent' || status === 'duplicate',
      // The HTTP reply to the orchestrator must say the lead is safely queued,
      // not that the sync failed: the WhatsApp reply already went out.
      status: retryLater ? 'queued_retry' : status,
      outcome: result.outcome,
      reference: (p.payload && p.payload.reference) || row.reference,
      remote_lead_id: row.remote_lead_id,
      http_status: row.http_status,
      attempt: row.attempt,
      max_attempts: p.maxAttempts,
      updated: result.updated === true,
      error: row.error,
      field_errors: result.fieldErrors || null,
      next_retry_ms: row.next_retry_ms
    }
  } });
}
return out;`),
    dtUpsert('Save Result', [2940, 1180], 'eg_lead_sync', [
      { keyName: 'sync_id', condition: 'eq', keyValue: '={{ $json.row.sync_id }}' }
    ], syncCols),
    code('Respond', [3180, 1180], [], `return [{ json: $('Finalize Result').first().json.response }];`),

    // --- slow retry queue --------------------------------------------------
    scheduleTrigger('Retry Schedule', [60, 1700], 5),
    dtGet('Get Retry Rows', [300, 1700], 'eg_lead_sync', [
      { keyName: 'next_retry_ms', condition: 'gt', keyValue: 0 }
    ], { returnAll: true, limit: 20, orderBy: ['next_retry_ms', 'ASC'] }),
    code('Build Retry Request', [540, 1700], ['leadforward'], `const maxAttempts = Number($env.EG_LEAD_SYNC_MAX_ATTEMPTS || 4);
const slowCap = maxAttempts + 3;
const now = Date.now();
const rows = $input.all().map((i) => i.json).filter((r) => r && r.sync_id);
const due = rows
  .filter((r) => Number(r.next_retry_ms || 0) > 0 && Number(r.next_retry_ms) <= now && Number(r.attempt || 0) < slowCap)
  .sort((a, b) => Number(a.next_retry_ms) - Number(b.next_retry_ms));
const batch = due.slice(0, 10);
if (!batch.length) return [{ json: { any: false } }];
const out = [];
for (const row of batch) {
  let payload = {};
  try { payload = JSON.parse(row.payload_json || '{}'); } catch (e) { payload = {}; }
  if (!payload || !payload.reference) continue;
  out.push({ json: {
    any: true,
    payload,
    row: Object.assign({}, row, {
      status: 'sending',
      attempt: Number(row.attempt || 0) + 1,
      next_retry_ms: now + 120000,
      last_attempt_at: new Date(now).toISOString()
    }),
    attempt: Number(row.attempt || 0) + 1,
    maxAttempts: slowCap,
    headers: EG.leadforward.requestHeaders({
      token: String($env.EG_LEAD_API_TOKEN || ''),
      reference: payload.reference,
      source: String($env.EG_LEAD_SOURCE_SLUG || 'whatsapp'),
      idempotencyKey: row.idempotency_key
    })
  } });
}
return out.length ? out : [{ json: { any: false, reason: 'payload_unreadable' } }];`),
    ifNode('IF Any Retry', [780, 1700], '={{ $json.any }}', TRUE),
    ifNode('IF Retry Enabled', [60, 1920], '={{ String($env.EG_LEAD_SYNC_ENABLED || "true") !== "false" }}', TRUE)
  ];

  return workflow('EG · 10 Lead Sync', nodes, [
    ['Lead Sync Webhook', 'Init'],
    ['Init', 'IF Authorized'],
    ['IF Authorized', 'Unauthorized', 1],
    ['IF Authorized', 'IF Age Blocked', 0],
    ['IF Age Blocked', 'Blocked Out', 0],
    ['IF Age Blocked', 'IF Enabled', 1],
    ['IF Enabled', 'Build Payload', 0],
    ['IF Enabled', 'Disabled Out', 1],
    ['Build Payload', 'IF Valid'],
    ['IF Valid', 'IF Configured', 0],
    ['IF Valid', 'Build Invalid Row', 1],
    ['Build Invalid Row', 'Save Invalid'],
    ['Save Invalid', 'Respond Invalid'],
    ['IF Configured', 'Check Existing', 0],
    ['IF Configured', 'Skip Out', 1],
    ['Check Existing', 'Compare Existing'],
    ['Compare Existing', 'IF Already Sent'],
    ['IF Already Sent', 'Build Duplicate Response', 0],
    ['IF Already Sent', 'Build Sync Row', 1],
    ['Build Sync Row', 'Save Pending'],
    ['Save Pending', 'Prepare Send'],
    ['Prepare Send', 'Send Lead'],
    ['Send Lead', 'Parse Response'],
    ['Parse Response', 'Finalize Result'],
    ['Finalize Result', 'Save Result'],
    ['Save Result', 'Respond'],
    ['Retry Schedule', 'IF Retry Enabled'],
    ['IF Retry Enabled', 'Get Retry Rows', 0],
    ['Get Retry Rows', 'Build Retry Request'],
    ['Build Retry Request', 'IF Any Retry'],
    ['IF Any Retry', 'Send Lead', 0]
  ]);
}

// ===========================================================================
//  EG · 08 Ops
// ===========================================================================
function buildOps() {
  const nodes = [
    sticky([40, 20], `## EG · 08 Ops — set as the Error Workflow

Select this workflow in **Workflow settings → Error Workflow** on every
runtime workflow. Unhandled failures are written to \`eg_messages\`
(\`conversation_id = __ops__\`) and, if \`EG_OPS_WEBHOOK_URL\` is set, posted to
Slack/Teams/anything that accepts JSON.

No automatic retry: an error is reported, not multiplied.`, 620, 340),
    errorTrigger('Error Trigger', [40, 400]),
    code('Build Event', [280, 400], ['util'], `const p = $json || {};
const exec = p.execution || {};
const wf = p.workflow || {};
const err = p.error || {};
const now = Date.now();
const message = String(wf.name || 'workflow') + ' failed' + (exec.id ? ' (execution ' + exec.id + ')' : '');
const errorText = String((err && (err.message || err)) || '').slice(0, 1000);
const nodeName = String((err.node && err.node.name) || (p.node && p.node.name) || '').slice(0, 160);
const alertKey = EG.util.hash(String(wf.name || 'workflow') + '|' + errorText.slice(0, 120));
const row = {
  message_id: 'err-' + (exec.id || now),
  conversation_id: '__ops__',
  student_id: '',
  direction: 'system',
  kind: 'error',
  body: message.slice(0, 4000),
  body_hash: EG.util.hash(message + '|' + errorText),
  status: 'error',
  spam_score: 0,
  template_id: '',
  ai_mode: 'system',
  error: errorText,
  wa_timestamp_ms: now,
  created_ms: now,
  execution_id: String(exec.id || ''),
  // Redacted on purpose: workflow, execution, node and message only. No stack,
  // no request body and no personal data reaches the ops table.
  meta_json: JSON.stringify({ workflow: wf.name || '', execution: exec.id || '', node: nodeName, alert_key: alertKey }).slice(0, 2000)
};
return [{ json: { row, alert: message + (errorText ? ': ' + errorText : ''), alert_key: alertKey } }];`),
    // Alert de-duplication (docs/operations.md section 8): the key is
    // hash(workflow | first 120 chars of error). Within a 15-minute window the
    // operator is notified on the first occurrence and then every tenth, with a
    // "[xN suppressed]" suffix. The read fails open: if the table cannot be
    // read (the database is the thing that failed) the alert still goes out.
    dtGet('Get Recent Errors', [520, 400], 'eg_messages', [
      { keyName: 'conversation_id', condition: 'eq', keyValue: '__ops__' },
      { keyName: 'kind', condition: 'eq', keyValue: 'error' },
      { keyName: 'created_ms', condition: 'gte', keyValue: '={{ Date.now() - 900000 }}' }
    ], { limit: 500, orderBy: ['created_ms', 'DESC'], extra: { continueOnFail: true } }),
    code('Alert Plan', [760, 400], [], `const ev = $('Build Event').first().json;
let rows = [];
try { rows = $input.all().map((i) => i.json); } catch (e) { rows = []; }
const key = ev.alert_key;
let prior = 0;
for (const r of rows) {
  if (!r || !r.message_id || r.message_id === ev.row.message_id) continue;
  let m = {};
  try { m = JSON.parse(r.meta_json || '{}') || {}; } catch (e) { m = {}; }
  if (m.alert_key === key) prior++;
}
const total = prior + 1;
const notify = prior === 0 || (total % 10) === 0;
const suffix = notify && prior > 0 ? ' [x' + prior + ' suppressed]' : '';
let meta = {};
try { meta = JSON.parse(ev.row.meta_json || '{}') || {}; } catch (e) { meta = {}; }
meta.alert_key = key;
meta.occurrence = total;
meta.notified = notify;
const row = Object.assign({}, ev.row, { meta_json: JSON.stringify(meta).slice(0, 2000) });
return [{ json: {
  alert: String(ev.alert || '') + suffix,
  alert_key: key,
  notify,
  prior,
  occurrence: total,
  row
} }];`),
    ifNode('IF Alert Notify', [1000, 400], '={{ $json.notify }}', TRUE),
    // Alerts are sent BEFORE the database write. If the database is the thing
    // that failed, waiting for it would swallow the alert — which is exactly
    // what happened before this reorder.
    ifNode('IF Primary URL', [1240, 260], '={{ !!$env.EG_OPS_WEBHOOK_URL }}', TRUE),
    http('Notify Primary', [1480, 260], {
      url: '={{ $env.EG_OPS_WEBHOOK_URL }}',
      bodyExpression: '={{ JSON.stringify({ text: $("Alert Plan").first().json.alert }) }}',
      ignoreErrors: true
    }),
    ifNode('IF Secondary URL', [1240, 460], '={{ !!$env.EG_OPS_ALERT_URL }}', TRUE),
    http('Notify Secondary', [1480, 460], {
      url: '={{ $env.EG_OPS_ALERT_URL }}',
      bodyExpression: '={{ JSON.stringify({ text: $("Alert Plan").first().json.alert }) }}',
      ignoreErrors: true
    }),
    dtInsert('Log Error', [1760, 460], 'eg_messages', {
      message_id: '={{ $("Alert Plan").first().json.row.message_id }}',
      conversation_id: '={{ $("Alert Plan").first().json.row.conversation_id }}',
      student_id: '={{ $("Alert Plan").first().json.row.student_id }}',
      direction: '={{ $("Alert Plan").first().json.row.direction }}',
      kind: '={{ $("Alert Plan").first().json.row.kind }}',
      body: '={{ $("Alert Plan").first().json.row.body }}',
      body_hash: '={{ $("Alert Plan").first().json.row.body_hash }}',
      status: '={{ $("Alert Plan").first().json.row.status }}',
      spam_score: '={{ $("Alert Plan").first().json.row.spam_score }}',
      template_id: '={{ $("Alert Plan").first().json.row.template_id }}',
      ai_mode: '={{ $("Alert Plan").first().json.row.ai_mode }}',
      error: '={{ $("Alert Plan").first().json.row.error }}',
      wa_timestamp_ms: '={{ $("Alert Plan").first().json.row.wa_timestamp_ms }}',
      created_ms: '={{ $("Alert Plan").first().json.row.created_ms }}',
      execution_id: '={{ $("Alert Plan").first().json.row.execution_id }}',
      meta_json: '={{ $("Alert Plan").first().json.row.meta_json }}'
    }, { continueOnFail: true }),
    code('Ops Done', [2000, 460], [], `return [{ json: { ok: true } }];`)
  ];

  return workflow('EG · 08 Ops', nodes, [
    ['Error Trigger', 'Build Event'],
    ['Build Event', 'Get Recent Errors'],
    ['Get Recent Errors', 'Alert Plan'],
    ['Alert Plan', 'IF Alert Notify'],
    ['IF Alert Notify', 'IF Primary URL', 0],
    ['IF Alert Notify', 'Log Error', 1],
    ['IF Primary URL', 'Notify Primary', 0],
    ['IF Primary URL', 'IF Secondary URL', 1],
    ['Notify Primary', 'IF Secondary URL'],
    ['IF Secondary URL', 'Notify Secondary', 0],
    ['IF Secondary URL', 'Log Error', 1],
    ['Notify Secondary', 'Log Error'],
    ['Log Error', 'Ops Done']
  ]);
}

// ===========================================================================
//  EG · 09 Admin
// ===========================================================================
function buildAdmin() {
  const nodes = [
    sticky([40, 20], `## EG · 09 Admin — secret webhook

\`POST /webhook/eg-admin\` with header \`X-EG-Admin-Token\`.

Body:
\`\`\`json
{ "command": "pause|resume|close|status|assign|portal_sync", "chatId": "...", "counselorId": "...", "note": "..." }
\`\`\`

\`assign\` is an explicit human override: it bypasses the lock and the normal
queue. Use it for a manager decision, not for normal traffic.

\`portal_sync\` re-sends the current profile to the CRM through EG · 10 and
returns the receiver's status.`, 620, 360),
    webhook('Admin Webhook', [40, 420], 'eg-admin', 'lastNode', 'eg-admin'),
    code('Init', [280, 420], ['util'], `const expected = String($env.EG_ADMIN_TOKEN || '');
const h = $json.headers || {};
const got = String(h['x-eg-admin-token'] || h['X-EG-Admin-Token'] || '');
const authorized = expected.length > 0 && EG.util.safeEqual(got, expected);
const b = $json.body || {};
return [{ json: {
  authorized,
  command: String(b.command || '').toLowerCase().trim(),
  chatId: String(b.chatId || ''),
  counselorId: String(b.counselorId || ''),
  note: String(b.note || '')
} }];`),
    ifNode('IF Authorized', [520, 420], '={{ $json.authorized }}', TRUE),
    code('Unauthorized', [760, 280], [], `return [{ json: { error: 'unauthorized' } }];`),
    // Command IFs must read Init's output, not the previous node's: when
    // Get Admin Conversation matches a row, its output replaces Init's JSON
    // and $json.command becomes undefined, falling every command through to
    // Unknown Out (admin commands broken on any existing conversation).
    ifNode('IF Status', [760, 420], '={{ $("Init").first().json.command === "status" }}', TRUE),
    ifNode('IF Pause', [760, 600], '={{ $("Init").first().json.command === "pause" }}', TRUE),
    ifNode('IF Resume', [760, 780], '={{ $("Init").first().json.command === "resume" }}', TRUE),
    ifNode('IF Close', [760, 960], '={{ $("Init").first().json.command === "close" }}', TRUE),
    ifNode('IF Assign', [760, 1140], '={{ $("Init").first().json.command === "assign" }}', TRUE),
    ifNode('IF Portal Sync', [760, 1320], '={{ $("Init").first().json.command === "portal_sync" }}', TRUE),
    code('Unknown Out', [1000, 1500], [], `return [{ json: { error: 'unknown_command' } }];`),
    dtGet('Get Portal Student', [1000, 1320], 'eg_students', [
      { keyName: 'student_id', condition: 'eq', keyValue: '={{ $("Init").first().json.chatId }}' }
    ], { returnAll: false, limit: 1 }),
    dtGet('Get Portal Assignment', [1240, 1320], 'eg_assignments', [
      { keyName: 'student_id', condition: 'eq', keyValue: '={{ $("Init").first().json.chatId }}' },
      // Assignments are created with status 'assigned' (auto, handoff, sweeper
      // or admin override); 'active' never matched and the payload went out
      // with an empty assignment block.
      { keyName: 'status', condition: 'eq', keyValue: 'assigned' }
    ], { returnAll: false, limit: 1 }),
    code('Build Portal Payload', [1480, 1320], ['util'], `const init = $('Init').first().json;
const s = $('Get Portal Student').first().json || {};
const c = $('Get Admin Conversation').first().json || {};
const a = $('Get Portal Assignment').first().json || {};
if (!s.student_id) return [{ json: { ok: false, error: 'student_not_found', command: 'portal_sync', chatId: init.chatId } }];
return [{ json: {
  student: s,
  conversation: c,
  eligibility: EG.util.parseJsonObject(s.eligibility_json, {}),
  assignment: a,
  counselor: { name: '' },
  trigger: 'admin_portal_sync'
} }];`),
    http('Post Portal Sync', [1720, 1320], {
      url: "={{ $env.EG_INTERNAL_BASE_URL + '/webhook/eg-lead-sync' }}",
      headers: { 'X-EG-Token': '={{ $env.EG_INTERNAL_TOKEN || $env.WEBHOOK_SHARED_SECRET }}' },
      bodyExpression: '={{ JSON.stringify($json) }}',
      timeout: 15000,
      ignoreErrors: true
    }),
    code('Portal Out', [1960, 1320], [], `function unwrap(v) {
  if (Array.isArray(v)) return v.length ? v[0] : {};
  if (v && v.body !== undefined) return v.body;
  return v || {};
}
const d = unwrap($json);
return [{ json: Object.assign({ command: 'portal_sync' }, d) }];`),

    dtGet('Get Admin Conversation', [1000, 420], 'eg_conversations', [
      { keyName: 'conversation_id', condition: 'eq', keyValue: '={{ $("Init").first().json.chatId }}' }
    ], { returnAll: false, limit: 1 }),
    dtGet('Get Status Student', [1240, 420], 'eg_students', [
      { keyName: 'student_id', condition: 'eq', keyValue: '={{ $("Init").first().json.chatId }}' }
    ], { returnAll: false, limit: 1 }),
    code('Status Out', [1480, 420], ['profile'], `const c = $('Get Admin Conversation').first().json || {};
const s = $('Get Status Student').first().json || {};
return [{ json: {
  conversation_id: c.conversation_id || '',
  state: c.state || '',
  ai_paused: c.ai_paused === true,
  pause_reason: c.pause_reason || '',
  language: c.language || '',
  version: Number(c.version || 0),
  student: s.student_id ? { student_id: s.student_id, full_name: s.full_name || '', program: s.target_program || '', assignment_status: s.assignment_status || '', counselor: s.assigned_counselor_id || '' } : null
} }];`),
    ifNode('IF Chat Exists', [1000, 560], '={{ !!$json.conversation_id }}', TRUE),
    code('Chat Missing', [1240, 560], [], `const init = $('Init').first().json;
return [{ json: { ok: false, error: 'chat_not_found', command: init.command, chatId: init.chatId } }];`),

    dtUpdate('Pause Admin', [1000, 600], 'eg_conversations', [
      { keyName: 'conversation_id', condition: 'eq', keyValue: '={{ $("Init").first().json.chatId }}' }
    ], {
      ai_paused: true,
      state: 'human',
      pause_reason: 'admin',
      paused_until_ms: '={{ Date.now() + 86400000 }}',
      processing_owner: '',
      processing_expires_ms: 0,
      version: "={{ Number($('Get Admin Conversation').first().json.version || 0) + 1 }}",
      updated_at: '={{ new Date().toISOString() }}'
    }),
    code('Pause Out', [1240, 600], [], `return [{ json: { ok: true, command: 'pause' } }];`),

    code('Resume Flags', [1000, 780], ['util'], `const c = $('Get Admin Conversation').first().json || {};
const flags = EG.util.parseJsonObject(c.flags_json, {});
// An explicit admin resume is the only way out of an opt-out.
delete flags.opted_out;
delete flags.opted_out_at_ms;
return [{ json: { flags_json: JSON.stringify(flags) } }];`),
    dtUpdate('Resume Admin', [1240, 780], 'eg_conversations', [
      { keyName: 'conversation_id', condition: 'eq', keyValue: '={{ $("Init").first().json.chatId }}' }
    ], {
      ai_paused: false,
      pause_reason: '',
      paused_until_ms: 0,
      state: 'collecting',
      flags_json: "={{ $('Resume Flags').first().json.flags_json }}",
      processing_owner: '',
      processing_expires_ms: 0,
      version: "={{ Number($('Get Admin Conversation').first().json.version || 0) + 1 }}",
      updated_at: '={{ new Date().toISOString() }}'
    }),
    code('Resume Out', [1480, 780], [], `return [{ json: { ok: true, command: 'resume' } }];`),

    dtUpdate('Close Admin', [1000, 960], 'eg_conversations', [
      { keyName: 'conversation_id', condition: 'eq', keyValue: '={{ $("Init").first().json.chatId }}' }
    ], {
      state: 'closed',
      ai_paused: true,
      pause_reason: 'admin_closed',
      processing_owner: '',
      processing_expires_ms: 0,
      version: "={{ Number($('Get Admin Conversation').first().json.version || 0) + 1 }}",
      updated_at: '={{ new Date().toISOString() }}'
    }),
    code('Close Out', [1240, 960], [], `return [{ json: { ok: true, command: 'close' } }];`),

    dtGet('Get Assign Student', [1000, 1140], 'eg_students', [
      { keyName: 'student_id', condition: 'eq', keyValue: '={{ $("Init").first().json.chatId }}' }
    ], { returnAll: false, limit: 1 }),
    code('Build Admin Assignment', [1240, 1140], ['assignment'], `const init = $('Init').first().json;
const s = $('Get Assign Student').first().json || {};
if (!s.student_id || !init.counselorId) return [{ json: { error: 'student_or_counselor_missing' } }];
const assignment = EG.assignment.buildAssignment({
  student: s,
  counselor: { counselor_id: init.counselorId, name: init.counselorId },
  conversationId: init.chatId,
  program: s.target_program,
  nowMs: Date.now(),
  assignedBy: 'admin',
  reason: init.note || 'admin_override',
  slaHours: Number($env.EG_ASSIGN_SLA_HOURS || 4)
});
return [{ json: { assignment, counselor_id: init.counselorId } }];`),
    ifNode('IF Admin Assignment', [1480, 1140], '={{ !!$json.assignment }}', TRUE),
    // A human override must not leave the previous queued/assigned row live,
    // or the workload count double-books the student. Supersede first.
    dtUpdate('Supersede Queued', [1480, 1320], 'eg_assignments', [
      { keyName: 'student_id', condition: 'eq', keyValue: '={{ $("Init").first().json.chatId }}' },
      { keyName: 'status', condition: 'eq', keyValue: 'queued' }
    ], {
      status: 'superseded',
      closed_at_ms: '={{ Date.now() }}',
      version: "={{ Number($json.version || 0) + 1 }}"
    }),
    dtUpdate('Supersede Assigned', [1720, 1320], 'eg_assignments', [
      { keyName: 'student_id', condition: 'eq', keyValue: '={{ $("Init").first().json.chatId }}' },
      { keyName: 'status', condition: 'eq', keyValue: 'assigned' }
    ], {
      status: 'superseded',
      closed_at_ms: '={{ Date.now() }}',
      version: "={{ Number($json.version || 0) + 1 }}"
    }),
    dtUpdate('Supersede Active', [1960, 1320], 'eg_assignments', [
      { keyName: 'student_id', condition: 'eq', keyValue: '={{ $("Init").first().json.chatId }}' },
      { keyName: 'status', condition: 'eq', keyValue: 'active' }
    ], {
      status: 'superseded',
      closed_at_ms: '={{ Date.now() }}',
      version: "={{ Number($json.version || 0) + 1 }}"
    }),
    dtInsert('Insert Admin Assignment', [2200, 1060], 'eg_assignments', {
      assignment_id: '={{ $json.assignment.assignment_id }}',
      student_id: '={{ $json.assignment.student_id }}',
      conversation_id: '={{ $json.assignment.conversation_id }}',
      counselor_id: '={{ $json.assignment.counselor_id }}',
      program: '={{ $json.assignment.program }}',
      status: '={{ $json.assignment.status }}',
      reason: '={{ $json.assignment.reason }}',
      assigned_by: '={{ $json.assignment.assigned_by }}',
      assigned_at_ms: '={{ $json.assignment.assigned_at_ms }}',
      sla_due_ms: '={{ $json.assignment.sla_due_ms }}',
      closed_at_ms: '={{ $json.assignment.closed_at_ms }}',
      notes: '={{ $json.assignment.notes }}',
      created_at: '={{ $json.assignment.created_at }}',
      version: '={{ $json.assignment.version }}'
    }),
    dtUpdate('Update Student Admin', [2440, 1060], 'eg_students', [
      { keyName: 'student_id', condition: 'eq', keyValue: "={{ $('Init').first().json.chatId }}" }
    ], {
      assigned_counselor_id: "={{ $('Build Admin Assignment').first().json.counselor_id }}",
      assignment_status: '={{ "assigned" }}',
      updated_at: '={{ new Date().toISOString() }}'
    }),
    dtUpdate('Update Conversation Admin', [2680, 1060], 'eg_conversations', [
      { keyName: 'conversation_id', condition: 'eq', keyValue: "={{ $('Init').first().json.chatId }}" }
    ], {
      state: 'assigned',
      current_step: 'assigned',
      ai_paused: false,
      pause_reason: '',
      processing_owner: '',
      processing_expires_ms: 0,
      version: "={{ Number($('Get Admin Conversation').first().json.version || 0) + 1 }}",
      updated_at: '={{ new Date().toISOString() }}'
    }),
    code('Assign Out', [2920, 1060], [], `const a = $('Build Admin Assignment').first().json.assignment;
return [{ json: { ok: true, command: 'assign', assignment: a } }];`),
    http('Notify Admin Counselor', [3160, 1060], {
      url: "={{ $env.EG_INTERNAL_BASE_URL + '/webhook/eg-counselor-notify' }}",
      headers: { 'X-EG-Token': '={{ $env.EG_INTERNAL_TOKEN || $env.WEBHOOK_SHARED_SECRET }}' },
      bodyExpression: "={{ JSON.stringify({ assignment_id: $('Build Admin Assignment').first().json.assignment.assignment_id, student_id: $('Build Admin Assignment').first().json.assignment.student_id, counselor_id: $('Build Admin Assignment').first().json.assignment.counselor_id, conversation_id: $('Build Admin Assignment').first().json.assignment.conversation_id }) }}",
      timeout: 10000,
      ignoreErrors: true
    })
  ];

  return workflow('EG · 09 Admin', nodes, [
    ['Admin Webhook', 'Init'],
    ['Init', 'IF Authorized'],
    ['IF Authorized', 'Unauthorized', 1],
    ['IF Authorized', 'Get Admin Conversation', 0],
    ['Get Admin Conversation', 'IF Status'],
    ['IF Status', 'Get Status Student', 0],
    ['Get Status Student', 'Status Out'],
    ['IF Status', 'IF Chat Exists', 1],
    ['IF Chat Exists', 'IF Pause', 0],
    ['IF Chat Exists', 'Chat Missing', 1],
    ['IF Pause', 'Pause Admin', 0],
    ['Pause Admin', 'Pause Out'],
    ['IF Pause', 'IF Resume', 1],
    ['IF Resume', 'Resume Flags', 0],
    ['Resume Flags', 'Resume Admin'],
    ['Resume Admin', 'Resume Out'],
    ['IF Resume', 'IF Close', 1],
    ['IF Close', 'Close Admin', 0],
    ['Close Admin', 'Close Out'],
    ['IF Close', 'IF Assign', 1],
    ['IF Assign', 'Get Assign Student', 0],
    ['Get Assign Student', 'Build Admin Assignment'],
    ['Build Admin Assignment', 'IF Admin Assignment'],
    ['IF Admin Assignment', 'Supersede Queued', 0],
    ['Supersede Queued', 'Supersede Assigned'],
    ['Supersede Assigned', 'Supersede Active'],
    ['Supersede Active', 'Insert Admin Assignment'],
    ['Insert Admin Assignment', 'Update Student Admin'],
    ['Update Student Admin', 'Update Conversation Admin'],
    ['Update Conversation Admin', 'Notify Admin Counselor'],
    ['Notify Admin Counselor', 'Assign Out'],
    ['IF Admin Assignment', 'Unknown Out', 1],
    ['IF Assign', 'IF Portal Sync', 1],
    ['IF Portal Sync', 'Get Portal Student', 0],
    ['Get Portal Student', 'Get Portal Assignment'],
    ['Get Portal Assignment', 'Build Portal Payload'],
    ['Build Portal Payload', 'Post Portal Sync'],
    ['Post Portal Sync', 'Portal Out'],
    ['IF Portal Sync', 'Unknown Out', 1]
  ]);
}

// ===========================================================================
//  EG · 11 Sheet Sync — daily Google Sheet → Data Tables knowledge refresh
//
//  Employees maintain the "South Korea University Information List by Endow"
//  Google Sheet. This workflow fetches the three tab CSV exports ONCE a day
//  (11:59 AM Asia/Dhaka), parses/formats every row (lib/sheetsync.cjs),
//  upserts the structured mirror into eg_universities and derives
//  eg_requirements rows so EG · 04 Eligibility consumes sheet data unchanged.
//
//  The CSV export URLs are public (anyone-with-the-link), so no Google
//  credential is needed. EG_SHEET_ID env var can point at another copy.
// ===========================================================================
const SHEET_ID = '1c5ztMTalK5YlvQE8oOvwxn5WkI-VgpmGRjYvZX8RccM';
const SHEET_TABS = [
  { key: 'KLP EAP', gid: '1132479996' },
  { key: 'Bachelors', gid: '988798989' },
  { key: 'Masters', gid: '809210622' }
];

function buildSheetSync() {
  const fetchNode = (name, pos, gid) =>
    N(name, 'n8n-nodes-base.httpRequest', 4.2, pos, {
      method: 'GET',
      url: `={{ "https://docs.google.com/spreadsheets/d/" + (String($env.EG_SHEET_ID || "${SHEET_ID}")) + "/export?format=csv&gid=${gid}" }}`,
      authentication: 'none',
      options: {
        timeout: 15000,
        response: { response: { responseFormat: 'text' } }
      }
    }, { continueOnFail: true, retryOnFail: true, maxTries: 2, waitBetweenTries: 2000 });

  const nodes = [
    sticky([40, 20], `## EG · 11 Sheet Sync — daily knowledge refresh

Fetches the **South Korea University Information List by Endow** sheet once a
day at **11:59 AM (Asia/Dhaka)** and refreshes the bot's knowledge:

1. Downloads the three tab CSV exports (public link, no Google credential).
2. \`lib/sheetsync.cjs\` parses and formats every row: dual-scale GPA, IELTS /
   TOEFL / TOPIK / MOI, birth-year limits, deadlines, majors + tuition
   (lakh-formatted KRW → numbers), fees, scholarships. Raw text is always kept
   beside the parsed fields.
3. Upserts \`eg_universities\` (one row per university per tab).
4. Derives \`eg_requirements\` rows (\`requirement_id = SHEET-<key>-<program>\`)
   so **EG · 04 Eligibility reads sheet data with zero changes**. Rows with no
   parsable criterion are inserted inactive for counselor review.
5. Rows that disappeared from the sheet are deactivated, never deleted.

A failed/empty tab **throws** so EG · 08 Ops alerts — a silent partial sync
would quietly empty the eligibility engine. \`EG_SHEET_ID\` can repoint the
sync at another copy of the sheet.`, 700, 560),
    cronTrigger('Daily 11:59 AM', [40, 640], '59 11 * * *'),
    manualTrigger('Manual Run', [40, 840]),
    webhook('Sync Webhook', [40, 1040], 'eg-sheet-sync', 'lastNode', 'eg-sheet-sync'),
    code('Sync Auth', [280, 1040], ['util'], `// Secret-protected manual trigger (same X-EG-Token as the other internal hooks).
const expected = String($env.WEBHOOK_SHARED_SECRET || '');
const internal = String($env.EG_INTERNAL_TOKEN || '');
const h = $json.headers || {};
const got = String(h['x-eg-token'] || h['X-EG-Token'] || '');
const authorized = (expected.length > 0 && EG.util.safeEqual(got, expected))
  || (internal.length > 0 && EG.util.safeEqual(got, internal));
return [{ json: { authorized } }];`),
    ifNode('IF Sync Authorized', [280, 1240], '={{ $json.authorized }}', TRUE),
    code('Unauthorized', [280, 1440], [], `return [{ json: { ok: false, error: 'unauthorized' } }];`),

    fetchNode('Fetch KLP EAP', [300, 640], SHEET_TABS[0].gid),
    fetchNode('Fetch Bachelors', [300, 820], SHEET_TABS[1].gid),
    fetchNode('Fetch Masters', [300, 1000], SHEET_TABS[2].gid),
    ifNode('IF Sheet Configured', [540, 840], '={{ !!$env.EG_SHEET_ID }}', TRUE),
    code('Missing Sheet Id', [780, 900], [], `throw new Error('EG_SHEET_ID is not set: refusing to sync the default public sheet');\nreturn [];`),
    mergeNode('Merge Sheets', [780, 640], 3),

    code('Parse & Format', [1020, 640], ['sheetsync'], `// One CSV per tab; the HTTP nodes return { data: '<csv text>' }.
function csv(name) {
  try {
    const j = $(name).first().json;
    return j && typeof j.data === 'string' ? j.data : '';
  } catch (e) { return ''; }
}
const sourceUrl = 'https://docs.google.com/spreadsheets/d/' + String($env.EG_SHEET_ID || '${SHEET_ID}') + '/edit';
const res = EG.sheetsync.syncAll({
  klpEap: csv('Fetch KLP EAP'),
  bachelors: csv('Fetch Bachelors'),
  masters: csv('Fetch Masters')
}, { nowIso: new Date().toISOString(), sourceUrl });
// Hard-fail on an empty tab: a renamed column or removed tab must alert the
// error workflow instead of silently wiping the eligibility knowledge base.
if (res.problems.length) {
  throw new Error('sheet_sync_tab_failed: ' + res.problems.join(',') + ' parsed 0 rows');
}
return res.rows.map((row) => ({ json: row }));`),

    dtGet('Get Previous Universities', [1140, 840], 'eg_universities', [
      { keyName: 'university_row_id', condition: 'isNotEmpty' }
    ], { returnAll: true, limit: 500 }),
    dtUpsert('Upsert Universities', [1260, 640], 'eg_universities', [
      { keyName: 'university_row_id', condition: 'eq', keyValue: '={{ $json.university_row_id }}' }
    ]),

    code('Derive Requirements', [1500, 640], ['sheetsync'], `// Every mirrored row also produces a stable eg_requirements row.
const out = [];
for (const item of $input.all()) {
  const u = item.json || {};
  if (!u.university_row_id) continue;
  out.push({ json: EG.sheetsync.deriveRequirement(u) });
}
return out;`),

    dtUpsert('Upsert Requirements', [1740, 640], 'eg_requirements', [
      { keyName: 'requirement_id', condition: 'eq', keyValue: '={{ $json.requirement_id }}' }
    ]),

    // Rows that were not refreshed this run are gone from the sheet (or the
    // tab changed): deactivate so eligibility stops using them. Never delete.
    dtUpdate('Deactivate Removed Universities', [1980, 640], 'eg_universities', [
      { keyName: 'synced_at', condition: 'lt', keyValue: "={{ $('Parse & Format').first().json.synced_at }}" }
    ], {
      active: false
    }),
    dtUpdate('Deactivate Removed Requirements', [1980, 840], 'eg_requirements', [
      { keyName: 'source', condition: 'eq', keyValue: "={{ $('Parse & Format').first().json.source_url }}" },
      { keyName: 'updated_at', condition: 'lt', keyValue: "={{ $('Parse & Format').first().json.synced_at }}" }
    ], {
      active: false
    }),

    code('Sync Summary', [2220, 640], [], `const rows = $('Parse & Format').all().map((i) => i.json).filter((r) => r && r.university_row_id);
const byTab = {};
for (const r of rows) byTab[r.sheet_tab] = (byTab[r.sheet_tab] || 0) + 1;
return [{ json: { ok: true, universities: rows.length, by_tab: byTab, synced_at: rows.length ? rows[0].synced_at : '' } }];`),
    code('Build Sheet Digest', [2460, 640], [], `const before = $('Get Previous Universities').all().map((i) => i.json).filter((r) => r && r.university_row_id);
const after = $('Parse & Format').all().map((i) => i.json).filter((r) => r && r.university_row_id);
const keyOf = (r) => String(r.university_row_id);
const beforeMap = {};
for (const r of before) beforeMap[keyOf(r)] = r;
const afterMap = {};
for (const r of after) afterMap[keyOf(r)] = r;
const added = after.filter((r) => !beforeMap[keyOf(r)]).map((r) => r.university_name || keyOf(r));
const removed = before.filter((r) => r.active !== false && !afterMap[keyOf(r)]).map((r) => r.university_name || keyOf(r));
const fields = ['gpa_min_4', 'gpa_min_5', 'language_min', 'toefl_min', 'moi_accepted', 'birth_year_min', 'deadline_dates', 'tuition_json'];
const changed = [];
for (const r of after) {
  const old = beforeMap[keyOf(r)];
  if (!old) continue;
  const diff = fields.filter((f) => String(old[f] === undefined ? '' : old[f]) !== String(r[f] === undefined ? '' : r[f]));
  if (diff.length) changed.push((r.university_name || keyOf(r)) + ' (' + diff.join(', ') + ')');
}
const lines = [];
if (added.length) lines.push('Added: ' + added.slice(0, 10).join('; '));
if (removed.length) lines.push('Removed: ' + removed.slice(0, 10).join('; '));
if (changed.length) lines.push('Changed: ' + changed.slice(0, 10).join('; '));
if (!lines.length) return [{ json: { changed: false, digest: '' } }];
return [{ json: { changed: true, digest: 'Sheet sync diff (' + after.length + ' rows):\\n' + lines.join('\\n') } }];`),
    ifNode('IF Digest Ops', [2700, 640], '={{ $json.changed && !!$env.EG_OPS_WEBHOOK_URL }}', TRUE),
    http('Post Sheet Digest', [2940, 640], {
      url: '={{ $env.EG_OPS_WEBHOOK_URL }}',
      bodyExpression: "={{ JSON.stringify({ text: $('Build Sheet Digest').first().json.digest }) }}",
      ignoreErrors: true
    }),
    code('Sync Out', [3180, 640], [], `return [{ json: $('Sync Summary').first().json }];`)
  ];

  return workflow('EG · 11 Sheet Sync', nodes, [
    ['Daily 11:59 AM', 'Get Previous Universities'],
    ['Manual Run', 'Get Previous Universities'],
    ['Sync Webhook', 'Sync Auth'],
    ['Sync Auth', 'IF Sync Authorized'],
    ['IF Sync Authorized', 'Get Previous Universities', 0],
    ['IF Sync Authorized', 'Unauthorized', 1],
    ['Get Previous Universities', 'IF Sheet Configured'],
    ['IF Sheet Configured', 'Fetch KLP EAP', 0],
    ['IF Sheet Configured', 'Fetch Bachelors', 0],
    ['IF Sheet Configured', 'Fetch Masters', 0],
    ['IF Sheet Configured', 'Missing Sheet Id', 1],
    ['Fetch KLP EAP', 'Merge Sheets', 0, 0],
    ['Fetch Bachelors', 'Merge Sheets', 0, 1],
    ['Fetch Masters', 'Merge Sheets', 0, 2],
    ['Merge Sheets', 'Parse & Format'],
    ['Parse & Format', 'Upsert Universities'],
    ['Upsert Universities', 'Derive Requirements'],
    ['Derive Requirements', 'Upsert Requirements'],
    ['Upsert Requirements', 'Deactivate Removed Universities'],
    ['Deactivate Removed Universities', 'Deactivate Removed Requirements'],
    ['Deactivate Removed Requirements', 'Sync Summary'],
    ['Sync Summary', 'Build Sheet Digest'],
    ['Build Sheet Digest', 'IF Digest Ops'],
    ['IF Digest Ops', 'Post Sheet Digest', 0],
    ['IF Digest Ops', 'Sync Out', 1],
    ['Post Sheet Digest', 'Sync Out']
  ]);
}

// ===========================================================================
//  EG · 13 Counselor Notify — assigned counselor gets a WhatsApp brief
// ===========================================================================
function buildCounselorNotify() {
  const nodes = [
    sticky([40, 20], `## EG · 13 Counselor Notify

Called after an assignment (auto or admin override) by **EG · 05** and
**EG · 09**. It sends the assigned counselor a short WhatsApp brief and logs it
in \`eg_messages\` with a stable id: \`counselor-notify-<assignment_id>\`.

* \`EG_COUNSELOR_NOTIFY_ENABLED=false\` disables delivery.
* The chat id comes from \`wa_number\`, then \`phone\` (01…, 880…, +880…, 00…).
* No number → \`skipped\` with a reason; the assignment itself never fails.
* A previously sent notice is not sent twice; a failed one may be retried.
* The brief contains only verified student facts and never promises admission.`, 700, 340),
    webhook('Counselor Notify Webhook', [40, 440], 'eg-counselor-notify', 'lastNode', 'eg-counselor-notify'),
    code('Init', [280, 440], ['util'], `const expected = String($env.WEBHOOK_SHARED_SECRET || '');
const internal = String($env.EG_INTERNAL_TOKEN || '');
const h = $json.headers || {};
const got = String(h['x-eg-token'] || h['X-EG-Token'] || '');
const authorized = (expected.length > 0 && EG.util.safeEqual(got, expected))
  || (internal.length > 0 && EG.util.safeEqual(got, internal));
const b = $json.body || {};
return [{ json: {
  authorized,
  enabled: String($env.EG_COUNSELOR_NOTIFY_ENABLED || 'true') !== 'false',
  assignment_id: String(b.assignment_id || ''),
  student_id: String(b.student_id || ''),
  counselor_id: String(b.counselor_id || ''),
  conversation_id: String(b.conversation_id || ''),
  kind: String(b.kind || 'assignment'),
  question: String(b.question || ''),
  phone: String(b.phone || ''),
  update: (b.update && typeof b.update === 'object') ? b.update : {}
} }];`),
    ifNode('IF Authorized', [520, 440], '={{ $json.authorized }}', TRUE),
    code('Unauthorized', [760, 300], [], `return [{ json: { ok: false, status: 'unauthorized' } }];`),
    ifNode('IF Notify Enabled', [520, 640], '={{ $json.enabled }}', TRUE),
    code('Disabled Out', [760, 520], [], `return [{ json: { ok: false, status: 'disabled', reason: 'EG_COUNSELOR_NOTIFY_ENABLED=false' } }];`),
    dtGet('Get Assignment', [760, 640], 'eg_assignments', [
      { keyName: 'assignment_id', condition: 'eq', keyValue: '={{ $("Init").first().json.assignment_id }}' }
    ], { returnAll: false, limit: 1 }),
    dtGet('Get Notice Student', [1000, 640], 'eg_students', [
      { keyName: 'student_id', condition: 'eq', keyValue: '={{ $("Init").first().json.student_id }}' }
    ], { returnAll: false, limit: 1 }),
    dtGet('Get Notice Counselor', [1240, 640], 'eg_counselors', [
      { keyName: 'counselor_id', condition: 'eq', keyValue: '={{ $("Init").first().json.counselor_id }}' }
    ], { returnAll: false, limit: 1 }),
    dtGet('Get Notice Conversation', [1480, 640], 'eg_conversations', [
      { keyName: 'conversation_id', condition: 'eq', keyValue: '={{ $("Init").first().json.conversation_id }}' }
    ], { returnAll: false, limit: 1 }),
    code('Build Notice', [1720, 640], ['notify'], `const init = $('Init').first().json;
const a = $('Get Assignment').first().json || {};
const s = $('Get Notice Student').first().json || {};
const c = $('Get Notice Counselor').first().json || {};
const conv = $('Get Notice Conversation').first().json || {};
if (init.kind === 'complex_question') {
  const checkC = EG.notify.shouldSendUpdate({ enabled: init.enabled, counselor: c });
  if (!checkC.ok) return [{ json: { ok: false, reason: checkC.reason } }];
  return [{ json: {
    ok: true,
    kind: 'complex_question',
    chatId: checkC.chatId,
    text: EG.notify.complexBrief({ student: s, conversation: conv, assignment: a, counselor: c, question: init.question, phone: init.phone }),
    message_id: EG.notify.complexMessageId({ assignment_id: a.assignment_id || init.assignment_id, conversation_id: init.conversation_id || conv.conversation_id || s.wa_chat_id }),
    assignment_id: a.assignment_id || init.assignment_id || '',
    counselor_id: a.counselor_id || init.counselor_id || c.counselor_id || '',
    student_id: init.student_id || a.student_id || s.student_id || '',
    conversation_id: init.conversation_id || a.conversation_id || conv.conversation_id || s.wa_chat_id || ''
  } }];
}
if (init.kind === 'wrong_channel') {
  const checkW = EG.notify.shouldSendUpdate({ enabled: init.enabled, counselor: c });
  if (!checkW.ok) return [{ json: { ok: false, reason: checkW.reason } }];
  return [{ json: {
    ok: true,
    kind: 'wrong_channel',
    chatId: checkW.chatId,
    text: EG.notify.wrongChannelBrief({ student: s, conversation: conv, assignment: a, counselor: c, question: init.question, phone: init.phone }),
    message_id: EG.notify.wrongChannelMessageId({ conversation_id: init.conversation_id || conv.conversation_id || s.wa_chat_id, student_id: init.student_id || s.student_id, question: init.question }),
    assignment_id: a.assignment_id || init.assignment_id || '',
    counselor_id: init.counselor_id || a.counselor_id || c.counselor_id || '',
    student_id: init.student_id || a.student_id || s.student_id || '',
    conversation_id: init.conversation_id || a.conversation_id || conv.conversation_id || s.wa_chat_id || ''
  } }];
}
if (init.kind === 'counselor_update') {
  const checkU = EG.notify.shouldSendUpdate({ enabled: init.enabled, counselor: c, assignment: a });
  if (!checkU.ok) return [{ json: { ok: false, reason: checkU.reason } }];
  return [{ json: {
    ok: true,
    kind: 'counselor_update',
    chatId: checkU.chatId,
    text: EG.notify.updateBrief({ student: s, conversation: conv, assignment: a, counselor: c, update: init.update || {} }),
    message_id: EG.notify.updateMessageId({ conversation_id: init.conversation_id || a.conversation_id || conv.conversation_id || s.wa_chat_id, student_id: init.student_id || a.student_id || s.student_id, now: Date.now() }),
    assignment_id: a.assignment_id || init.assignment_id || '',
    counselor_id: a.counselor_id || init.counselor_id || c.counselor_id || '',
    student_id: init.student_id || a.student_id || s.student_id || '',
    conversation_id: init.conversation_id || a.conversation_id || conv.conversation_id || s.wa_chat_id || ''
  } }];
}
const check = EG.notify.shouldSend({ enabled: init.enabled, assignment: a, counselor: c, student: s });
if (!check.ok) return [{ json: { ok: false, reason: check.reason } }];
return [{ json: {
  ok: true,
  chatId: check.chatId,
  text: EG.notify.brief({ student: s, conversation: conv, assignment: a, counselor: c }),
  message_id: EG.notify.messageId(a),
  assignment_id: a.assignment_id,
  counselor_id: a.counselor_id,
  student_id: a.student_id || s.student_id,
  conversation_id: a.conversation_id || conv.conversation_id || s.wa_chat_id
} }];`),
    ifNode('IF Notice Ready', [1960, 640], '={{ $json.ok }}', TRUE),
    code('Notice Skipped', [2200, 520], [], `const b = $('Build Notice').first().json;
return [{ json: { ok: false, status: 'skipped', reason: b.reason || 'not_ready' } }];`),
    dtGet('Get Prior Notice', [2200, 640], 'eg_messages', [
      { keyName: 'message_id', condition: 'eq', keyValue: '={{ $("Build Notice").first().json.message_id }}' }
    ], { returnAll: false, limit: 1 }),
    ifNode('IF Notice New', [2440, 640], "={{ !$json.message_id || $json.status === 'error' }}", TRUE),
    // Dry-run parity with EG 06: never ping a real counselor while testing.
    ifNode('IF Notice Dry Run', [2560, 800], "={{ String($env.EG_DRY_RUN || 'false') === 'true' }}", TRUE, '',
      { id: 'eg-if-notice-dry-run', conditionId: 'f1c0e0a1-0003-4000-8000-000000000003' }),
    // Hand-seeded in production, so no leading newline and an explicit mode.
    N('Notice Dry Run', 'n8n-nodes-base.code', 2, [2680, 860],
      { mode: 'runOnceForAllItems', jsCode: "return [{ json: { ok: true, sent: false, dry_run: true, error: '' } }];" },
      { id: 'eg-notice-dry-run' }),    code('Notice Duplicate', [2680, 520], [], `return [{ json: { ok: true, status: 'already_sent' } }];`),
    http('Send Counselor Text', [2680, 640], {
      url: 'http://waha:3000/api/sendText',
      headers: { 'X-Api-Key': '={{ $env.WAHA_API_KEY }}' },
      bodyExpression: "={{ JSON.stringify({ session: 'default', chatId: $('Build Notice').first().json.chatId, text: $('Build Notice').first().json.text }) }}",
      timeout: 10000,
      ignoreErrors: true
    }),
    code('Check Notice Send', [2920, 640], ['util'], `function unwrap(v) {
  if (Array.isArray(v)) return v.length ? v[0] : {};
  if (v && v.body !== undefined) return v.body;
  return v || {};
}
const b = $('Build Notice').first().json;
const raw = unwrap($json);
const now = Date.now();
const err = raw.error ? String(raw.error.message || raw.error) : '';
const dry = raw.dry_run === true;
const waId = String(raw.id || (raw._data && raw._data.id) || (raw.key && raw.key.id) || (err ? '' : 'sent-' + now));
return [{ json: {
  ok: !err,
  status: err ? 'error' : (dry ? 'dry_run' : 'sent'),
  error: err,
  row: {
    message_id: b.message_id,
    conversation_id: b.conversation_id,
    student_id: b.student_id,
    direction: 'system',
    kind: 'counselor_notice',
    body: b.text,
    body_hash: EG.util.hash(b.text || ''),
    status: err ? 'error' : (dry ? 'dry_run' : 'sent'),
    spam_score: 0,
    template_id: '',
    ai_mode: 'system',
    error: err,
    wa_timestamp_ms: now,
    created_ms: now,
    execution_id: String($execution.id || ''),
    meta_json: JSON.stringify({ counselor_id: b.counselor_id, assignment_id: b.assignment_id, chat_id: b.chatId, wa_message_id: waId })
  }
} }];`),
    dtUpsert('Log Notice', [3160, 640], 'eg_messages', [
      { keyName: 'message_id', condition: 'eq', keyValue: '={{ $json.row.message_id }}' }
    ], {
      message_id: '={{ $json.row.message_id }}',
      conversation_id: '={{ $json.row.conversation_id }}',
      student_id: '={{ $json.row.student_id }}',
      direction: '={{ $json.row.direction }}',
      kind: '={{ $json.row.kind }}',
      body: '={{ $json.row.body }}',
      body_hash: '={{ $json.row.body_hash }}',
      status: '={{ $json.row.status }}',
      spam_score: '={{ $json.row.spam_score }}',
      template_id: '={{ $json.row.template_id }}',
      ai_mode: '={{ $json.row.ai_mode }}',
      error: '={{ $json.row.error }}',
      wa_timestamp_ms: '={{ $json.row.wa_timestamp_ms }}',
      created_ms: '={{ $json.row.created_ms }}',
      execution_id: '={{ $json.row.execution_id }}',
      meta_json: '={{ $json.row.meta_json }}'
    }),
    code('Respond Notice', [3400, 640], [], `const r = $('Check Notice Send').first().json;
return [{ json: { ok: r.ok, status: r.status, error: r.error || '' } }];`)
  ];

  return workflow('EG · 13 Counselor Notify', nodes, [
    ['Counselor Notify Webhook', 'Init'],
    ['Init', 'IF Authorized'],
    ['IF Authorized', 'Unauthorized', 1],
    ['IF Authorized', 'IF Notify Enabled', 0],
    ['IF Notify Enabled', 'Disabled Out', 1],
    ['IF Notify Enabled', 'Get Assignment', 0],
    ['Get Assignment', 'Get Notice Student'],
    ['Get Notice Student', 'Get Notice Counselor'],
    ['Get Notice Counselor', 'Get Notice Conversation'],
    ['Get Notice Conversation', 'Build Notice'],
    ['Build Notice', 'IF Notice Ready'],
    ['IF Notice Ready', 'Get Prior Notice', 0],
    ['IF Notice Ready', 'Notice Skipped', 1],
    ['Get Prior Notice', 'IF Notice New'],
    ['IF Notice New', 'IF Notice Dry Run', 0],
    ['IF Notice New', 'Notice Duplicate', 1],
    ['IF Notice Dry Run', 'Notice Dry Run', 0],
    ['IF Notice Dry Run', 'Send Counselor Text', 1],
    ['Notice Dry Run', 'Check Notice Send'],
    ['Send Counselor Text', 'Check Notice Send'],
    ['Check Notice Send', 'Log Notice'],
    ['Log Notice', 'Respond Notice']
  ]);
}

// ===========================================================================
//  registry
// ===========================================================================
const WORKFLOWS = [
  ['eg-00-setup.json', buildSetup()],
  ['eg-01-inbound.json', buildInbound()],
  ['eg-02-orchestrator.json', buildOrchestrator()],
  ['eg-03-extract.json', buildExtract()],
  ['eg-04-eligibility.json', buildEligibility()],
  ['eg-05-assign.json', buildAssign()],
  ['eg-06-reply.json', buildReply()],
  ['eg-07-sweeper.json', buildSweeper()],
  ['eg-08-ops.json', buildOps()],
  ['eg-09-admin.json', buildAdmin()],
  ['eg-10-leadsync.json', buildLeadSync()],
  ['eg-11-sheetsync.json', buildSheetSync()],
  ['eg-13-counselor-notify.json', buildCounselorNotify()]
];

// ---------------------------------------------------------------------------
// write + validate JSON
// ---------------------------------------------------------------------------
if (!existsSync(OUT)) mkdirSync(OUT, { recursive: true });
for (const retired of ['eg-12-media.json']) {
  const retiredPath = join(OUT, retired);
  if (existsSync(retiredPath)) unlinkSync(retiredPath);
}
for (const [file, wf] of WORKFLOWS) {
  writeFileSync(join(OUT, file), JSON.stringify(wf, null, 2) + '\n', 'utf8');
  console.log(`${file.padEnd(28)} ${wf.nodes.length} nodes`);
}
console.log('\nDone.');

// ---------------------------------------------------------------------------
// --storage=postgres: the normalized mirror schema.
// n8n Data Tables already live in Postgres, but they are opaque blobs from an
// analytics/reporting point of view. This target emits the same logical tables
// as first-class SQL so dashboards, backups and the migration tool can query
// them directly. The handwritten migration in db/migrations is authoritative;
// this file is regenerated and safe to diff.
// ---------------------------------------------------------------------------
if (STORAGE === 'postgres') {
  const sqlType = (t) => {
    if (t === 'number') return 'double precision';
    if (t === 'boolean') return 'boolean';
    return 'text';
  };
  const lines = [
    '-- Generated by: node tools/build-workflows.mjs --storage=postgres',
    '-- Do not edit by hand. See db/migrations/001_initial_schema.sql.',
    'CREATE SCHEMA IF NOT EXISTS edubot;',
    'SET search_path TO edubot, public;',
    ''
  ];
  for (const table of Object.keys(TABLES)) {
    const cols = TABLES[table];
    lines.push(`CREATE TABLE IF NOT EXISTS edubot.${table} (`);
    lines.push('  ' + cols.map((c) => `${c.name} ${sqlType(c.type)}`).join(',\n  '));
    lines.push(');');
    const names = new Set(cols.map((c) => c.name));
    for (const [col, idx] of [
      ['conversation_id', 'idx_' + table + '_conversation'],
      ['student_id', 'idx_' + table + '_student'],
      ['created_ms', 'idx_' + table + '_created'],
      ['updated_at', 'idx_' + table + '_updated']
    ]) {
      if (names.has(col)) lines.push(`CREATE INDEX IF NOT EXISTS ${idx} ON edubot.${table} (${col});`);
    }
    lines.push('');
  }
  const dir = join(ROOT, 'db', 'generated');
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'data-tables.postgres.sql'), lines.join('\n'), 'utf8');
  console.log(`storage=postgres → db/generated/data-tables.postgres.sql`);
}
if (EXTERNAL_LIBS) console.log(`external libs → ${LIB_DIR} (NODE_FUNCTION_ALLOW_EXTERNAL must include it)`);
