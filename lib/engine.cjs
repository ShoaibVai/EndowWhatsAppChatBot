// ============================================================================
//  One conversation turn. Pure.
//
//    input  { state, text, kind, extraction, jev, parsed, language, now, isFirst }
//    output { state, action, reply, applied, corrections, language, topic }
//
//  Actions the workflow understands:
//    warmup    first-turn counselor greeting / direct KB answer + open question
//    ask       keep collecting, reply contains bundled related questions (max 3)
//    final     all required fields present: evaluate, assign, send one summary
//    answer    question answered or polite non-pushy close (KB Rule 6 / Q49)
//    human     pass to a counselor now
//    media     voice note / image without usable text
//    optout    explicit STOP / unsubscribe
//    assigned  already handed off; answer or acknowledge without re-intake
// ============================================================================
(function (root) {
  const EG = (root.EG = root.EG || {});
  if (!EG.kb && typeof require === 'function') { try { require('./kb.cjs'); } catch (e) {} }
  if (!EG.greeting && typeof require === 'function') { try { require('./greeting.cjs'); } catch (e) {} }
  const U = EG.util;
  const L = EG.leadstate;
  const V = EG.voice;

  const IMPATIENT_RE = /just tell me|just give me|skip (?:the|all|it)|don'?t ask|no more questions|shortcut|whatever|sorashori|shorashori|ja bolle|which uni(?:versity)? only/i;
  const EMOJI_ONLY_RE = /^[\p{Emoji}\p{Emoji_Component}\s]+$/u;

  // Study destinations other than South Korea (Fix 4). Naming one as a study
  // destination earns a short "South Korea only" notice, then intake
  // continues with the pending question - it never ends the conversation.
  const OTHER_DEST_RE = /\b(canada|canadian|united kingdom|uk|britain|england|usa|america|united states|australia|germany|france|italy|spain|netherlands|sweden|norway|denmark|finland|ireland|new zealand|japan|china|india|malaysia|singapore|uae|dubai|poland|hungary|romania|turkey|qatar|saudi arabia|south africa|united arab emirates)\b/i;
  const DEST_CONTEXT_RE = /\b(study|studying|admission|admit|apply|applying|university|college|go to|going to|move to|moving to|migrate|settle in|live in|want to go|plan to go)\b/i;

  function otherDestination(text, pending) {
    const t = U.str(text);
    if (!t) return '';
    const m = t.match(OTHER_DEST_RE);
    if (!m) return '';
    const before = t.slice(Math.max(0, m.index - 40), m.index);
    const after = t.slice(m.index + m[0].length, m.index + m[0].length + 40);
    const hasContext = DEST_CONTEXT_RE.test(before) || DEST_CONTEXT_RE.test(after);
    const pendingFields = pending && Array.isArray(pending.fields) ? pending.fields : (pending && pending.field ? [pending.field] : []);
    const destPending = pendingFields.some(function (f) { return /destination|country|target/.test(String(f)); });
    const bareAnswer = t.trim().split(/\s+/).length <= 4;
    return (hasContext || destPending || bareAnswer) ? m[0] : '';
  }

  function destinationNotice(language) {
    return language === 'bn'
      ? 'জানিয়ে দিচ্ছি, আমরা বর্তমানে শুধু South Korea-র স্টাডি অ্যাডমিশন প্রসেস করি।'
      : language === 'banglish'
        ? 'Janiye dichchi, amra ekhon shudhu South Korea-r study admission process kori.'
        : 'Just to let you know, we only process South Korea study admissions at the moment.';
  }

  // Natural, warm counselor warm-ups — 10 English, 10 pure Bangla, 10 pure Banglish.
  const ENGLISH_WARMUPS = [
    'Welcome to Endow Global Education! Personalised counselling for South Korea — from university selection to the day your visa clears. How can we help with your study plans today?',
    'So glad you reached out to Endow Global Education! Personalised counselling for South Korea — from university selection to the day your visa clears. Are you exploring EAP, KLP, Bachelor’s, or Master’s?',
    'Warm welcome to Endow Global Education! Personalised counselling for South Korea — from university selection to the day your visa clears. Which program would you like to explore first?',
    'Hello and welcome to Endow Global Education! Personalised counselling for South Korea — from university selection to the day your visa clears. What would you like to know about studying in Korea?',
    'Great to hear from you at Endow Global Education! Personalised counselling for South Korea — from university selection to the day your visa clears. Are you looking into Hanseo’s EAP/KLP or a degree program?',
    'Welcome! Here at Endow Global Education, we offer personalised counselling for South Korea — from university selection to the day your visa clears. How can I assist you today?',
    'Happy to connect with you at Endow Global Education! Personalised counselling for South Korea — from university selection to the day your visa clears. Which study path are you considering?',
    'You have reached Endow Global Education — personalised counselling for South Korea, from university selection to the day your visa clears. Where would you like to start?',
    'Hello from Endow Global Education! Personalised counselling for South Korea — from university selection to the day your visa clears. Tell me a bit about what you are looking for?',
    'Welcome to Endow Global Education! Personalised counselling for South Korea — from university selection to the day your visa clears. What questions can I answer for you today?'
  ];

  const BENGALI_WARMUPS = [
    'Endow Global Education-এ আপনাকে আন্তরিক স্বাগতম! South Korea-র জন্য পার্সোনালাইজড কাউন্সেলিং — ইউনিভার্সিটি নির্বাচন থেকে আপনার ভিসা হওয়ার দিন পর্যন্ত আমরা পাশে আছি। আজ কীভাবে সহায়তা করতে পারি?',
    'আপনার মেসেজ পেয়ে খুব ভালো লাগলো—Endow Global Education-এ স্বাগতম! South Korea-তে ইউনিভার্সিটি নির্বাচন থেকে ভিসা হওয়ার দিন পর্যন্ত আমরা পার্সোনালাইজড কাউন্সেলিং দিই। আপনি কোন প্রোগ্রামে আগ্রহী?',
    'Endow Global Education-এ স্বাগতম! ইউনিভার্সিটি বাছাই থেকে শুরু করে ভিসা হওয়া পর্যন্ত South Korea-র জন্য পূর্ণ পার্সোনালাইজড কাউন্সেলিং পাবেন। আপনি কি EAP, KLP নাকি ডিগ্রি প্রোগ্রাম খুঁজছেন?',
    'আন্তরিক স্বাগতম! Endow Global Education-এ South Korea-র জন্য পার্সোনালাইজড কাউন্সেলিং — ইউনিভার্সিটি নির্বাচন থেকে ভিসা ক্লিয়ার হওয়া পর্যন্ত পুরো পথেই আমরা সাথে থাকি। আজ কোন বিষয়ে জানতে চাচ্ছেন?',
    'আমাদের সঙ্গে যোগাযোগ করার জন্য স্বাগতম! South Korea-তে ইউনিভার্সিটি সিলেকশন থেকে ভিসা পাওয়ার দিন পর্যন্ত আমরা পার্সোনালাইজড গাইডেন্স দিই। আপনার পড়াশোনার পরিকল্পনাটা জানাবেন?',
    'Endow Global Education-এ স্বাগতম! South Korea-তে পড়াশোনার স্বপ্ন পূরণে ইউনিভার্সিটি নির্বাচন থেকে ভিসা হওয়া পর্যন্ত আমরা পার্সোনালাইজড কাউন্সেলিং দিই। আপনি কোন প্রোগ্রাম নিয়ে ভাবছেন?',
    'আপনার মেসেজ পেয়েছি, স্বাগতম! South Korea-র ইউনিভার্সিটি নির্বাচন থেকে ভিসা ক্লিয়ার হওয়া পর্যন্ত প্রতিটি ধাপে আমরা আপনার পাশে আছি। আপনার মনে কী প্রশ্ন আছে?',
    'স্বাগতম! Endow Global Education-এর মাধ্যমে South Korea-র জন্য পার্সোনালাইজড কাউন্সেলিং — ইউনিভার্সিটি বাছাই থেকে ভিসা হওয়া পর্যন্ত নির্ভরযোগ্য সহায়তা। আপনি কোন প্রোগ্রামে যেতে আগ্রহী?',
    'Endow Global Education-এ আপনাকে স্বাগতম! South Korea-তে ইউনিভার্সিটি সিলেকশন থেকে ভিসা ক্লিয়ার হওয়ার দিন পর্যন্ত আমরা ব্যক্তিগতভাবে গাইড করি। কীভাবে শুরু করতে চান?',
    'যোগাযোগ করার জন্য আন্তরিক স্বাগতম! South Korea-র জন্য পার্সোনালাইজড কাউন্সেলিং — ইউনিভার্সিটি নির্বাচন থেকে ভিসা হওয়া পর্যন্ত আমরা আছি আপনার পাশে। আজ কীভাবে সাহায্য করতে পারি?'
  ];

  const BANGLISH_WARMUPS = [
    'Endow Global Education-e apnake antorik swagotom! Personalised counselling for South Korea — university selection theke apnar visa clear howa porjonto amra apnar pashe achi. Aj apnake kivabe sohayota korte pari?',
    'Apnar message peye khub bhalo laglo — Endow Global Education-e swagotom! South Korea-r jonno personalised counselling — university selection theke visa howa porjonto amra guide kori. Apni ki EAP, KLP naki degree program khujchen?',
    'Endow Global Education-e swagotom! Personalised counselling for South Korea — university bachai theke visa clear howar din porjonto amra sathe thaki. Aj kon bishoye jante chacchen?',
    'Antorik swagotom! Endow Global Education-e South Korea-r jonno personalised counselling — university selection theke apnar visa clear howa porjonto puro pothei amra pashe achi. Apni kon program niye bhabchen?',
    'Amader sathe jogajog korar jonno swagotom! South Korea-te university selection theke visa pawa porjonto personalised guidance paben. Apnar study plan-ta ektu janaben?',
    'Endow Global Education-e swagotom! South Korea-te porashonar jonno university selection theke visa clear howa porjonto amra personalised counselling dii. Kon program niye jante chan?',
    'Apnar message peyechi, swagotom! South Korea-r university selection theke visa howar din porjonto protiti dhape amra apnar pashe achi. Apnar mone ki proshno ache?',
    'Swagotom! Endow Global Education-er madhyome personalised counselling for South Korea — university selection theke visa clear howa porjonto reliable sohayota. Apni kon program-e jete interested?',
    'Endow Global Education-e apnake swagotom! South Korea-te university selection theke visa howa porjonto amra personally guide kori. Kivabe shuru korte chan?',
    'Jogajog korar jonno antorik swagotom! South Korea-r jonno personalised counselling — university selection theke visa clear howa porjonto amra achi apnar pashe. Aj kivabe sahajjo korte pari?'
  ];

  // Natural follow-up question appended after answering a Turn-1 question when
  // no profile facts have been shared yet. Mentions Endow Global Education /
  // South Korea / Hanseo EAP & KLP cleanly in one short question sentence.
  const ENGLISH_WARMUP_TAILS = [
    'At Endow Global Education, are you exploring Hanseo University’s EAP or KLP programs, or another South Korea track?',
    'From Endow Global Education’s South Korea programs, are you interested in Hanseo’s EAP, KLP, or a degree course?',
    'Here at Endow Global Education we focus on South Korea — are you looking at Hanseo’s EAP, KLP, or another program?',
    'With Endow Global Education’s South Korea admissions support, would you like to check Hanseo’s EAP, KLP, or a degree option?'
  ];
  const BENGALI_WARMUP_TAILS = [
    'Endow Global Education-এ আপনি কি South Korea-তে Hanseo University-এর EAP, KLP নাকি অন্য কোনো প্রোগ্রামে আগ্রহী?',
    'আমরা Endow Global Education থেকে মূলত South Korea নিয়ে কাজ করি—আপনি কি Hanseo University-এর EAP নাকি KLP প্রোগ্রামে আগ্রহী?',
    'Endow Global Education-এর মাধ্যমে আপনি কি South Korea-র Hanseo University-এর EAP, KLP নাকি ডিগ্রি প্রোগ্রামে যেতে চাচ্ছেন?'
  ];
  const BANGLISH_WARMUP_TAILS = [
    'Endow Global Education-e apni ki South Korea-te Hanseo University-er EAP, KLP naki onno kono program-e interested?',
    'Amra Endow Global Education theke muloto South Korea niye kaj kori—apni ki Hanseo University-er EAP naki KLP program-e agrohi?',
    'Endow Global Education-er madhyome apni ki South Korea-r Hanseo University-er EAP, KLP naki degree program-e jete chacchen?'
  ];

  // Deterministic opt-out. Exact single words ("stop") and explicit phrases only.
  const OPTOUT_EXACT_RE = /^(?:stop|unsubscribe|opt[\s-]?out|remove me|no more messages|band koro|bondho koro|band kore dao)[.!]*$/i;
  const OPTOUT_PHRASE_RE = /(?:do not|don'?t|please don'?t)\s+(?:message|text|contact|call)\s+me|(?:message|msg|mes+e?ge)\s+(?:pathao|pathaben|deben|korben)\s*na|(?:message|msg)\s+(?:band|bondho)\s*(?:koro|koren|kore dao)|আর\s*মেসেজ\s*(?:দেবেন|পাঠাবেন)\s*না|মেসেজ\s*পাঠাবেন\s*না|বন্ধ\s*করুন|unsubscribe|opt[\s-]?out|remove me|no more messages|stop (?:messaging|texting|sending)(?:\s+me)?/i;

  function isOptOut(text) {
    const t = U.str(text);
    return OPTOUT_EXACT_RE.test(t) || OPTOUT_PHRASE_RE.test(t);
  }

  function langOf(input, text) {
    const raw = String(text || '');
    if (/[\u0980-\u09FF]/.test(raw)) return 'bn';
    const explicit = U.str(input.language || (input.extraction && input.extraction.language) || (input.jev && input.jev.language) || '');
    const inferred = EG.profile.inferLanguage(raw);
    if (explicit === 'bn' || explicit === 'banglish') return explicit;
    if (inferred === 'bn') return 'bn';
    if (inferred === 'banglish') return 'banglish';
    const sticky = U.str(input.conversationLanguage || '');
    if (sticky === 'bn' || sticky === 'banglish') return sticky;
    if (explicit === 'en') return 'en';
    return 'en';
  }

  function chooseTopics(flags, text) {
    if (EG.kb) {
      const list = EG.kb.detectTopics(text || '', 2);
      if (list.length) return list;
    }
    if (flags && Array.isArray(flags.topics) && flags.topics.length) return flags.topics;
    const single = (flags && flags.topic) || L.detectTopic(text || '');
    return single ? [single] : [];
  }

  function allCandidates(parsed, extraction, state, text) {
    const fieldSources = (extraction && extraction.field_sources) || {};
    const fromText = ((parsed && parsed.candidates) || []).map(function (c) {
      return c && c.origin ? c : Object.assign({}, c, { origin: 'parseText' });
    });
    const fromModel = L.fromExtraction(extraction || {}, text).map(function (c) {
      const origin = fieldSources[c.field] || 'model';
      return Object.assign({}, c, { origin: origin });
    });
    const out = fromText.slice();
    const seen = {};
    for (const c of out) seen[c.field] = true;
    for (const c of fromModel) {
      if (!seen[c.field]) { out.push(c); seen[c.field] = true; }
    }
    const hasEdu = out.some(function (c) { return L.EDU_KEYS.indexOf(c.field) > -1; });
    if (!hasEdu && state) {
      const pair = L.parseGpaPair(text || '');
      if (pair) {
        const lastKey = L.LAST_EDU_TO_KEY[L.lastEducationOf(state)];
        let target = lastKey && !L.hasValue(state, lastKey) ? lastKey : '';
        if (!target) {
          const level = L.levelOf(state);
          if (level === 'PHD' && !L.hasValue(state, 'masters')) target = 'masters';
          else if (level === 'PHD' || level === 'MASTERS') target = 'bachelor';
        }
        if (target && !seen[target]) {
          const ym = String(text || '').match(/\b(19[89]\d|20\d{2})\b/);
          out.push({ field: target, value: { year: ym ? U.int(ym[1], null) : null, gpa: pair.gpa, scale: pair.scale }, source: 'user_typed', origin: 'bare_gpa', confidence: 0.85, evidence: text });
          seen[target] = true;
        }
      }
    }
    return out;
  }

  function askCountOf(state, reply) {
    if (reply && reply.field) {
      const e = L.entryOf(state, reply.field);
      if (e) return U.int(e.ask_count, 0);
    }
    const fields = reply && Array.isArray(reply.fields) ? reply.fields : [];
    let max = 0;
    for (const f of fields) {
      const e = L.entryOf(state, f);
      if (e) max = Math.max(max, U.int(e.ask_count, 0));
    }
    if (max > 0) return max;
    const allFields = (state && state.fields) || {};
    for (const k of Object.keys(allFields)) {
      max = Math.max(max, U.int((allFields[k] || {}).ask_count, 0));
    }
    return max;
  }

  function buildObservability(state, reply, aiMode, candidateSources, appliedNow, appliedResult) {
    const rej = (appliedResult && appliedResult.rejected) || [];
    const conf = (appliedResult && appliedResult.conflicts) || [];
    return {
      ai_mode: aiMode,
      candidate_sources: candidateSources || [],
      applied: (appliedNow || []).map(function (a) {
        return { field: a.field, correction: a.correction === true, merged: a.merged === true };
      }),
      rejected: rej.map(function (r) { return { field: r.field, reason: r.reason }; }),
      conflicts: conf.map(function (c) { return { field: c.field }; }),
      ask_count: askCountOf(state, reply)
    };
  }

  function religiousPrefix(text, language) {
    if (!EG.greeting) return '';
    const st = EG.greeting.detectStyle(text, language);
    if (!st || !st.religious) return '';
    if (st.religious === 'salam') {
      return language === 'bn' ? 'ওয়ালাইকুম আসসালাম। ' : 'Wa alaikum assalam. ';
    }
    if (st.religious === 'namaste') {
      return language === 'bn' ? 'নমস্কার। ' : 'Namaskar. ';
    }
    if (st.religious === 'adab') {
      return language === 'bn' ? 'আদাব। ' : 'Adab. ';
    }
    return '';
  }

  function selectWarmupTemplate(templates, text, language) {
    if (!Array.isArray(templates) || !templates.length) return null;
    const style = EG.greeting ? EG.greeting.detectStyle(text, language) : { register: 'neutral', religious: null };
    const cats = style.religious
      ? ['greeting_religious', 'greeting']
      : style.register === 'formal'
        ? ['greeting_formal', 'greeting']
        : style.register === 'casual'
          ? ['greeting_casual', 'greeting']
          : ['greeting'];
    for (const cat of cats) {
      const pool = templates.filter(function (t) {
        return t && t.active !== false && U.str(t.category) === cat && U.str(t.language) === language && U.str(t.body);
      });
      if (pool.length) {
        const sorted = pool.slice().sort(function (a, b) {
          const ac = U.int(a.use_count, 0);
          const bc = U.int(b.use_count, 0);
          if (ac !== bc) return ac - bc;
          return U.str(a.template_id) < U.str(b.template_id) ? -1 : 1;
        });
        const h = parseInt(U.hash(String(text || '')), 16);
        return sorted[(Number.isFinite(h) ? h : 0) % sorted.length];
      }
    }
    return null;
  }

  function softOfferTail(state, language) {
    const hasLevel = !!L.levelOf(state);
    if (!hasLevel) {
      return language === 'bn'
        ? 'আপনি South Korea-তে কোন প্রোগ্রাম নিয়ে জানতে চাচ্ছেন—EAP নাকি KLP?'
        : language === 'banglish'
          ? 'Apni South Korea-te kon program niye jante chacchen—EAP naki KLP?'
          : 'Are you mainly looking for information on Hanseo University’s EAP or KLP programs, or a degree program?';
    }
    return language === 'bn'
      ? 'আপনি চাইলে এখন আপনার সর্বশেষ শিক্ষাগত যোগ্যতা ও পাসের বছর জানালে প্রাথমিকভাবে যোগ্যতা দেখে রাখতে পারি, অথবা পরে সুবিধামতো যোগাযোগ করতে পারেন।'
      : language === 'banglish'
        ? 'Apni chaile ekhon apnar last education o passing year janale prathomik joggota dekhe rakhte pari, othoba pore subidhamoto jogajog korte paren.'
        : 'If you would like, share your last completed education and passing year for a quick check, or feel free to message us whenever you are ready.';
  }

  function runTurn(input) {
    const inp = input || {};
    const text = U.str(inp.text);
    const now = inp.now === undefined ? Date.now() : U.num(inp.now, Date.now());
    const language = langOf(inp, text);
    const parsed = inp.parsed && inp.parsed.flags ? inp.parsed : L.parseText(text);
    const flags = parsed.flags;
    const stateIn = inp.state && inp.state.fields ? inp.state : L.empty(now);
    const isFirst = inp.isFirst === true || U.int(stateIn.turns, 0) === 0;

    let state = L.clone(stateIn);
    state.turns = U.int(state.turns, 0) + 1;
    state.first_turn = isFirst;
    state.last_turn_ms = now;
    state.needs_phone = inp.needsPhone === true || stateIn.needs_phone === true;

    const jevIn = inp.jev || {};
    const exIn = inp.extraction || {};
    const aiMode = U.str(exIn.ai_mode || (jevIn.source ? 'engine+' + jevIn.source : 'engine'));

    // ---- opt-out (deterministic, wins over every other action) ------------
    if (isOptOut(text)) {
      const reply = V.composeOptOut({ language: language, seed: inp.chatId || '' });
      state.pending = null;
      state.opted_out_at_ms = now;
      const obs = buildObservability(state, reply, aiMode, [], [], null);
      return {
        state: state,
        action: 'optout',
        reply: reply,
        applied: [],
        conflicts: [],
        rejected: [],
        corrections: [],
        language: language,
        topic: '',
        intent: 'opt_out',
        ai_mode: aiMode,
        candidate_sources: obs.candidate_sources,
        ask_count: obs.ask_count,
        observability: obs
      };
    }

    const packed = inp.packedQuestions === true;

    // ---- apply facts ------------------------------------------------------
    const pendingIn = inp.pending || stateIn.pending;
    const pending = pendingIn && (pendingIn.field || (pendingIn.fields && pendingIn.fields.length)) ? pendingIn : null;
    const pendingCandidates = (pending ? L.parsePending(text, stateIn, pending) : []).map(function (c) {
      return Object.assign({}, c, { origin: 'pending' });
    });
    const parsedAll = { candidates: pendingCandidates.concat((parsed && parsed.candidates) || []), flags: flags };
    let candidates = allCandidates(parsedAll, inp.extraction, state, text);
    if (pending && pending.prompt_key === 'edu_snapshot' && L.isLastEducationAnswer(text) && !candidates.some(function (c) { return c.field === 'last_education'; })) {
      const asksLast = (pending.fields || []).indexOf('last_education') > -1 || pending.field === 'last_education';
      if (asksLast) {
        candidates = candidates.map(function (c) {
          return c.field === 'programme_level' && ['EAP', 'KLP'].indexOf(c.value) < 0
            ? Object.assign({}, c, { field: 'last_education', value: c.value })
            : c;
        });
      }
    }
    const candidateSources = candidates.map(function (c) {
      return { field: c.field, source: c.source || 'user_typed', origin: c.origin || 'parseText' };
    });
    const correctionList = (inp.extraction && inp.extraction.corrections) || [];
    const applied = L.apply(state, candidates, { text: text, correctionCue: flags.correction_cue, corrections: correctionList, now: now });
    state = applied.state;
    const appliedNow = applied.applied || [];
    const corrections = applied.corrections || [];

    // Clear soft-lead browsing pause once the student actively shares academic details.
    if (state.soft_lead && appliedNow.some(function (a) { return a.field === 'last_education' || L.EDU_KEYS.indexOf(a.field) > -1; })) {
      state.soft_lead = false;
    }

    // If the chosen level is outside what the last completed education opens,
    // clear it and re-ask with the valid options.
    if (L.eligibilityFor(state) === 'NOT_ELIGIBLE') {
      delete state.fields.programme_level;
      state.notes = U.asArray(state.notes, []).concat(['programme_level_outside_branch']);
    }

    if (flags.stop_confirm || L.clone(stateIn).confirm_disabled) {
      if (flags.stop_confirm) state = L.disableConfirmations(state);
    }

    const jev = inp.jev || {};
    const ex = inp.extraction || {};
    const intent = U.str(ex.intent || jev.intent || '');
    const wantsHuman = jev.wantsHuman === true || ex.asksForHuman === true || intent === 'wants_human' || flags.asks_human;
    const mediaOnly = inp.kind === 'media' && !text;
    const topics = chooseTopics(flags, text);
    const topic = topics[0] || '';
    const impatient = IMPATIENT_RE.test(text) && !flags.stop_confirm;
    // Digits are Emoji_Components in Unicode; a phone number must not be
    // mistaken for an emoji-only message or the handoff phone turn stalls.
    const emojiOnly = !mediaOnly && !/^[+\d\s().-]+$/.test(text) && EMOJI_ONLY_RE.test(text) && text.length > 0;
    const otherDest = otherDestination(text, pendingIn);

    const finish = function (action, reply, extra) {
      // Fix 4: a non-South-Korea study destination gets a short notice, then
      // the normal reply (usually the pending question) continues unchanged.
      if (otherDest && reply && reply.text && action !== 'optout') {
        reply.text = destinationNotice(language) + '\n\n' + reply.text;
        reply.opener = V.openerOf(reply.text);
      }
      if (reply && reply.question && extra && extra.markAsked) {
        const fields = (reply.fields && reply.fields.length ? reply.fields : [reply.field]).filter(Boolean);
        for (const f of fields) state = L.markAsked(state, f, now);
      }
      if (reply && (reply.field || reply.prompt_key)) {
        const fields = (reply.fields && reply.fields.length ? reply.fields : [reply.field]).filter(Boolean);
        state.pending = fields.length
          ? { fields: fields, field: fields[0], prompt_key: reply.prompt_key || '', sub: reply.sub || '', subs: reply.subs || null }
          : null;
      } else if (reply) {
        state.pending = null;
      }
      if (reply && reply.prompt_key === 'everything') reply.packed = true;
      if (reply && reply.affirmation) {
        const prev = U.asArray(state.last_affirmations, []);
        state.last_affirmations = [reply.affirmation].concat(prev.filter(function (x) { return x !== reply.affirmation; })).slice(0, V.AFFIRMATION_WINDOW);
      }
      if (reply && reply.template_id && reply.template_id !== 'engine') {
        state.last_prompt_template_id = reply.template_id;
      }
      if (reply && reply.text) {
        const op = U.normalizeText(reply.opener || reply.text);
        const recent = U.asArray(state.last_openers, []).slice(0, 2);
        state.last_openers = [op].concat(recent).slice(0, 3);
        state.last_question = reply.summary ? '' : (reply.question || '');
      }
      const obs = buildObservability(state, reply, aiMode, candidateSources, appliedNow, applied);
      return Object.assign({
        state: state,
        action: action,
        reply: reply,
        applied: appliedNow,
        conflicts: applied.conflicts || [],
        rejected: applied.rejected || [],
        corrections: corrections,
        language: language,
        topic: topic,
        topics: topics,
        intent: intent,
        ai_mode: aiMode,
        candidate_sources: candidateSources,
        ask_count: obs.ask_count,
        observability: obs
      }, extra || {});
    };

    // ---- hard stops -------------------------------------------------------
    if (mediaOnly) {
      return finish('media', V.composeMedia({ language: language, seed: inp.chatId || '' }), { language: language });
    }
    if (emojiOnly) {
      const q = L.nextPrompt(state, { packed: packed });
      // Fix 4: when a field was already captured from this message, do not
      // prefix the reply with a generic "didn't catch that" — that reads as a
      // double message (we caught something, then say we caught nothing).
      // Go straight to the next pending question instead.
      const capturedNow = appliedNow.length > 0;
      const nudge = capturedNow
        ? (q ? '' : (language === 'bn' ? 'ধন্যবাদ।' : language === 'banglish' ? 'Dhonnobad.' : 'Thank you.'))
        : language === 'bn'
          ? 'ইমোজিটা ঠিক বুঝতে পারিনি—একটু লিখে জানাবেন?'
          : language === 'banglish'
            ? 'Emoji-ta thik bujhte parini—ektu likhe janaben?'
            : 'I didn’t catch that — could you type it out briefly?';
      const reply = { text: nudge, opener: V.openerOf(nudge), field: '' };
      if (q) {
        const ask = V.composeAsk(state, q, { language: language, seed: inp.chatId || '', attempt: 1, templates: inp.questionTemplates });
        reply.text = reply.text ? reply.text + (q.prompt_key === 'everything' || q.packed ? '\n\n' : ' ') + ask.text : ask.text;
        reply.field = q.field;
        reply.sub = q.sub || '';
        reply.subs = q.subs || null;
        reply.prompt_key = q.prompt_key || '';
        reply.fields = ask.fields || q.fields || [];
        reply.question = ask.question || reply.question;
      }
      reply.opener = V.openerOf(reply.text);
      return finish('ask', reply, { markAsked: true });
    }
    if (wantsHuman) {
      return finish('human', V.composeHandoff(state, { language: language, seed: inp.chatId || '' }));
    }

    // ---- Mandatory Rule 6: polite non-pushy close ("পরে জানাব" / "not now") -
    if (topic && EG.kb && EG.kb.isClosingTopic(topic)) {
      state.soft_lead = false;
      const farewell = EG.kb.answerFor(topic, language);
      return finish('answer', { text: farewell, opener: V.openerOf(farewell), field: '' });
    }

    // ---- complex / out-of-scope handoff -----------------------------------
    // This must run before the complete-profile and already-handled branches:
    // a lead who asks an unanswerable question must reach the named counselor
    // even when the profile is otherwise ready for a summary.
    const asksSomethingRaw = /\?/.test(text)
      || /\b(ki|keno|kivabe|kothay|koto|kemon|what|how|when|where|which|why|who|can you|could you|do you|does|is there|are there|tell me|show me|give me|send me|share|explain|help me)\b/i.test(text)
      || /(\?|কি|কী|কেন|কিভাবে|কীভাবে|কোথায়|কোথায়|কত|কখন|বলেন|বলুন|জানান)/.test(text)
      || (topics.length > 0 && topics[0] !== 'how_to_start');
    const greetingOnly = /^(hi|hello|hey|salam|assalam|assalamu alaikum|assalamualaikum|good morning|good afternoon|good evening|আসসালামু|সালাম|হ্যালো|হাই)\b/i.test(text.trim())
      && !/\?/.test(text)
      && topics.length === 0;
    const asksSomething = !greetingOnly && asksSomethingRaw;

    // A question with no KB topic, or an off-topic message, cannot be answered
    // by the bot. An unassigned lead is handed to the named complex-question
    // counselor; an assigned lead is reported to their own counselor and the
    // bot stays silent.
    const assignedCounselorId = U.str(inp.assignedCounselorId);
    const knownPhone = U.str(L.rawValue(state, 'phone')) || U.str(inp.phoneFallback);
    const priorHandoff = state.complex_handoff && typeof state.complex_handoff === 'object' ? state.complex_handoff : null;
    const offTopic = intent === 'off_topic' && !greetingOnly && U.str(text).length > 0;
    // Generic "can you help me" messages are handled by the normal intake, not
    // escalated to a counselor just because no KB topic matched.
    const genericHelp = /^(can|could|would)\s+you\s+(please\s+)?help(\s+me)?\b|^what\s+can\s+you\s+do\b|^who\s+are\s+you\b|^are\s+you\s+(a\s+)?(bot|human)\b|^how\s+can\s+you\s+help\b/i.test(text.trim());
    const kbMiss = asksSomething && topics.length === 0 && !genericHelp;
    // The age rule wins over the handoff: a known over-30 lead must continue to
    // the eligibility check, not be handed to a counselor as a real lead.
    const dob = U.str(L.rawValue(state, 'dob'));
    const knownAge = dob ? U.ageFromDob(dob, now) : U.int(inp.studentAge, null);
    const ageOverLimit = knownAge !== null && knownAge > (U.MAX_LEAD_AGE || 30);
    if (ageOverLimit) delete state.complex_handoff;
    // A stop-confirm or correction instruction is about the intake, not a new
    // question for the counselor.
    const handoffRelevant = !ageOverLimit && !flags.stop_confirm && !corrections.length && asksSomething && (offTopic || kbMiss);
    const complexName = U.str(inp.complexCounselorName);
    const complexCounselorId = U.str(inp.complexCounselorId);

    if (assignedCounselorId && handoffRelevant && complexCounselorId && assignedCounselorId === complexCounselorId) {
      // The lead is already owned by the complex-question counselor. This can
      // happen on a retry after the assignment was written but the handoff was
      // not saved; never report Nusrat's own lead back to her as wrong-channel.
      const question = U.str(text);
      const finalReply = V.composeComplexHandoff(state, { language: language, counselorName: complexName });
      return finish('human', finalReply, { reason: 'complex_question', question: question, complex_handoff: true });
    }

    if (assignedCounselorId && handoffRelevant) {
      const question = U.str(text);
      state.complex_handoff = { reason: offTopic ? 'off_topic' : 'unanswered', question: question, at: now, assigned: true };
      return finish('human', { text: '', opener: '', field: '' }, { reason: 'wrong_channel', question: question, silent: true });
    }

    if (priorHandoff && !assignedCounselorId && !ageOverLimit) {
      // The phone turn is still part of the same handoff, even when the reply
      // itself is not a question.
      const question = U.str(priorHandoff.question);
      const asks = U.int(priorHandoff.phone_asks, 0);
      if (!knownPhone && asks < 2) {
        state.complex_handoff = Object.assign({}, priorHandoff, { phone_asks: asks + 1, at: now });
        const ask = V.composeComplexAskPhone(state, { language: language, counselorName: complexName, attempt: asks + 1 });
        return finish('ask', ask, { reason: 'complex_phone', handoff_question: question });
      }
      if (!L.rawValue(state, 'phone') && knownPhone) {
        const pv = EG.profile && EG.profile.normalizePhoneValue ? EG.profile.normalizePhoneValue(knownPhone) : knownPhone;
        if (pv) state.fields.phone = { value: pv, source: 'inferred', confirmed: false, asked_at: 0, ask_count: 0, meta: { from: 'chat_id' } };
      }
      delete state.complex_handoff;
      const finalReply = V.composeComplexHandoff(state, { language: language, counselorName: complexName });
      return finish('human', finalReply, { reason: 'complex_question', question: question, complex_handoff: true, phone: (L.rawValue(state, 'phone') || knownPhone) });
    }

    if (handoffRelevant) {
      const question = U.str(text);
      if (!knownPhone) {
        state.complex_handoff = { reason: offTopic ? 'off_topic' : 'unanswered', question: question, phone_asks: 1, at: now };
        const ask = V.composeComplexAskPhone(state, { language: language, counselorName: complexName, attempt: 1 });
        return finish('ask', ask, { reason: 'complex_phone', handoff_question: question });
      }
      if (!L.rawValue(state, 'phone') && knownPhone) {
        const pv = EG.profile && EG.profile.normalizePhoneValue ? EG.profile.normalizePhoneValue(knownPhone) : knownPhone;
        if (pv) state.fields.phone = { value: pv, source: 'inferred', confirmed: false, asked_at: 0, ask_count: 0, meta: { from: 'chat_id' } };
      }
      delete state.complex_handoff;
      const finalReply = V.composeComplexHandoff(state, { language: language, counselorName: complexName });
      return finish('human', finalReply, { reason: 'complex_question', question: question, complex_handoff: true, phone: (L.rawValue(state, 'phone') || knownPhone) });
    }

    // ---- already handed off ----------------------------------------------
    if (state.handoff === true) {
      if (topics.length) {
        const ans = V.composeAnswer(state, topics, null, { language: language, applied: appliedNow });
        return finish('assigned', ans);
      }
      const counselorName = U.str(inp.counselorName);
      const textOut = language === 'bn'
        ? 'আমাদের কাউন্সেলরকে জানিয়ে দিয়েছি—তিনি এখানেই আপনার সঙ্গে কথা বলবেন।'
        : language === 'banglish'
          ? 'Amader counselor-ke janiye diyechi—uni ekhanei apnar sathe kotha bolben.'
          : counselorName
            ? counselorName + ' has your details and will reply here.'
            : 'Our counselor has your details and will reply here.';
      return finish('assigned', { text: textOut, opener: V.openerOf(textOut), field: '' });
    }

    const asksQuestion = flags.question || intent === 'ask_question' || intent === 'off_topic';

    // ---- complete profile: one summary, then handoff ---------------------
    if (L.isComplete(state)) {
      if (state.summary_sent !== true) {
        const reply = V.composeFinal(state, {
          language: language,
          counselorName: U.str(inp.counselorName),
          eligibilityCategory: U.str(inp.eligibilityCategory)
        });
        reply.kind = 'final';
        reply.isSummary = true;
        if (topics.length && asksQuestion) {
          const ans = V.composeAnswer(state, topics, null, { language: language });
          reply.text = ans.text + '\n' + reply.text;
          reply.opener = V.openerOf(reply.text);
        }
        state = L.markSummary(state);
        return finish('final', reply, { summary: true });
      }
      if (topics.length) return finish('assigned', V.composeAnswer(state, topics, null, { language: language, applied: appliedNow }));
      const textOut = language === 'bn'
        ? 'ঠিক আছে—কাউন্সেলর আপনার প্রোফাইলটি দেখছেন।'
        : language === 'banglish'
          ? 'Thik ache—counselor apnar profile-ti dekhchen.'
          : 'Got it — our counselor is reviewing your profile now.';
      return finish('assigned', { text: textOut, opener: V.openerOf(textOut), field: '' });
    }

    // ---- KB Q49 soft / info-only browsing lead (zero-pressure follow-up) ---
    if ((topics.some(function (t) { return EG.kb && EG.kb.isSoftLeadTopic(t); }) || state.soft_lead === true) && !packed) {
      state.soft_lead = true;
      const nonSoft = topics.filter(function (t) { return !(EG.kb && EG.kb.isSoftLeadTopic(t)); });
      let textOut = '';
      if (nonSoft.length) {
        const prefix = language === 'bn'
          ? 'অবশ্যই, আগে সব তথ্য জেনে নেওয়াই ভালো। '
          : language === 'banglish'
            ? 'Obosshoi, age sob tottho jene newai bhalo. '
            : 'Of course—it is always best to explore the details first. ';
        const ans = V.composeAnswer(state, nonSoft.slice(0, 1), null, { language: language }).text;
        const tail = softOfferTail(state, language);
        // Keep within 3 sentences: merge prefix + answer with a dash when needed.
        const firstSent = prefix.replace(/[.।]\s*$/, '') + '—' + (language === 'en' ? ans.charAt(0).toLowerCase() + ans.slice(1) : ans);
        textOut = firstSent + ' ' + tail;
      } else if (topics.length) {
        textOut = EG.kb.answerFor('info_only', language);
      } else {
        textOut = softOfferTail(state, language);
      }
      const hasLevel = !!L.levelOf(state);
      const softReply = {
        text: textOut.trim(),
        opener: V.openerOf(textOut),
        field: hasLevel ? '' : 'programme_level',
        fields: hasLevel ? [] : ['programme_level'],
        prompt_key: ''
      };
      return finish(hasLevel ? 'answer' : 'ask', softReply, { markAsked: !hasLevel });
    }

    const q = L.nextPrompt(state, { packed: packed });

    const firstTurn = isFirst && U.int(stateIn.turns, 0) === 0;

    // ---- Turn 1 warm-up / info-rich fast-track -----------------------------
    if (inp.isFirst === true && U.int(stateIn.turns, 0) === 0 && !state.warmup_sent) {
      state.warmup_sent = true;

      // Fast-track: if the student ALREADY volunteered concrete academic facts on
      // Turn 1 alongside a question (e.g., "Hi, I'm Sadia Islam. Completed HSC in
      // 2024 with GPA 4.80/5. Can I apply to Hanseo without IELTS?"), answer their
      // question and ask ONLY the remaining missing delta right away!
      const gaveAcademicFacts = appliedNow.some(function (a) {
        return L.EDU_KEYS.indexOf(a.field) > -1 && L.hasValue(state, a.field);
      });
      if (gaveAcademicFacts && asksSomething && q && !packed) {
        const name = L.rawValue(state, 'name');
        const first = name ? String(name).split(' ')[0] : '';
        const rel = religiousPrefix(text, language);
        const greetPrefix = rel
          ? rel
          : first
            ? (language === 'bn' ? 'স্বাগতম ' + first + '। ' : language === 'banglish' ? 'Swagotom ' + first + '. ' : 'Hello ' + first + '! ')
            : '';
        const ans = EG.kb ? EG.kb.answerFor(topics.length ? topics : 'generic', language, { compact: true }) : V.composeAnswer(state, topic || 'generic', null, { language: language }).text;
        const nextQ = V.questionFor(state, q, language, 0);
        const fullText = (greetPrefix ? greetPrefix.replace(/[.।!]\s*$/, ' — ') : '') + ans + ' ' + nextQ;
        const fastReply = {
          text: fullText.trim(),
          question: nextQ,
          opener: V.openerOf(fullText),
          field: q.field,
          sub: q.sub || '',
          subs: q.subs || null,
          prompt_key: q.prompt_key || '',
          fields: q.fields || []
        };
        return finish('ask', fastReply, { markAsked: true });
      }

      const warmups = language === 'bn' ? BENGALI_WARMUPS : language === 'banglish' ? BANGLISH_WARMUPS : ENGLISH_WARMUPS;
      const pickWarm = warmups[parseInt(U.hash(text), 16) % warmups.length] || warmups[0];
      const tplWarm = !asksSomething ? selectWarmupTemplate(inp.questionTemplates, text, language) : null;
      const rel = religiousPrefix(text, language);
      let replyText = tplWarm ? U.str(tplWarm.body) : (rel ? (rel + pickWarm) : pickWarm);
      if (tplWarm && rel && !/^(wa[\s'-]*alaikum|ওয়ালাইকুম|নামস্কার|নমস্কার|আদাব|adab|namaste|namaskar)/i.test(replyText.trim())) {
        replyText = rel + replyText;
      }
      // Keep pure warm-up within 3 sentences even when a religious greeting is prepended:
      if (rel && EG.outbound && EG.outbound.sentencesOf(replyText).length > 3) {
        replyText = rel.replace(/[.।]\s*$/, ' — ') + (tplWarm ? U.str(tplWarm.body) : pickWarm);
      }

      if (asksSomething) {
        const ans = EG.kb
          ? EG.kb.answerFor(topics.length ? topics : 'generic', language, { compact: true })
          : V.composeAnswer(state, topic || 'generic', null, { language: language }).text;
        const tails = language === 'bn' ? BENGALI_WARMUP_TAILS : language === 'banglish' ? BANGLISH_WARMUP_TAILS : ENGLISH_WARMUP_TAILS;
        const tail = tails[parseInt(U.hash(text), 16) % tails.length] || tails[0];
        const head = rel ? (rel.replace(/[.।]\s*$/, ' — ') + ans) : ans;
        replyText = head + ' ' + tail;
      }

      const consent = inp.includeConsent === true && V.consentLine ? V.consentLine(language) : '';
      if (consent) replyText = replyText + '\n\n' + consent;
      state.pending = null;
      const warmReply = {
        text: replyText.trim(),
        opener: V.openerOf(replyText),
        field: '',
        prompt_key: '',
        fields: [],
        template_id: tplWarm ? U.str(tplWarm.template_id) : 'engine',
        template_use_count: tplWarm ? U.int(tplWarm.use_count, 0) : 0
      };
      const obs = buildObservability(state, warmReply, aiMode, candidateSources, appliedNow, applied);
      return {
        state: state,
        action: 'warmup',
        reply: warmReply,
        applied: appliedNow,
        conflicts: applied.conflicts || [],
        rejected: applied.rejected || [],
        corrections: corrections,
        language: language,
        topic: topic,
        topics: topics,
        intent: intent,
        ai_mode: aiMode,
        candidate_sources: candidateSources,
        ask_count: obs.ask_count,
        observability: obs
      };
    }

    // ---- an explicit request to stop confirming --------------------------
    if (flags.stop_confirm) {
      const reply = V.composeNoConfirm(state, q, { language: language, seed: inp.chatId || '' });
      return finish('ask', reply, { markAsked: true, stoppedConfirm: true });
    }

    // ---- correction -------------------------------------------------------
    if (corrections.length) {
      const corr = corrections[0];
      const reply = V.composeCorrection(state, corr, q, { language: language, seed: inp.chatId || '', attempt: 1 });
      return finish('ask', reply, { markAsked: true });
    }

    // ---- too many ignored / unparsed attempts on the same field: hand over -
    if (q && !appliedNow.length && !corrections.length) {
      const entry = L.entryOf(state, q.field);
      if (entry && U.int(entry.ask_count, 0) >= L.EG_ASK_SAME_FIELD_MAX) {
        return finish('human', V.composeHandoff(state, { language: language, seed: inp.chatId || '' }));
      }
    }

    // ---- question / KB objection detour -----------------------------------
    if (topics.length && !(firstTurn && q && !asksSomething)) {
      if (impatient && q) {
        const ans = V.composeAnswer(state, topics, null, { language: language });
        const hand = V.composeHandoff(state, { language: language, seed: inp.chatId || '' });
        const reply = { text: ans.text + ' ' + hand.text, opener: V.openerOf(ans.text), field: '' };
        return finish('human', reply, {});
      }
      const reply = V.composeAnswer(state, topics, q, { language: language, applied: appliedNow, seed: inp.chatId || '' });
      return finish('ask', reply, { markAsked: true });
    }
    if (asksQuestion && asksSomething) {
      if (!q) {
        const msg = language === 'bn'
          ? 'South Korea-তে পড়াশোনা নিয়ে আপনার যেকোনো প্রশ্ন করতে পারেন, অথবা চাইলে কাউন্সেলরের সঙ্গে কথা বলিয়ে দিতে পারি।'
          : language === 'banglish'
            ? 'South Korea-te porashona niye jekono proshno korte paren, othoba chaile counselor-er sathe kotha boliye dite pari.'
            : 'Feel free to ask anything about studying in South Korea — or I can connect you directly with a counselor.';
        return finish('assigned', { text: msg, opener: V.openerOf(msg), field: '' });
      }
      const reply = V.composeAnswer(state, 'generic', q, { language: language, applied: appliedNow, seed: inp.chatId || '' });
      return finish('ask', reply, { markAsked: true });
    }

    // ---- normal bundled intake --------------------------------------------
    if (!q) {
      const reply = V.safeFallback(state, { language: language });
      return finish('ask', reply, { markAsked: true });
    }

    let reply;
    if (isFirst && U.int(stateIn.turns, 0) === 0) {
      reply = V.composeFirst(state, q, { language: language, seed: inp.chatId || '', templates: inp.questionTemplates, firstText: text });
    } else {
      const ack = appliedNow.length ? V.ackFor(appliedNow, state, language) : '';
      const allowMildAck = appliedNow.length > 0 && !ack;
      reply = V.composeAsk(state, q, {
        language: language,
        applied: appliedNow,
        ack: ack || undefined,
        affirmation: allowMildAck ? undefined : '',
        seed: inp.chatId || '',
        attempt: 0,
        templates: inp.questionTemplates
      });
    }
    if (impatient && appliedNow.length > 0) {
      const ans = V.composeAnswer(state, 'university', null, { language: language });
      reply = {
        text: reply.text + (reply.packed ? '\n\n' : ' ') + ans.text,
        question: reply.question,
        opener: V.openerOf(reply.text),
        field: reply.field,
        sub: reply.sub || '',
        subs: reply.subs || null,
        prompt_key: reply.prompt_key || '',
        fields: reply.fields || []
      };
    }
    return finish('ask', reply, { markAsked: true });
  }

  EG.engine = {
    runTurn: runTurn,
    langOf: langOf,
    allCandidates: allCandidates,
    isOptOut: isOptOut
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = EG.engine;
})(typeof globalThis !== 'undefined' ? globalThis : this);


