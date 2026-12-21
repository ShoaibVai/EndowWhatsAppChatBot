// ============================================================================
//  Deterministic mock for local end-to-end tests.
//
//  Speaks two contracts:
//    POST .../chat/completions              OpenAI-compatible wording/extraction
//    POST /systemone/v1/systemone            Jev typed answers
//
//  Run: node tools/mock-ai.mjs
//  Then set:
//    EG_LLM_BASE_URL=http://mock-ai:8080/go
//    EG_LLM_MODEL=mock
//    EG_JEV_URL=http://mock-ai:8080/systemone/v1/systemone
//    EG_JEV_MODEL=jev-1.13-free
//    EG_LLM_API_KEY=mock
//    EG_JEV_API_KEY=mock
// ============================================================================
import { createServer } from 'node:http';

const PORT = Number(process.env.PORT || 8080);

function readBody(req) {
  return new Promise((resolve) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      try { resolve(JSON.parse(raw || '{}')); } catch { resolve({}); }
    });
  });
}

function langOf(text) {
  if (/[\u0980-\u09FF]/.test(text)) return 'bn';
  if (/\b(ami|amar|apni|apnar|kemon|kotha|chai|korte|hobe|dorkar|koto|taka|bochor|porbo|bhai|apa)\b/i.test(text)) return 'banglish';
  return 'en';
}

function intentOf(text) {
  const s = String(text || '');
  if (/human|counselor|counsellor|agent|manush|kotha bolte/i.test(s)) return 'wants_human';
  if (/https?:\/\/|crypto|casino|loan|earn money|click here/i.test(s)) return 'spam';
  if (/^(hi|hello|hey|salam|assalam)/i.test(s.trim())) return 'greeting';
  if (/\b(yes|yeah|correct|thik|hae)\b/i.test(s) && s.length < 40) return 'confirm';
  if (/\b(no|wrong|na|bhul)\b/i.test(s) && s.length < 40) return 'reject';
  if (/\?|\b(how|what|when|where|why|ki|kivabe|kothay|koto)\b/i.test(s)) return 'ask_question';
  return 'provide_info';
}

function jevResponse(body) {
  const state = body.state || {};
  const message = typeof state === 'string' ? state : String(state.message || '');
  const pending = typeof state === 'object' ? String(state.pending_question || '') : '';
  const language = langOf(message);
  const intent = intentOf(message);
  const wantsHuman = /human|counselor|counsellor|agent|manush|kotha bolte/i.test(message);
  const isSpam = /https?:\/\/|crypto|casino|loan|earn money|click here/i.test(message);
  const hasData = /\b(gpa|cgpa|ielts|toefl|pte|duolingo|topik|hsc|ssc|bachelor|master|phd|20\d{2}|passport|name)\b/i.test(message) || /\d/.test(message);
  const score = (v) => ({ type: 'score', score: v, confidence: 0.8, legend: { '0': 'Calm', '1': 'Frustrated', '2': 'Angry' }, probabilities: { '0': 0.8, '1': 0.15, '2': 0.05 } });
  return {
    model: body.model || 'jev-1.13-free',
    answers: {
      language: { type: 'choice', choice: language, confidence: 0.9, probabilities: { en: language === 'en' ? 0.9 : 0.05, bn: language === 'bn' ? 0.9 : 0.05, banglish: language === 'banglish' ? 0.9 : 0.05, mixed: 0.01, other: 0.01 } },
      intent: { type: 'choice', choice: intent, confidence: 0.85, probabilities: { [intent]: 0.85 } },
      wants_human: { type: 'noul', noul: wantsHuman ? 0.95 : 0.03 },
      is_spam: { type: 'noul', noul: isSpam ? 0.92 : 0.04 },
      answers_pending: { type: 'noul', noul: pending ? 0.7 : 0.1 },
      has_profile_data: { type: 'noul', noul: hasData ? 0.9 : 0.1 },
      frustration: score(/angry|frustrat|worst|useless/i.test(message) ? 2 : 0),
      urgency: score(/urgent|today|now|asap/i.test(message) ? 2 : 0)
    },
    usage: { input_tokens: 100, output_tokens: 20 }
  };
}

