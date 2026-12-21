// ============================================================================
//  Greeting style.
//
//  The opening message reveals how the caller wants to be addressed. We read
//  the FIRST message once and pick a matching greeting, including religious
//  openings. Bangladesh-appropriate forms are supported in Bangla script,
//  Banglish, and English.
//
//  Styles:
//    salam       — "Assalamu alaikum" -> "Wa'alaikum salam"
//    namaste     — "Namaste/Namaskar/Pranam" -> "Namaste"
//    shalom      — "Shalom" -> "Shalom"
//    shubho      — "Shubho..." -> "Shubho!"
//    adab        — "Adab" -> "Adab"
//    formal      — proper, complete sentences -> formal opener
//    casual      — short/slang -> relaxed opener
//    neutral     — default
// ============================================================================
(function (root) {
  const EG = (root.EG = root.EG || {});
  const U = EG.util;

  const SALAM_RE = /\b(assalam(?:u|o)?\s*alaikum|assalamualaikum|salam(?:o)?\s*alaikum|salaam(?:o)?\s*alaikum|salaam|salam|walaikum\s*salam|alaikum\s*salam|salam\s*alaikum)\b/i;
  const NAMASTE_RE = /\b(namaste|namaskar|namaskaar|namas te|pranam|namasthe)\b/i;
  const SHALOM_RE = /\bshalom\b/i;
  const SHUBHO_RE = /\b(shubho|subho|shubhechcha|shubheccha)\b/i;
  const ADAB_RE = /\badab\b/i;
  const BN_SALAM_RE = /আসসালামু?\s*আলাইকুম|আসসালাম|সালাম|আলাইকুম|ওয়ালাইকুম\s*সালাম/;
  const BN_NAMASTE_RE = /নমস্কার|প্রণাম|নমস্কারম/;
  const BN_ADAB_RE = /আদাব/;
  const BN_SHUBHO_RE = /শুভেচ্ছা|শুভ/;
  const FORMAL_RE = /\b(dear|respected|kindly|i am writing|i would like to|greetings|sir|madam|please assist|would you kindly)\b/i;
  const CASUAL_RE = /\b(hi+|hey|yo|ki\s*re|kire|vai|vaia|bhai|apa|oye|kmn|kmn\s*acho|hi\s*vai|hello\s*vai)\b/i;

  // 10 variants per language; the first four are style-neutral.
  const GREETINGS = {
    en: {
      neutral: [
        'Hi!', 'Hello!', 'Hi there!', 'Welcome!', 'Hello and welcome!',
        'Great to hear from you!', 'Hi — good to hear from you!', 'Hey!',
        'Hello! Nice to meet you.', 'Hi! Welcome — happy to help.'
      ],
      casual: [
        'Hey!', 'Hi!', 'Hello!', 'Yo!', 'Hi there!', 'Hey there!',
        'Cool — hi!', 'Sure!', 'Hello! What’s up?', 'Hey! Happy to help.'
      ],
      formal: [
        'Good day.', 'Hello.', 'Welcome.', 'Greetings.', 'Hello, welcome to Endow Global Education.',
        'Good day, and welcome.', 'Hello — welcome.', 'Welcome, glad to assist you.',
        'Glad you reached out.', 'Hello, happy to help with your enquiry.'
      ],
      salam: [
        'Wa’alaikum assalam!', 'Wa alaikum salam!', 'Wa’alaikum salam!',
        'Wa alaikum assalam!', 'Assalamu alaikum and wa’alaikum salam!',
        'Wa’alaikum assalam — welcome!', 'Wa alaikum salam! Great to hear from you.',
        'Wa’alaikum assalam! Welcome.', 'Assalamu alaikum! Wa’alaikum salam!',
        'Wa alaikum salam! How can we help?'
      ],
      namaste: [
        'Namaste!', 'Namaskar!', 'Namaste! Welcome.', 'Namaskar! Great to hear from you.',
        'Namaste!', 'Namaste — welcome!', 'Namaskar! How can we help?',
        'Namaste! Glad you reached out.', 'Namaskar! Welcome.', 'Namaste!'
      ],
      shalom: [
        'Shalom!', 'Shalom! Welcome.', 'Shalom! Great to hear from you.', 'Shalom! How can we help?',
        'Shalom! Glad you reached out.', 'Shalom!', 'Shalom aleichem!', 'Shalom! Welcome.', 'Shalom!', 'Shalom!'
      ],
      shubho: [
        'Shubho!', 'Shubho! Welcome.', 'Shubho! Great to hear from you.', 'Shubho! How can we help?',
        'Shubho! Glad you reached out.', 'Shubho!', 'Shubho! Welcome.', 'Shubho!', 'Shubho!', 'Shubho!'
      ],
      adab: [
        'Adab!', 'Adab! Welcome.', 'Adab! Great to hear from you.', 'Adab! How can we help?',
        'Adab! Glad you reached out.', 'Adab!', 'Adab! Welcome.', 'Adab!', 'Adab!', 'Adab!'
      ]
    },
    bn: {
      neutral: [
        'স্বাগতম!', 'হ্যালো, স্বাগতম!', 'আপনার মেসেজ পেয়ে ভালো লাগলো।', 'স্বাগতম, কীভাবে সহায়তা করতে পারি?', 'হ্যালো!',
        'স্বাগতম! আপনার সঙ্গে কথা বলে ভালো লাগলো।', 'হ্যালো! স্বাগতম।', 'স্বাগতম!',
        'হ্যালো, Endow Global Education-এ স্বাগতম।', 'আপনার মেসেজ পেয়েছি, স্বাগতম।'
      ],
      casual: [
        'হ্যালো!', 'হাই, স্বাগতম!', 'হ্যালো! কেমন আছেন?', 'স্বাগতম!', 'হাই!',
        'হ্যালো, কীভাবে সাহায্য করতে পারি?', 'হ্যালো!', 'স্বাগতম!', 'হাই! বলুন কীভাবে সহায়তা করতে পারি।', 'হ্যালো, স্বাগতম!'
      ],
      formal: [
        'স্বাগতম।', 'আপনাকে স্বাগতম।', 'যোগাযোগ করার জন্য আন্তরিক শুভেচ্ছা।', 'Endow Global Education-এ আপনাকে স্বাগতম।',
        'স্বাগতম, কীভাবে সহায়তা করতে পারি?', 'শুভেচ্ছা ও স্বাগতম।', 'আপনার মেসেজ পেয়ে ভালো লাগলো।',
        'আপনাকে স্বাগতম।', 'যোগাযোগের জন্য শুভেচ্ছা।', 'স্বাগতম।'
      ],
      salam: [
        'ওয়ালাইকুম আসসালাম!', 'ওয়ালাইকুম সালাম!', 'ওয়ালাইকুম আসসালাম, স্বাগতম।',
        'ওয়ালাইকুম আসসালাম! আপনার মেসেজ পেয়ে ভালো লাগলো।', 'ওয়ালাইকুম সালাম, স্বাগতম!',
        'ওয়ালাইকুম আসসালাম! কীভাবে সহায়তা করতে পারি?', 'ওয়ালাইকুম আসসালাম।', 'ওয়ালাইকুম সালাম! স্বাগতম।',
        'ওয়ালাইকুম আসসালাম! বলুন কীভাবে সাহায্য করতে পারি।', 'ওয়ালাইকুম সালাম।'
      ],
      namaste: [
        'নমস্কার!', 'নমস্কার, স্বাগতম।', 'নমস্কার! আপনার মেসেজ পেয়ে ভালো লাগলো।', 'নমস্কার! কীভাবে সহায়তা করতে পারি?',
        'নমস্কার।', 'নমস্কার ও স্বাগতম।', 'নমস্কার! স্বাগতম।', 'নমস্কার!', 'নমস্কার!', 'নমস্কার!'
      ],
      shalom: ['শালোম!', 'শালোম, স্বাগতম।', 'শালোম!', 'শালোম!', 'শালোম!', 'শালোম!', 'শালোম!', 'শালোম!', 'শালোম!', 'শালোম!'],
      shubho: ['শুভেচ্ছা!', 'শুভেচ্ছা ও স্বাগতম।', 'শুভেচ্ছা!', 'শুভেচ্ছা!', 'শুভেচ্ছা!', 'শুভেচ্ছা!', 'শুভেচ্ছা!', 'শুভেচ্ছা!', 'শুভেচ্ছা!', 'শুভেচ্ছা!'],
      adab: ['আদাব!', 'আদাব, স্বাগতম।', 'আদাব!', 'আদাব!', 'আদাব!', 'আদাব!', 'আদাব!', 'আদাব!', 'আদাব!', 'আদাব!']
    },
    banglish: {
      neutral: [
        'Hello, swagotom!', 'Hi, welcome!', 'Swagotom!', 'Apnar message peye bhalo laglo.', 'Welcome!',
        'Hello!', 'Hi, swagotom!', 'Hello! Kivabe sohayota korte pari?', 'Welcome to Endow Global Education!', 'Hi!'
      ],
      casual: [
        'Hello!', 'Hi!', 'Hello, kemon achen?', 'Hi, swagotom!', 'Welcome!',
        'Apnar message peye bhalo laglo.', 'Hi!', 'Hello, bolun kivabe sahajjo korte pari?', 'Hi! Welcome.', 'Hello!'
      ],
      formal: [
        'Swagotom.', 'Apnake swagotom.', 'Jogajog korar jonno shubhechha.', 'Endow Global Education-e swagotom.',
        'Apnar message peye bhalo laglo.', 'Shubhechha o swagotom.', 'Swagotom.',
        'Apnake swagotom.', 'Kivabe sohayota korte pari?', 'Swagotom.'
      ],
      salam: [
        'Wa-alaikum assalam!', 'Wa-alaikum salam!', 'Wa-alaikum assalam, swagotom.',
        'Wa-alaikum assalam! Apnar message peye bhalo laglo.', 'Wa-alaikum salam, welcome!',
        'Wa-alaikum assalam! Kivabe sohayota korte pari?', 'Wa-alaikum salam!', 'Waalaikum assalam! Swagotom.',
        'Wa-alaikum salam! Kivabe sahajjo korte pari?', 'Wa-alaikum assalam.'
      ],
      namaste: ['Namaste!', 'Namaskar!', 'Namaste, swagotom.', 'Namaskar! Apnar message peye bhalo laglo.', 'Namaste!', 'Namaskar, welcome.', 'Namaskar! Swagotom.', 'Namaste!', 'Namaste!', 'Namaste!'],
      shalom: ['Shalom!', 'Shalom, swagotom.', 'Shalom!', 'Shalom!', 'Shalom!', 'Shalom!', 'Shalom!', 'Shalom!', 'Shalom!', 'Shalom!'],
      shubho: ['Shubhechha!', 'Shubhechha, swagotom.', 'Shubho!', 'Shubho!', 'Shubho!', 'Shubho!', 'Shubho!', 'Shubho!', 'Shubho!', 'Shubho!'],
      adab: ['Adab!', 'Adab, swagotom.', 'Adab!', 'Adab!', 'Adab!', 'Adab!', 'Adab!', 'Adab!', 'Adab!', 'Adab!']
    }
  };

  function langOf(language) {
    const L = U.normalizeText(language);
    return L === 'bn' ? 'bn' : L === 'banglish' ? 'banglish' : 'en';
  }

  function detectStyle(text, language) {
    const raw = U.str(text);
    const s = U.normalizeText(raw);
    const style = {
      language: language || '',
      register: 'neutral',
      religious: null,
      greeted: false
    };
    // religious openings first — they win over formal/casual
    if (SALAM_RE.test(s) || BN_SALAM_RE.test(raw)) { style.religious = 'salam'; style.greeted = true; return style; }
    if (NAMASTE_RE.test(s) || BN_NAMASTE_RE.test(raw)) { style.religious = 'namaste'; style.greeted = true; return style; }
    if (SHALOM_RE.test(s)) { style.religious = 'shalom'; style.greeted = true; return style; }
    if (SHUBHO_RE.test(s) || BN_SHUBHO_RE.test(raw)) { style.religious = 'shubho'; style.greeted = true; return style; }
    if (ADAB_RE.test(s) || BN_ADAB_RE.test(raw)) { style.religious = 'adab'; style.greeted = true; return style; }
    if (/\b(hi|hello|hey|salam|assalam|good morning|good evening|good afternoon|namaskar)\b/.test(s)) style.greeted = true;
    // register
    if (FORMAL_RE.test(s) || /\bDear\b/.test(raw)) style.register = 'formal';
    else if (CASUAL_RE.test(s) || !/[A-Z]/.test(raw.charAt(0) || ' ')) style.register = 'casual';
    return style;
  }

  function pick(style, language, seed) {
    const L = langOf(language);
    const bank = GREETINGS[L];
    const st = style || {};
    const key = st.religious || st.register || 'neutral';
    const list = (bank[key] && bank[key].length ? bank[key] : bank.neutral);
    const h = parseInt(U.hash(String(seed || '') + '|' + key + '|' + L), 16);
    return list[(Number.isFinite(h) ? h : 0) % list.length];
  }

  EG.greeting = { GREETINGS, detectStyle, pick, langOf };

  if (typeof module !== 'undefined' && module.exports) module.exports = EG.greeting;
})(typeof globalThis !== 'undefined' ? globalThis : this);