function deterministicExtraction(text) {
  const fields = {};
  const add = (k, v, c) => { if (v !== undefined && v !== null && v !== '') fields[k] = { value: v, confidence: c || 0.85, evidence: text.slice(0, 100) }; };
  const gpa = text.match(/(?:gpa|cgpa|grade)\s*[:=]?\s*(\d+(?:\.\d+)?)\s*(?:\/|out of|on)\s*(\d+(?:\.\d+)?)/i);
  if (gpa) { add('gpa', Number(gpa[1])); add('gpa_scale', Number(gpa[2])); }
  const ielts = text.match(/ielts\s*[:=]?\s*(\d(?:\.\d)?)/i);
  if (ielts) { add('english_test', 'IELTS'); add('english_score', Number(ielts[1])); }
  const toefl = text.match(/toefl\s*[:=]?\s*(\d{2,3})/i);
  if (toefl) { add('english_test', 'TOEFL'); add('english_score', Number(toefl[1])); }
  const pte = text.match(/\bpte\b\s*[:=]?\s*(\d{1,2}(?:\.\d)?)/i);
  if (pte) { add('english_test', 'PTE'); add('english_score', Number(pte[1])); }
  const duo = text.match(/duolingo\s*[:=]?\s*(\d{2,3})/i);
  if (duo) { add('english_test', 'Duolingo'); add('english_score', Number(duo[1])); }
  const topik = text.match(/topik\s*(?:level)?\s*([1-6])/i);
  if (topik) add('korean_level', 'TOPIK ' + topik[1]);
  const name = text.match(/(?:my name is|amar nam|i am)\s+([A-Za-z][A-Za-z .'-]{1,50})/i);
  if (name && !/interested|looking|from|student/i.test(name[1])) add('full_name', name[1].trim().replace(/[.,]$/, ''));
  if (/\bphd\b|doctorate/i.test(text)) add('target_program', 'PHD');
  else if (/korean language|topik|\bklp\b/i.test(text)) add('target_program', 'KLP');
  else if (/academic english|\beap\b/i.test(text)) add('target_program', 'EAP');
  else if (/master|masters|msc|mba/i.test(text)) add('target_program', 'MASTER');
  else if (/bachelor|undergrad|bsc|bba/i.test(text)) add('target_program', 'BACHELOR');
  const intake = text.match(/\b(20\d{2})[-/](0?[1-9]|1[0-2])\b/);
  if (intake) add('target_intake', intake[1] + '-' + String(intake[2]).padStart(2, '0'));
  else {
    const my = text.match(/\b(january|february|march|april|may|june|july|august|september|october|november|december)\s+(20\d{2})\b/i);
    if (my) {
      const months = { january: 1, february: 2, march: 3, april: 4, may: 5, june: 6, july: 7, august: 8, september: 9, october: 10, november: 11, december: 12 };
      add('target_intake', my[2] + '-' + String(months[my[1].toLowerCase()]).padStart(2, '0'));
    }
  }
  if (/bangladesh|bangladeshi/i.test(text)) add('nationality', 'Bangladesh');
  if (/india|indian/i.test(text)) add('nationality', 'India');
  if (/nepal|nepali/i.test(text)) add('nationality', 'Nepal');
  return fields;
}

function chatResponse(body) {
  const messages = body.messages || [];
  const system = String((messages.find((m) => m.role === 'system') || {}).content || '');
  const userRaw = String((messages.filter((m) => m.role === 'user').pop() || {}).content || '');
  let user = {};
  try { user = JSON.parse(userRaw); } catch { user = {}; }
  const text = String(user.message || userRaw || '');
  let content;

  if (/extract student profile facts/i.test(system)) {
    const fields = deterministicExtraction(text);
    content = JSON.stringify({
      fields,
      language: langOf(text),
      intent: intentOf(text),
      asks_for_human: /human|counselor|agent/i.test(text),
      is_spam: /https?:\/\/|crypto|casino|loan|earn money/i.test(text),
      corrections: [],
      notes: 'mock extraction'
    });
  } else if (/write ONE WhatsApp reply/i.test(system)) {
    const facts = user.facts || {};
    const questions = Array.isArray(user.questions_to_ask) ? user.questions_to_ask : [];
    const language = user.language || 'en';
    const max = Number(user.max_chars || 700);
    const name = facts.student_name || '';
    const prefix = language === 'bn' ? 'ধন্যবাদ। ' : language === 'banglish' ? 'Thanks. ' : (name ? 'Hi ' + name + '. ' : 'Thanks. ');
    let reply = prefix;
    if (questions.length) reply += questions.join(' ');
    else if (facts.eligibility_summary) reply += String(facts.eligibility_summary);
    else if (facts.next_step) reply += String(facts.next_step);
    else reply += 'I have noted that. A counselor will follow up with you.';
    if (facts.counselor_name) reply += ' Your counselor is ' + facts.counselor_name + '.';
    if (reply.length > max) reply = reply.slice(0, max - 1) + '…';
    content = JSON.stringify({ reply, language, questions_asked: questions });
  } else {
    content = JSON.stringify({ ok: true, note: 'mock' });
  }

  return {
    id: 'mock-' + Date.now(),
    object: 'chat.completion',
    model: body.model || 'mock',
    choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 }
  };
}

const server = createServer(async (req, res) => {
  if (req.method === 'GET') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ status: 'ok', model: 'mock' }));
    return;
  }
  const body = await readBody(req);
  const url = String(req.url || '');
  let out;
  if (url.includes('/systemone/')) out = jevResponse(body);
  else out = chatResponse(body);
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify(out));
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`mock AI listening on ${PORT}`);
});
