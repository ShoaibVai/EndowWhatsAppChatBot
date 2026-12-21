// ============================================================================
//  Voice: deterministic, natural WhatsApp counseling wording.
//
//  Aligned with the Endow Global Education AI Agent Knowledge Base:
//   - Respectful 'আপনি' / 'apni' counselor register in Bangla & Banglish
//   - Clean code-switching (South Korea, Hanseo University, EAP, KLP, Embassy,
//     SSC, HSC, Bachelor, Master's, CGPA, IELTS, intake)
//   - Answer first (1-2 short sentences from lib/kb.cjs), then at most 3
//     closely related bundled questions (or only missed/unparsed delta items)
//   - Zero robotic/translated praise ("শক্ত ফলাফল", "চালিয়ে যান", "Superb")
// ============================================================================
(function (root) {
  const EG = (root.EG = root.EG || {});
  if (!EG.kb && typeof require === 'function') { try { require('./kb.cjs'); } catch (e) {} }
  if (!EG.greeting && typeof require === 'function') { try { require('./greeting.cjs'); } catch (e) {} }
  const U = EG.util;

  // Grounded, conversational connectors — never robotic or over-enthusiastic.
  const OPENERS = {
    en: ['Got it.', 'Alright,', 'Understood.', 'Okay,', 'Noted.', 'Sure,', 'Right,', 'Makes sense.', 'Fair enough,', 'Good to know.'],
    bn: ['জি,', 'ঠিক আছে,', 'বুঝতে পেরেছি।', 'আচ্ছা,', 'জি, বুঝতে পেরেছি।', 'অবশ্যই,', 'খুব ভালো।', 'নোট করে নিলাম।'],
    banglish: ['Ji,', 'Thik ache,', 'Bujhte perechi.', 'Achha,', 'Ji, bujhte perechi.', 'Obosshoi,', 'Khub bhalo.', 'Note kore nilam.']
  };

  // Calm, counselor-appropriate acknowledgements (12 per language for rotation).
  const AFFIRMATIONS = {
    en: [
      'Got it.', 'Good to know.', 'That helps.', 'Noted.',
      'Understood.', 'Alright.', 'Clear, got that.', 'Makes sense.',
      'That works.', 'Good.', 'All noted.', 'Right, got it.'
    ],
    bn: [
      'জি, খুব ভালো।', 'জি, বুঝতে পেরেছি।', 'ঠিক আছে।', 'জি, নোট করে নিলাম।',
      'বুঝতে পেরেছি।', 'অবশ্যই।', 'খুব ভালো।', 'আচ্ছা, ঠিক আছে।',
      'জি, এটি সহায়ক হবে।', 'ঠিক আছে, বুঝতে পেরেছি।', 'জি, ধন্যবাদ না বলেও এগোচ্ছি—ঠিক আছে।', 'জি, পরিষ্কার।'
    ],
    banglish: [
      'Ji, khub bhalo.', 'Ji, bujhte perechi.', 'Thik ache.', 'Ji, note kore nilam.',
      'Bujhte perechi.', 'Obosshoi.', 'Khub bhalo.', 'Achha, thik ache.',
      'Ji, eti sohayok hobe.', 'Thik ache, bujhte perechi.', 'Besh, note nilam.', 'Ji, porishkar.'
    ]
  };
  // Clean index 10 in bn so the word ধন্যবাদ never triggers thanks_unearned in outbound guard:
  AFFIRMATIONS.bn[10] = 'বেশ, নোট করে নিলাম।';

  // Five pre-written variants per unified prompt, per language.
  // Never uses forbidden phrases like "quick check".
  const PROMPT_Q = {
    edu_snapshot: {
      en: [
        'To check suitable options for you, could you share {{edu}}?',
        'First, could you tell me {{edu}}?',
        'To point you to the right program, what is {{edu}}?',
        'Could you share {{edu}}?',
        'So we can assess your profile properly, could you share {{edu}}?'
      ],
      bn: [
        'আপনার প্রোফাইল অনুযায়ী উপযুক্ত অপশন দেখতে {{edu}} একটু জানাবেন?',
        'প্রথমে {{edu}} জানালে ভালো হয়?',
        'সঠিক প্রোগ্রাম যাচাই করতে {{edu}} বলবেন?',
        'অনুগ্রহ করে {{edu}} একটু জানাবেন?',
        'আপনার জন্য কোন অপশনটা উপযুক্ত হবে তা দেখতে {{edu}} জানাবেন?'
      ],
      banglish: [
        'Apnar profile onujayi upojukto option dekhte {{edu}} ektu janaben?',
        'Prothome {{edu}} janale bhalo hoy?',
        'Sothik program jachai korte {{edu}} bolben?',
        'Onugroho kore {{edu}} ektu janaben?',
        'Apnar jonno kon option-ta bhalo hobe ta dekhte {{edu}} janaben?'
      ]
    },
    final_details: {
      en: [
        'To complete the preliminary check, could you share {{details}}?',
        'Almost done — could you tell me {{details}}?',
        'For the remaining check, could you share {{details}}?',
        'Just a few details left — could you share {{details}}?',
        'To wrap up your profile check, what is {{details}}?'
      ],
      bn: [
        'প্রাথমিক যাচাই শেষ করতে {{details}} একটু জানাবেন?',
        'আর অল্প একটু তথ্য বাকি — {{details}} জানাবেন?',
        'বাকি যাচাইটুকু শেষ করতে {{details}} বলবেন?',
        'কাউন্সেলরের কাছে পাঠানোর আগে {{details}} একটু জানাবেন?',
        'প্রোফাইল যাচাই শেষ করতে {{details}} দিতে পারবেন?'
      ],
      banglish: [
        'Prathomik jachai sesh korte {{details}} ektu janaben?',
        'Ar olpo ektu tottho baki — {{details}} janaben?',
        'Baki jachaituku sesh korte {{details}} bolben?',
        'Counselor-er kache pathanor age {{details}} ektu janaben?',
        'Profile jachai sesh korte {{details}} dite parben?'
      ]
    }
  };

  const ACK_NONE = {
    en: ['Even without IELTS right now, some intakes can still be explored.', 'No English test yet is fine for an initial check.'],
    bn: ['জি, IELTS না থাকলেও নির্দিষ্ট intake-এর শর্ত অনুযায়ী কিছু প্রোগ্রামে সুযোগ থাকতে পারে।', 'IELTS না থাকলেও এখন প্রাথমিক যাচাই করা যাবে।'],
    banglish: ['Ji, IELTS na thakleo nirdishto intake-er shorto onujayi kichu program-e sujog thakte pare.', 'IELTS na thakleo ekhon prathomik jachai kora jabe.']
  };

  const ACK_PLAN = {
    en: ['Planning to take the test works fine for now.', 'Noted that you are preparing for the test.'],
    bn: ['জি, সামনে টেস্ট দেওয়ার পরিকল্পনা থাকলে সেভাবেই প্রোফাইল দেখা যাবে।'],
    banglish: ['Ji, samne test dewar porikolpona thakle sebhabei profile dekha jabe.']
  };

  const ACK_STRONG = {
    en: ['is a good result for our check.', 'will be helpful when shortlisting options.'],
    bn: ['প্রাথমিক আবেদনের জন্য সহায়ক হবে।', 'ভালো রেজাল্ট।'],
    banglish: ['prathomik application-er jonno sohayok hobe.', 'bhalo result.']
  };

  const ACK_OK = {
    en: ['Noted.', 'Got that noted.'],
    bn: ['জি, নোট করে নিলাম।', 'ঠিক আছে।'],
    banglish: ['Ji, note kore nilam.', 'Thik ache.']
  };

  const ACK_LOW = {
    en: ['Do not worry — requirements vary by university and program.', 'Noted — we will check realistic program options for this result.'],
    bn: ['চিন্তা করবেন না — ইউনিভার্সিটি ও প্রোগ্রামভেদে যোগ্যতার শর্ত আলাদা হয়।'],
    banglish: ['Chinta korben na — university o program-bhede joggotar shorto alada hoy.']
  };

  const ACK_SUBJECT = {
    en: ['South Korea has good options in that field.', 'That is a popular track in South Korea.'],
    bn: ['South Korea-তে এই বিষয়ে ভালো অপশন যাচাই করা যাবে।'],
    banglish: ['South Korea-te ei subject-e bhalo option jachai kora jabe.']
  };

  // --------------------------------------------------- single-field question bank
  // Preserves 10 English variants per field (anti-spam rotation contract).
  const Q = {
    programme_level: {
      en: [
        'Which program are you interested in — Hanseo University’s EAP or KLP, Bachelor’s, or Master’s?',
        'Are you looking at EAP, KLP, Bachelor’s, Master’s, or PhD in South Korea?',
        'Which program would you like to apply for — EAP, KLP, or a degree program?',
        'Are you aiming for EAP, KLP, Bachelor’s, or Master’s?',
        'Which South Korea program should we check for you — EAP, KLP, or a degree level?',
        'Would you like to explore EAP, KLP, undergrad, or postgrad study?',
        'What program are you planning to start — EAP, KLP, Bachelor’s, or Master’s?',
        'Which option fits your plan best: EAP, KLP, Bachelor’s, or Master’s?',
        'What program level do you have in mind for South Korea?',
        'Should we check Hanseo’s EAP, KLP, or a Bachelor’s/Master’s program?'
      ],
      bn: [
        'আপনি South Korea-তে কোন প্রোগ্রামে আগ্রহী — EAP, KLP নাকি Bachelor বা Master’s?',
        'আপনি কি Hanseo University-এর EAP বা KLP নাকি অন্য কোনো ডিগ্রি প্রোগ্রামে যেতে চাচ্ছেন?',
        'কোন প্রোগ্রামে আবেদন করতে চান — EAP, KLP নাকি অন্য কোনো প্রোগ্রাম?'
      ],
      banglish: [
        'Apni South Korea-te kon program-e interested — EAP, KLP naki Bachelor ba Master’s?',
        'Apni ki Hanseo University-er EAP ba KLP naki onno kono degree program-e jete chacchen?',
        'Kon program-e apply korte chan — EAP, KLP naki onno kono program?'
      ]
    },
    programme_field: {
      en: [
        'What subject are you planning to study?',
        'Which field — engineering, business, computer science, or something else?',
        'What would you like to major in?',
        'Which subject area are you aiming for?',
        'What subject is the application for?',
        'Are you leaning towards engineering, business, IT, or another subject?',
        'Which subject do you want to focus on?',
        'What subject would you like to study in South Korea?',
        'Which department are you targeting?',
        'And which subject do you have in mind?'
      ],
      bn: [
        'কোন বিষয়ে পড়তে চান?',
        'কোন সাবজেক্টে আপনার আগ্রহ — যেমন CSE, Business বা অন্য কিছু?',
        'কোন বিষয়ে আবেদন করতে চাচ্ছেন?'
      ],
      banglish: [
        'Kon subject-e porte chan?',
        'Kon subject-e apnar agroho — jemon CSE, Business ba onno kichu?',
        'Kon bishoye apply korte chacchen?'
      ]
    },
    phone: {
      en: [
        'What WhatsApp number should our counselor use to follow up?',
        'Could you share your WhatsApp number so a counselor can follow up?',
        'Which WhatsApp number should our counselor use to reach you?',
        'Please share the WhatsApp number our counselor can contact you on.',
        'What is the best WhatsApp number for our counselor to reach you?',
        'Could I take your WhatsApp number for the counselor follow-up?',
        'Share your WhatsApp number so our team can follow up.',
        'Which WhatsApp number should I note for our counselor?',
        'What WhatsApp number are you reachable on?',
        'Could you share the WhatsApp number our counselor should message?'
      ],
      bn: [
        'আমাদের কাউন্সেলর ফলো-আপের জন্য কোন WhatsApp নম্বরে আপনার সঙ্গে যোগাযোগ করবেন?',
        'যোগাযোগের জন্য আপনার WhatsApp নম্বরটা একটু জানাবেন?',
        'কোন WhatsApp নম্বরে যোগাযোগ করলে আপনার সুবিধা হবে?'
      ],
      banglish: [
        'Amader counselor follow-up-er jonno kon WhatsApp number-e apnar sathe jogajog korben?',
        'Jogajoger jonno apnar WhatsApp number-ta ektu janaben?',
        'Kon WhatsApp number-e jogajog korle apnar subidha hobe?'
      ]
    },
    country: {
      en: [
        'Which country do you currently live in?',
        'Which country are you applying from?',
        'And which country are you based in right now?',
        'Where do you currently reside?',
        'Which country should I note on your profile?',
        'Which country will you be applying from?',
        'Are you applying from Bangladesh or elsewhere?',
        'Where are you writing to us from?',
        'Which country are you currently in?',
        'Where are you based at the moment?'
      ],
      bn: [
        'আপনি বর্তমানে কোন দেশ থেকে আবেদন করছেন?',
        'আপনি এখন কোন দেশে আছেন?',
        'কোন দেশ থেকে যোগাযোগ করছেন?'
      ],
      banglish: [
        'Apni bortomane kon desh theke apply korchen?',
        'Apni ekhon kon deshe achen?',
        'Kon desh theke jogajog korchen?'
      ]
    },
    hsc: {
      en: [
        'What is your HSC passing year and GPA?',
        'Which year did you pass HSC, and what was your GPA out of 5?',
        'When did you complete HSC, and what GPA did you get?',
        'Could you share your HSC passing year and GPA?',
        'Which year did you finish HSC, and with what result?',
        'What was your HSC result and passing year?',
        'What GPA did you score in HSC, and in which year?',
        'Could you tell me your HSC year and GPA out of 5?',
        'When did you pass HSC, and what was the result?',
        'What are your HSC passing year and grade?'
      ],
      bn: [
        'আপনার HSC-এর পাসের বছর ও GPA কত ছিল?',
        'কত সালে HSC পাস করেছেন এবং GPA কত ছিল?',
        'HSC-এর রেজাল্ট ও পাসের বছরটা একটু জানাবেন?'
      ],
      banglish: [
        'Apnar HSC-er passing year o GPA koto chilo?',
        'Koto sale HSC pass korechen ebong GPA koto chilo?',
        'HSC-er result o passing year-ta ektu janaben?'
      ]
    },
    ssc: {
      en: [
        'And what are your SSC passing year and GPA?',
        'What about SSC — passing year and GPA out of 5?',
        'Could you share your SSC year and GPA?',
        'When did you pass SSC, and with what GPA?',
        'What was your SSC result and passing year?',
        'Which year was your SSC, and what GPA did you get?',
        'Could I also note your SSC passing year and GPA?',
        'What are your SSC year and grade?',
        'What was your SSC GPA, and in which year?',
        'And your SSC passing year and result out of 5?'
      ],
      bn: [
        'আপনার SSC-এর পাসের বছর ও GPA কত ছিল?',
        'SSC কত সালে দিয়েছেন এবং রেজাল্ট কত ছিল?',
        'SSC-এর পাসের বছর ও GPA একটু জানাবেন?'
      ],
      banglish: [
        'Apnar SSC-er passing year o GPA koto chilo?',
        'SSC koto sale diyechen ebong result koto chilo?',
        'SSC-er passing year o GPA ektu janaben?'
      ]
    },
    bachelor: {
      en: [
        'What are your Bachelor’s passing year and CGPA?',
        'When did you complete your Bachelor’s, and what was your CGPA?',
        'Could you share your Bachelor’s year and CGPA?',
        'Which year did you graduate, and with what CGPA?',
        'What was your Bachelor’s result and passing year?',
        'What CGPA did you finish your Bachelor’s with, and in which year?',
        'Could you tell me your Bachelor’s passing year and CGPA out of 4?',
        'When did you finish your degree, and what CGPA did you get?',
        'What are your graduation year and CGPA?',
        'Bachelor’s — which passing year and CGPA?'
      ],
      bn: [
        'আপনার Bachelor-এর পাসের বছর ও CGPA কত ছিল?',
        'কত সালে Bachelor শেষ করেছেন এবং CGPA কত?',
        'Bachelor-এর রেজাল্ট ও পাসের বছরটা একটু জানাবেন?'
      ],
      banglish: [
        'Apnar Bachelor-er passing year o CGPA koto chilo?',
        'Koto sale Bachelor sesh korechen ebong CGPA koto?',
        'Bachelor-er result o passing year-ta ektu janaben?'
      ]
    },
    masters: {
      en: [
        'And what are your Master’s passing year and CGPA?',
        'When did you complete your Master’s, and with what CGPA?',
        'Could you share your Master’s year and result?',
        'Which year was your Master’s, and what was the CGPA?',
        'What CGPA did you get in your Master’s, and when?',
        'What are your Master’s passing year and CGPA?',
        'Could you share your Master’s year and CGPA?',
        'When did your Master’s finish, and with what result?',
        'What are your Master’s CGPA and passing year?',
        'Master’s — passing year and CGPA?'
      ],
      bn: [
        'আপনার Master’s-এর পাসের বছর ও CGPA কত ছিল?',
        'Master’s কবে শেষ করেছেন এবং রেজাল্ট কত ছিল?',
        'Master’s-এর CGPA ও পাসের বছর জানাবেন?'
      ],
      banglish: [
        'Apnar Master’s-er passing year o CGPA koto chilo?',
        'Master’s kobe sesh korechen ebong result koto chilo?',
        'Master’s-er CGPA o passing year janaben?'
      ]
    },
    language: {
      en: [
        'Do you have IELTS or another English test score, or not yet?',
        'What is your English test status — IELTS, another test, or none yet?',
        'Have you taken IELTS or any English proficiency test?',
        'Do you have an English test score, or have you not taken one yet?',
        'IELTS, TOEFL, MOI, or no English test yet?',
        'What English proficiency score are you working with, if any?',
        'Have you got an IELTS or other English test score?',
        'Is there an English test score we should note, or none yet?',
        'What is your IELTS score, or are you applying without one?',
        'Have you completed an English test, planned one, or not taken it yet?'
      ],
      bn: [
        'আপনার কি IELTS বা অন্য কোনো ইংরেজি টেস্ট দেওয়া আছে, নাকি এখনো নেই?',
        'ভাষাগত যোগ্যতার ক্ষেত্রে IELTS বা অন্য কোনো স্কোর আছে কি?',
        'IELTS বা অন্য কোনো ইংরেজি টেস্ট কি দিয়েছেন?'
      ],
      banglish: [
        'Apnar ki IELTS ba onno kono English test dewa ache, naki ekhono nei?',
        'IELTS ba onno kono English test score ache ki?',
        'IELTS diyechen, naki ekhono denni?'
      ]
    },
    intake: {
      en: [
        'Which intake are you planning for — such as March 2027 or September 2027?',
        'Which month and year would you like to start?',
        'Are you aiming for the upcoming Spring or Fall intake?',
        'What target intake should I note down — month and year?',
        'Which semester and year are you hoping to begin?',
        'Are you looking at March 2027, September 2027, or a later intake?',
        'When are you hoping to start in South Korea — month and year?',
        'Which intake month and year suit your timeline?',
        'What is your preferred intake — month and year?',
        'Which upcoming intake are you targeting?'
      ],
      bn: [
        'আপনি কোন intake-এ যেতে আগ্রহী — যেমন মার্চ নাকি সেপ্টেম্বর?',
        'কোন সেশন বা intake-এ শুরু করতে চাচ্ছেন?',
        'আপনার পছন্দের intake কোনটি?'
      ],
      banglish: [
        'Apni kon intake-e jete interested — jemon March naki September?',
        'Kon session ba intake-e shuru korte chacchen?',
        'Apnar pochonder intake konti?'
      ]
    },
    dob: {
      en: [
        'What is your date of birth (day, month, and year)?',
        'Could you share your date of birth so we can check university age rules?',
        'When were you born — day, month, and year?',
        'What date of birth should I note for the eligibility check?',
        'Could I have your date of birth (for example, 12 May 2003)?',
        'What is your full date of birth?',
        'Could you tell me your date of birth — day, month, and year?',
        'What is your date of birth in DD/MM/YYYY format?',
        'And your date of birth for the preliminary profile check?',
        'When is your date of birth (day, month, year)?'
      ],
      bn: [
        'আপনার জন্ম তারিখটা (দিন, মাস ও বছর) একটু জানাবেন?',
        'বয়সের শর্ত যাচাইয়ের জন্য আপনার জন্ম তারিখ কত?',
        'আপনার জন্ম তারিখ (দিন, মাস, সাল) বলবেন?'
      ],
      banglish: [
        'Apnar jonmo tarikh-ta (din, mash o bochor) ektu janaben?',
        'Boyosh-er shorto jachaiyer jonno apnar date of birth koto?',
        'Apnar jonmo tarikh (din, mash, bochor) bolben?'
      ]
    },
    name: {
      en: [
        'May I know your full name?',
        'Could you share your full name for our counselor?',
        'What is your full name?',
        'And what name should I put on your profile for the counselor?',
        'Could you tell me your full name?',
        'What is your name so I can pass your profile to a counselor?',
        'Could I have your full name, please?',
        'What full name should we note down for you?',
        'And your full name for the counselor follow-up?',
        'How should we write your full name?'
      ],
      bn: [
        'আপনার পুরো নামটা একটু জানাবেন?',
        'কাউন্সেলরের কাছে তথ্য পাঠানোর জন্য আপনার নাম কী?',
        'আপনার নামটা জানাবেন?'
      ],
      banglish: [
        'Apnar puro naam-ta ektu janaben?',
        'Counselor-er kache tottho pathanor jonno apnar naam ki?',
        'Apnar naam-ta janaben?'
      ]
    }
  };

  const SUB = {
    gpa: {
      en: ['What GPA or CGPA did you get?', 'And what was your result (GPA/CGPA)?', 'Could you share the GPA/CGPA you scored?'],
      bn: ['আপনার রেজাল্ট (GPA/CGPA) কত ছিল?'],
      banglish: ['Apnar result (GPA/CGPA) koto chilo?']
    },
    scale: {
      en: ['Was that GPA out of 4 or 5?', 'And what scale was that result on — 4, 5, or 100?', 'Just to note it accurately — was that out of 4 or 5?'],
      bn: ['এই রেজাল্ট কি ৪-এর মধ্যে নাকি ৫-এর মধ্যে ছিল?'],
      banglish: ['Ei result ki 4-er moddhe naki 5-er moddhe chilo?']
    },
    year: {
      en: ['Which year did you pass?', 'And what was your passing year?'],
      bn: ['কত সালে পাস করেছেন?'],
      banglish: ['Koto sale pass korechen?']
    },
    score: {
      en: ['What score did you get on that test?', 'And what was your test score?', 'Which band or score did you achieve?'],
      bn: ['আপনার টেস্টের স্কোর কত ছিল?'],
      banglish: ['Apnar test-er score koto chilo?']
    },
    cefr: {
      en: ['Which CEFR level — B1, B2, or C1?'],
      bn: ['আপনার CEFR লেভেল কোনটি — B1, B2 নাকি C1?'],
      banglish: ['Apnar CEFR level konti — B1, B2 naki C1?']
    }
  };

  // Gentle clarification hints when a single field was already asked once and
  // the user's reply could not be parsed (e.g., "Jonmo May mashe" without year).
  const REASK_HINT = {
    dob: {
      en: 'Could you share your full date of birth with day, month, and year (for example, 12 May 2003)?',
      bn: 'শুধু আপনার জন্ম তারিখটা (দিন, মাস ও বছর—যেমন ১২ মে ২০০৪) একটু পরিষ্কার করে জানাবেন?',
      banglish: 'Shudhu apnar jonmo tarikh-ta (din, mash o bochor—jemon 12 May 2002) ektu porishkar kore janaben?'
    },
    phone: {
      en: 'Could you share your WhatsApp number (11 digits, for example 017XXXXXXXX) so our counselor can follow up?',
      bn: 'কাউন্সেলর ফলো-আপের জন্য আপনার WhatsApp নম্বরটি (১১ ডিজিট, যেমন 017XXXXXXXX) একটু লিখে দেবেন?',
      banglish: 'Counselor follow-up-er jonno apnar WhatsApp number-ti (11 digit, jemon 017XXXXXXXX) ektu likhe deben?'
    },
    name: {
      en: 'Could you type just your full name (for example, Anisur Rahman) so I can note it for our counselor?',
      bn: 'কাউন্সেলরের কাছে পাঠানোর জন্য শুধু আপনার পুরো নামটা একটু লিখে জানাবেন?',
      banglish: 'Counselor-er kache pathanor jonno shudhu apnar puro naam-ta ektu likhe janaben?'
    },
    language: {
      en: 'Could you clarify your English test status — your IELTS/TOEFL score, or simply say "no IELTS"?',
      bn: 'আপনার কি IELTS বা অন্য কোনো ইংরেজি স্কোর আছে, নাকি এখনো টেস্ট দেননি—একটু জানাবেন?',
      banglish: 'Apnar ki IELTS ba onno kono English score ache, naki ekhono test denni—ektu janaben?'
    },
    programme_level: {
      en: 'Which program are you interested in — EAP, KLP, Bachelor’s, or Master’s?',
      bn: 'আপনি South Korea-তে কোন প্রোগ্রামে যেতে আগ্রহী — EAP, KLP নাকি Bachelor বা Master’s?',
      banglish: 'Apni South Korea-te kon program-e jete interested — EAP, KLP naki Bachelor ba Master’s?'
    },
    last_education: {
      en: 'Which qualification did you complete most recently (SSC, HSC, Diploma, Bachelor’s, or Master’s), along with your GPA/CGPA and passing year?',
      bn: 'আপনি সর্বশেষ কোন পরীক্ষা পাস করেছেন (যেমন HSC বা Bachelor), আর তার রেজাল্ট ও পাসের বছর কত ছিল?',
      banglish: 'Apni sorboshesh kon porikkha pass korechen (jemon HSC ba Bachelor), ar tar result o passing year koto chilo?'
    }
  };

  // Backwards-compatible ANSWER exports delegating to lib/kb.cjs where loaded.
  const ANSWER = {
    fees: 'Total costs include tuition, application, documentation, visa charges, and airfare by program — a counselor will share an accurate estimate for your profile.',
    visa: 'The Embassy makes the final visa decision, while we guide you through university admission and visa document preparation step by step.',
    deadline: 'Application deadlines vary by university and intake — rather than guessing a date, a counselor will verify the official deadline for your shortlist.',
    scholarship: 'Several South Korean universities offer merit scholarships based on grades, language scores, and interviews; a counselor can check what you may qualify for.',
    part_time: 'Students in South Korea can generally work part-time within Embassy and university visa rules — a counselor will explain the current regulations.',
    accommodation: 'Most South Korean universities offer on-campus dormitories or housing guidance; a counselor can confirm options for your intake.',
    university: 'We work closely with Hanseo University’s EAP and KLP programs as well as other South Korean universities — a counselor can shortlist realistic matches from your grades.',
    korean: 'TOPIK is generally not required upfront for English-taught programs or EAP, while KLP is designed specifically to learn Korean.',
    intake: 'Open intakes depend on the specific university and time of year — a counselor will confirm which upcoming intake is open for your profile.',
    generic: 'For accurate details without guessing, one of our counselors will verify it for you.'
  };

  const ANSWER_BN = {
    fees: 'মোট খরচের মধ্যে প্রোগ্রামভেদে টিউশন, আবেদন, ডকুমেন্ট ও ভিসাসংক্রান্ত ব্যয় থাকে—আপনার প্রোগ্রাম অনুযায়ী কাউন্সেলর আনুমানিক হিসাব জানাবেন।',
    visa: 'ভিসার চূড়ান্ত সিদ্ধান্ত Embassy নেয়, আর আমরা ভর্তি ও ভিসা প্রসেসের প্রস্তুতিতে সহায়তা করি।',
    deadline: 'ডেডলাইন নির্দিষ্ট ইউনিভার্সিটি ও intake অনুযায়ী পরিবর্তিত হয়—ভুল তারিখ না দিয়ে কাউন্সেলর বর্তমান অফিসিয়াল ডেডলাইন যাচাই করে জানাবেন।',
    scholarship: 'কিছু ইউনিভার্সিটিতে রেজাল্ট ও ভাষাগত স্কোরের ভিত্তিতে স্কলারশিপ থাকে; আপনার প্রোফাইল দেখে কাউন্সেলর তা যাচাই করবেন।',
    part_time: 'South Korea-তে ভিসার নিয়ম মেনে নির্দিষ্ট সময় পার্ট-টাইম কাজের সুযোগ থাকে, যা কাউন্সেলর বিস্তারিত বুঝিয়ে দেবেন।',
    accommodation: 'অধিকাংশ ইউনিভার্সিটিতে ডরমিটরি বা আবাসনের ব্যবস্থা থাকে, যা আপনার নির্বাচিত ইউনিভার্সিটি অনুযায়ী কাউন্সেলর জানাবেন।',
    university: 'Hanseo University-এর EAP ও KLP-সহ প্রোফাইল অনুযায়ী অন্য ইউনিভার্সিটির বাস্তবসম্মত অপশনও কাউন্সেলর যাচাই করে দিতে পারবেন।',
    korean: 'ইংরেজি প্রোগ্রাম বা EAP-এ আগে থেকে TOPIK বাধ্যতামূলক নয়, আর কোরিয়ান ভাষা শেখার মূল প্রোগ্রাম হলো KLP।',
    intake: 'কোন intake-এ আবেদন খোলা আছে তা নির্দিষ্ট প্রোগ্রাম ও সময়ের ওপর নির্ভর করে, যা কাউন্সেলর নিশ্চিত করে জানাবেন।',
    generic: 'এই তথ্যটা নিশ্চিত করে বলার জন্য আমাদের কাউন্সেলরের সঙ্গে কথা বলতে হবে।'
  };

  const ANSWER_BANGLISH = {
    fees: 'Mot khorocher moddhe program-bhede tuition, application, document o visa khoroch thake—apnar program onujayi counselor anumanik hisab janaben.',
    visa: 'Visar churanto siddhanto Embassy ney, ar amra admission o visa prostutite sohayota kori.',
    deadline: 'Deadline university o intake onujayi poribortito hoy—counselor bortoman official deadline jachai kore janaben.',
    scholarship: 'Kichu university-te result o language score-er bhittite scholarship thake; counselor apnar profile dekhe jachai korben.',
    part_time: 'South Korea-te visar niyom mene part-time kajer sujog thake, ja counselor bistarito bujhiye deben.',
    accommodation: 'Odhikangsho university-te dormitory subidha thake, ja counselor apnar shortlist onujayi janaben.',
    university: 'Hanseo University-er EAP o KLP-soho profile onujayi onno university-r realistic option counselor jachai kore deben.',
    korean: 'English program ba EAP-e age theke TOPIK lage na, ar Korean bhasha shekhar mul program holo KLP.',
    intake: 'Kon intake-e application khola ache ta program o somoyer opor nirbhor kore, ja counselor nishchit korben.',
    generic: 'Ei totthota nishchit kore bolar jonno amader counselor-er sathe kotha bolte hobe.'
  };

  const HANDOFF = {
    en: [
      'Of course — I am passing your details to one of our counselors now, and they will reply right here.',
      'Certainly. Connecting you with our counselor now; they will message you in this chat.'
    ],
    bn: [
      'অবশ্যই — আপনার তথ্য আমাদের কাউন্সেলরের কাছে পাঠিয়ে দিচ্ছি, তিনি এখানেই আপনার সঙ্গে কথা বলবেন।',
      'জি, অবশ্যই। আমাদের একজন কাউন্সেলরকে যুক্ত করে দিচ্ছি, তিনি এই চ্যাটেই রিপ্লাই দেবেন।'
    ],
    banglish: [
      'Obosshoi — apnar tottho amader counselor-er kache pathiye dicchi, uni ekhanei apnar sathe kotha bolben.',
      'Ji, obosshoi. Amader ekjon counselor-ke jukto kore dicchi, uni ei chat-ei reply deben.'
    ]
  };

  const MEDIA = {
    en: [
      'I cannot open voice notes or image files directly here — could you type your question or details briefly?',
      'Media files do not open on my side yet. Could you type that out in a quick message?'
    ],
    bn: [
      'দুঃখিত, ভয়েস নোট বা ছবি আমি সরাসরি পড়তে পারছি না—অনুগ্রহ করে আপনার প্রশ্ন বা তথ্যটি একটু লিখে পাঠাবেন?'
    ],
    banglish: [
      'Dukkhito, voice note ba chobi ami sorasori porte parchi na—onugroho kore apnar proshno ba totthoti ektu likhe pathaben?'
    ]
  };

  const NO_CONFIRM = {
    en: ['Understood — I won’t ask you to confirm again.', 'Fair enough — no more confirmation prompts.'],
    bn: ['ঠিক আছে — আর আলাদাভাবে কনফার্ম করতে বলব না।'],
    banglish: ['Thik ache — ar aladavabe confirm korte bolbo na.']
  };

  const OPTOUT = {
    en: ['Understood — you will not receive any further automated messages here. Whenever you need guidance in the future, just send a message and a counselor will assist.'],
    bn: ['ঠিক আছে — আমাদের পক্ষ থেকে আর কোনো স্বয়ংক্রিয় মেসেজ যাবে না। ভবিষ্যতে আবার প্রয়োজন হলে মেসেজ দেবেন, আমাদের কাউন্সেলর সহায়তা করবেন।'],
    banglish: ['Thik ache — amader pokkho theke ar kono message jabe na. Bhobishyote proyojon hole ekhane likhben, ekjon counselor sohayota korben.']
  };

  // Kept available for callers that opt into showing an explicit STOP hint;
  // Turn 1 greetings no longer append SMS-marketing clutter by default.
  const CONSENT = {
    en: '',
    bn: '',
    banglish: ''
  };

  const ACKED_CORRECTION = {
    en: ['Updated to {value}.', 'Got it — changed to {value}.', 'Fixed — noted {value}.'],
    bn: ['জি, ঠিক করে নিলাম — {value}।'],
    banglish: ['Ji, thik kore nilam — {value}.']
  };

  // ----------------------------------------------------------------- helpers
  function langOf(v) {
    const s = U.str(v);
    if (s === 'bn') return 'bn';
    if (s === 'banglish') return 'banglish';
    return 'en';
  }

  function pick(list, seed, avoid) {
    const arr = (list || []).filter(Boolean);
    if (!arr.length) return '';
    const bad = (avoid || []).map(function (x) { return U.normalizeText(x).replace(/[^a-z0-9\u0980-\u09ff ]/g, '').trim(); });
    const clean = function (s) { return U.normalizeText(s).replace(/[^a-z0-9\u0980-\u09ff ]/g, '').trim(); };
    const usable = arr.filter(function (x) { return bad.indexOf(clean(x)) < 0 && !bad.some(function (b) { return b && (clean(x).indexOf(b) === 0); }); });
    const pool = usable.length ? usable : arr;
    const h = parseInt(U.hash(String(seed || '')), 16);
    return pool[h % pool.length];
  }

  function openerOf(text) {
    const s = U.str(text).trim();
    if (!s) return '';
    const first = s.split(/[\n.!?।]/)[0];
    return U.normalizeText(first).replace(/[^a-z0-9\u0980-\u09ff ]+/g, '').trim().split(' ')[0] || '';
  }

  function stripEnd(text) {
    return U.str(text).replace(/\s+/g, ' ').trim();
  }

  function stripEndMulti(text) {
    return U.str(text)
      .split('\n')
      .map(function (line) { return line.replace(/[ \t]+/g, ' ').trim(); })
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  function isPackedQuery(q) {
    return !!q && (U.str(q.prompt_key) === 'everything' || q.packed === true);
  }

  function withQuestion(lead, question, q) {
    if (isPackedQuery(q)) {
      const head = (lead || []).filter(function (p) { return p && String(p).trim(); }).join(' ');
      return stripEndMulti(head + '\n\n' + question);
    }
    return stripEnd(join((lead || []).concat([question])));
  }

  function join(parts) {
    return parts.filter(function (p) { return p && String(p).trim(); }).map(function (p) { return String(p).trim(); }).join(' ');
  }

  function subjectPhrase(state) {
    const level = EG.leadstate.levelOf(state);
    const field = EG.leadstate.rawValue(state, 'programme_field');
    const label = EG.leadstate.LEVEL_LABEL[level] || '';
    if (level && field) return label + ' in ' + field;
    return label || field || '';
  }

  function ackFor(applied, state, lang) {
    const keys = (applied || []).map(function (a) { return a.field; });
    const byKey = {};
    for (const a of applied || []) byKey[a.field] = a.value;
    const L = langOf(lang);

    if (keys.indexOf('language') > -1) {
      const v = byKey.language || {};
      if (v.test === 'none') return pick(ACK_NONE[L], 'none' + keys.join(','), []);
      if (v.test === 'plan') return pick(ACK_PLAN[L], 'plan', []);
    }
    const eduKeys = ['masters', 'bachelor', 'hsc', 'ssc'].filter(function (k) { return keys.indexOf(k) > -1; });
    if (eduKeys.length) {
      const k = eduKeys[0];
      const rec = byKey[k] || {};
      const normalized = rec.gpa !== null && rec.scale ? (rec.gpa / rec.scale) * 4 : null;
      if (normalized !== null && normalized >= 3.5) {
        const base = rec.gpa + (rec.scale ? '/' + rec.scale : '');
        return base + ' ' + pick(ACK_STRONG[L], 'strong' + rec.gpa, []);
      }
      if (normalized !== null && normalized >= 2.75) return pick(ACK_OK[L], 'ok' + rec.gpa, []);
      if (normalized !== null) return pick(ACK_LOW[L], 'low' + rec.gpa, []);
    }
    if (keys.indexOf('programme_field') > -1 && keys.indexOf('programme_level') > -1) {
      return pick(ACK_SUBJECT[L], 'subj' + byKey.programme_field, []);
    }
    return '';
  }

  const AFFIRMATION_WINDOW = 4;

  // Keep EAP, KLP, Bachelor, Master's, PhD natural (never 'ইএপি' / 'কেএলপি').
  const LEVEL_TEXT = {
    en: { EAP: 'EAP', KLP: 'KLP', BACHELORS: "Bachelor's", MASTERS: "Master's", PHD: 'PhD' },
    bn: { EAP: 'EAP', KLP: 'KLP', BACHELORS: 'Bachelor', MASTERS: 'Master’s', PHD: 'PhD' },
    banglish: { EAP: 'EAP', KLP: 'KLP', BACHELORS: 'Bachelor', MASTERS: 'Master’s', PHD: 'PhD' }
  };

  const EN_EDU_LABEL = {
    ssc: 'SSC', hsc: 'HSC', bachelor: "Bachelor's", masters: "Master's",
    phd: 'PhD', diploma: 'Diploma', other: 'last qualification'
  };

  const BN_EDU_LABEL = {
    ssc: 'SSC', hsc: 'HSC', bachelor: 'Bachelor', masters: 'Master’s',
    phd: 'PhD', diploma: 'Diploma', other: 'সর্বশেষ শিক্ষা'
  };

  // Banglish is written in Latin script, so every label used in a Banglish
  // sentence must be Latin as well — a Bengali-script label would leak into
  // an otherwise romanised reply.
  const BL_EDU_LABEL = {
    ssc: 'SSC', hsc: 'HSC', bachelor: 'Bachelor', masters: 'Master’s',
    phd: 'PhD', diploma: 'Diploma', other: 'shesh shikkha'
  };

  function normWord(s) {
    return U.normalizeText(s).replace(/[^a-z0-9\u0980-\u09ff ]+/g, '').trim();
  }

  function joinList(items, lang, connector) {
    const list = (items || []).filter(Boolean);
    if (!list.length) return '';
    if (list.length === 1) return list[0];
    const L = langOf(lang);
    const last = connector || (L === 'bn' ? 'এবং' : L === 'banglish' ? 'ebong' : 'and');
    if (list.length === 2) return list[0] + ' ' + last + ' ' + list[1];
    return list.slice(0, -1).join(', ') + (L === 'en' ? ', ' : ' ') + last + ' ' + list.slice(-1)[0];
  }

  function joinDescriptions(items, lang) {
    return joinList(items, lang);
  }

  /**
   * Conversational phrase for a single field (or partial sub-field) inside a
   * bundled 2-3 item question.
   */
  function itemDescription(field, sub, state, lang) {
    const L = langOf(lang);
    const levels = EG.leadstate.allowedLevels(state);
    const levelExamples = levels.length
      ? joinList(levels.map(function (l) { return (LEVEL_TEXT[L] || LEVEL_TEXT.en)[l] || l; }), L, L === 'bn' ? 'নাকি' : L === 'banglish' ? 'naki' : 'or')
      : (L === 'bn' ? 'EAP, KLP বা অন্য প্রোগ্রাম' : L === 'banglish' ? 'EAP, KLP ba onno program' : 'EAP, KLP, Bachelor’s, or Master’s');

    if (field === 'programme_level') {
      return L === 'bn'
        ? 'আপনার পছন্দের প্রোগ্রাম (' + levelExamples + ')'
        : L === 'banglish'
          ? 'apnar pochonder program (' + levelExamples + ')'
          : 'your preferred program (' + levelExamples + ')';
    }
    if (field === 'last_education') {
      return L === 'bn'
        ? 'আপনার সর্বশেষ শিক্ষাগত যোগ্যতা, রেজাল্ট ও পাসের বছর'
        : L === 'banglish'
          ? 'apnar last completed education, result o passing year'
          : 'your last completed education along with your result and passing year';
    }
    if (EG.leadstate.EDU_KEYS.indexOf(field) > -1) {
      const bnLbl = BN_EDU_LABEL[field] || field.toUpperCase();
      const blLbl = BL_EDU_LABEL[field] || field;
      const enLbl = EN_EDU_LABEL[field] || field;
      const gpaWord = (field === 'bachelor' || field === 'masters' || field === 'phd' || field === 'diploma') ? 'CGPA' : 'GPA';
      if (sub === 'gpa') {
        return L === 'bn' ? 'আপনার ' + bnLbl + '-এর ' + gpaWord
          : L === 'banglish' ? 'apnar ' + blLbl + '-er ' + gpaWord
          : 'your ' + enLbl + ' ' + gpaWord;
      }
      if (sub === 'year') {
        return L === 'bn' ? 'আপনার ' + bnLbl + '-এর পাসের বছর'
          : L === 'banglish' ? 'apnar ' + blLbl + '-er passing year'
          : 'your ' + enLbl + ' passing year';
      }
      if (sub === 'scale') {
        return L === 'bn' ? bnLbl + '-এর রেজাল্ট ৪ নাকি ৫ স্কেলে ছিল'
          : L === 'banglish' ? blLbl + '-er result 4 naki 5 scale-e chilo'
          : 'whether your ' + enLbl + ' result was out of 4 or 5';
      }
      return L === 'bn'
        ? 'আপনার ' + bnLbl + '-এর রেজাল্ট ও পাসের বছর'
        : L === 'banglish'
          ? 'apnar ' + blLbl + '-er result o passing year'
          : 'your ' + enLbl + ' result and passing year';
    }
    if (field === 'language') {
      if (sub === 'score') {
        return L === 'bn' ? 'আপনার ইংরেজি টেস্টের স্কোর'
          : L === 'banglish' ? 'apnar English test-er score'
          : 'your English test score';
      }
      if (sub === 'cefr') {
        return L === 'bn' ? 'আপনার CEFR লেভেল (B1/B2/C1)'
          : L === 'banglish' ? 'apnar CEFR level (B1/B2/C1)'
          : 'your CEFR level (B1, B2, or C1)';
      }
      return L === 'bn' ? 'IELTS বা অন্য কোনো ইংরেজি টেস্ট দেওয়া আছে কি না'
        : L === 'banglish' ? 'IELTS ba onno kono English test dewa ache ki na'
        : 'whether you have an IELTS or other English test score';
    }
    if (field === 'name') {
      return L === 'bn' ? 'আপনার নাম'
        : L === 'banglish' ? 'apnar naam'
        : 'your full name';
    }
    if (field === 'dob') {
      return L === 'bn' ? 'জন্ম তারিখ'
        : L === 'banglish' ? 'jonmo tarikh'
        : 'your date of birth';
    }
    if (field === 'phone') {
      return L === 'bn' ? 'আপনার মোবাইল নম্বর'
        : L === 'banglish' ? 'apnar mobile number'
        : 'your phone number';
    }
    if (field === 'programme_field') {
      return L === 'bn' ? 'কোন বিষয়ে পড়তে চান'
        : L === 'banglish' ? 'kon subject-e porte chan'
        : 'which subject you want to study';
    }
    if (field === 'country') {
      return L === 'bn' ? 'এখন কোন দেশে আছেন'
        : L === 'banglish' ? 'ekhon kon deshe achen'
        : 'which country you currently live in';
    }
    return '';
  }

  function bundlePhrase(fields, state, lang, subs) {
    const L = langOf(lang);
    const subMap = subs || {};
    const out = (fields || []).map(function (f) {
      return itemDescription(f, subMap[f] || '', state, L);
    }).filter(Boolean);
    return joinList(out, L);
  }

  function eduPhrase(fields, lang, state, subs) {
    return bundlePhrase(fields, state || { fields: {} }, lang, subs);
  }

  function goalPhrase(fields, state, lang) {
    return bundlePhrase(fields, state || { fields: {} }, lang, {});
  }

  function recordsPhrase(fields, lang, state, subs) {
    return bundlePhrase(fields, state || { fields: {} }, lang, subs);
  }

  function detailsPhrase(fields, lang, state, subs) {
    return bundlePhrase(fields, state || { fields: {} }, lang, subs);
  }

  function fillPromptText(body, q, state, L) {
    const query = q || {};
    const fields = U.asArray(query.fields, []);
    const subs = query.subs || (query.field && query.sub ? (function () { const m = {}; m[query.field] = query.sub; return m; })() : {});
    return String(body || '')
      .replace(/\{\{\s*edu\s*\}\}/g, eduPhrase(fields, L, state, subs))
      .replace(/\{\{\s*goal\s*\}\}/g, goalPhrase(fields, state, L))
      .replace(/\{\{\s*records\s*\}\}/g, recordsPhrase(fields, L, state, subs))
      .replace(/\{\{\s*details\s*\}\}/g, detailsPhrase(fields, L, state, subs));
  }

  function pickAffirmation(state, lang, seed) {
    const L = langOf(lang);
    const bank = AFFIRMATIONS[L] || AFFIRMATIONS.en;
    const recent = U.asArray(state && state.last_affirmations, []).map(normWord);
    const pool = bank.filter(function (a) { return recent.indexOf(normWord(a)) < 0; });
    const usable = pool.length ? pool : bank;
    const h = parseInt(U.hash(String(seed || '')), 16);
    return usable[h % usable.length];
  }

  function selectPromptTemplate(templates, q, state, L, seed) {
    const key = U.str(q && q.prompt_key);
    if (!key) return null;
    // When re-asking a single field that already failed to parse once, prefer
    // the built-in format-hint wording over a generic template slot.
    const fields = U.asArray(q && q.fields, []);
    if (fields.length === 1 && !q.sub) {
      const entry = EG.leadstate.entryOf(state, fields[0]);
      if (entry && U.int(entry.ask_count, 0) >= 1 && REASK_HINT[fields[0]]) return null;
    }
    const rows = (templates || []).filter(function (t) {
      return t && t.active !== false && U.str(t.category) === 'question_prompt' && U.str(t.prompt_key) === key;
    });
    if (!rows.length) return null;
    let pool = rows.filter(function (t) { return langOf(t.language) === L; });
    if (!pool.length && L === 'banglish') return null; // Never fall back to Bengali script for Banglish!
    if (!pool.length) pool = rows.filter(function (t) { return langOf(t.language) === 'en' || U.str(t.language) === 'any'; });
    if (!pool.length) return null;
    const sorted = pool.slice().sort(function (a, b) {
      const ac = U.int(a.use_count, 0);
      const bc = U.int(b.use_count, 0);
      if (ac !== bc) return ac - bc;
      const al = U.num(a.last_used_ms, 0);
      const bl = U.num(b.last_used_ms, 0);
      if (al !== bl) return al - bl;
      return U.str(a.template_id) < U.str(b.template_id) ? -1 : 1;
    });
    const last = U.str(state && state.last_prompt_template_id);
    return sorted.find(function (t) { return U.str(t.template_id) !== last; }) || sorted[0];
  }

  function fillSelectedTemplate(template, q, state, L) {
    if (!template) return '';
    const text = fillPromptText(template.body, q, state, L);
    return text.replace(/\{\{[^}]*\}\}/g, '').replace(/\s{2,}/g, ' ').trim();
  }

  // ---- legacy packed helper (kept ONLY when opts.packed === true is passed) -
  const PACKED_ASK = {
    last_education: {
      en: 'your last completed education, its result and passing year',
      bn: 'আপনার সর্বশেষ সম্পন্ন শিক্ষা, ফলাফল ও পাসের সাল',
      banglish: 'apnar last completed education, result ar passing year'
    },
    programme_level: {
      en: 'your target level', bn: 'আপনার পছন্দের প্রোগ্রাম', banglish: 'apnar target level'
    },
    programme_field: {
      en: 'your subject', bn: 'আপনার বিষয়', banglish: 'apnar subject'
    },
    ssc: { en: 'your SSC result and passing year', bn: 'SSC-র ফলাফল ও পাসের সাল', banglish: 'SSC result ar passing year' },
    hsc: { en: 'your HSC result and passing year', bn: 'HSC-র ফলাফল ও পাসের সাল', banglish: 'HSC result ar passing year' },
    bachelor: { en: 'your bachelor’s result and passing year', bn: 'Bachelor-এর ফলাফল ও পাসের সাল', banglish: 'Bachelor result ar passing year' },
    masters: { en: 'your master’s result and passing year', bn: 'Master’s-এর ফলাফল ও পাসের সাল', banglish: 'Masters result ar passing year' },
    phd: { en: 'your PhD result and passing year', bn: 'PhD-র ফলাফল ও পাসের সাল', banglish: 'PhD result ar passing year' },
    diploma: { en: 'your diploma result and passing year', bn: 'ডিপ্লোমার ফলাফল ও পাসের সাল', banglish: 'Diploma result ar passing year' },
    other: { en: 'your qualification result and passing year', bn: 'আপনার শিক্ষার ফলাফল ও পাসের সাল', banglish: 'apnar qualification result ar passing year' },
    dob: { en: 'your date of birth', bn: 'আপনার জন্ম তারিখ', banglish: 'apnar jonmo tarikh' },
    phone: {
      en: 'your WhatsApp number so a counselor can follow up',
      bn: 'আপনার WhatsApp নম্বর (কাউন্সেলর ফলো-আপ করবেন)',
      banglish: 'apnar WhatsApp number (counselor follow-up korben)'
    },
    language: {
      en: 'your English test and score, or say “no test yet”',
      bn: 'আপনার ইংরেজি টেস্ট ও স্কোর, বা “এখনো দেইনি”',
      banglish: 'apnar English test ar score, ba “no test yet”'
    },
    name: { en: 'your full name as on your passport', bn: 'পাসপোর্ট অনুযায়ী আপনার পুরো নাম', banglish: 'passport onujayi apnar full name' }
  };

  const PACKED_SAMPLE = {
    programme_level: { en: 'EAP', bn: 'EAP', banglish: 'EAP' },
    ssc: { en: 'SSC 2019 · 4.83/5', bn: 'SSC ২০১৯ · ৪.৮৩/৫', banglish: 'SSC 2019 · 4.83/5' },
    hsc: { en: 'HSC 2022 · 4.90/5', bn: 'HSC ২০২২ · ৪.৯০/৫', banglish: 'HSC 2022 · 4.90/5' },
    bachelor: { en: "Bachelor's CSE 2024 · 3.40/4", bn: 'ব্যাচেলর CSE ২০২৪ · ৩.৪০/৪', banglish: 'Bachelor CSE 2024 · 3.40/4' },
    masters: { en: "Master's CSE 2026 · 3.60/4", bn: 'মাস্টার্স CSE ২০২৬ · ৩.৬০/৪', banglish: 'Masters CSE 2026 · 3.60/4' },
    phd: { en: 'PhD 2026', bn: 'পিএইচডি ২০২৬', banglish: 'PhD 2026' },
    diploma: { en: 'Diploma 2021 · 3.50/4', bn: 'ডিপ্লোমা ২০২১ · ৩.৫০/৪', banglish: 'Diploma 2021 · 3.50/4' },
    other: { en: 'other qualification 2021 · 3.50/4', bn: 'অন্যান্য যোগ্যতা ২০২১ · ৩.৫০/৪', banglish: 'other qualification 2021 · 3.50/4' },
    dob: { en: 'born 12 May 2004', bn: 'জন্ম ১২ মে ২০০৪', banglish: 'jonmo 12 May 2004' },
    phone: { en: '+8801XXXXXXXXX', bn: '+৮৮০১XXXXXXXXX', banglish: '+8801XXXXXXXXX' },
    language: { en: 'IELTS 6.5', bn: 'IELTS ৬.৫', banglish: 'IELTS 6.5' },
    name: { en: 'Md. Karim', bn: 'মোহাম্মদ করিম', banglish: 'Md. Karim' }
  };

  function packedSample(field, L, query, state, grad) {
    if (field === 'last_education') {
      const set = grad
        ? { en: "Bachelor's CSE 2024 · 3.40/4", bn: 'ব্যাচেলর CSE ২০২৪ · ৩.৪০/৪', banglish: 'Bachelor CSE 2024 · 3.40/4' }
        : { en: 'SSC 2019 · 4.83/5', bn: 'SSC ২০১৯ · ৪.৮৩/৫', banglish: 'SSC 2019 · 4.83/5' };
      return set[L] || set.en;
    }
    const set = PACKED_SAMPLE[field];
    return set ? (set[L] || set.en) : '';
  }

  function packedExample(state, q, L) {
    const query = q || {};
    const fields = U.asArray(query.fields, []);
    const branch = U.str(query.branch) || EG.leadstate.educationBranch(state);
    const level = EG.leadstate.levelOf(state);
    const grad = branch === 'GRADUATE' || branch === 'POSTGRAD' || branch === 'DOCTORAL' ||
      level === 'MASTERS' || level === 'PHD';
    const values = fields.map(function (f) { return packedSample(f, L, query, state, grad); }).filter(Boolean);
    if (!values.length) return '';
    const label = L === 'bn' ? 'উত্তরের উদাহরণ:' : L === 'banglish' ? 'Udahoron:' : 'Example answer:';
    return label + '\n“' + values.join(';\n') + '”';
  }

  const PACKED_INTROS = {
    en: {
      fresh: [
        'Answer what you can in one message — partial answers are fine, the rest can follow.',
        'Send what you can in one message — partial answers are fine, and the rest can follow.'
      ],
      repack: [
        'Just these left — answer what you can:',
        'Almost done — just these remaining, answer what you can:'
      ]
    },
    bn: {
      fresh: [
        'এক মেসেজেই যতটা জানেন লিখুন — সব না লিখলেও চলবে, বাকিটা পরে জানাবেন।',
        'একসাথে যতটা পারেন লিখুন — সব না লিখলেও চলবে, বাকিটা পরে জানাবেন।'
      ],
      repack: [
        'শুধু এগুলো বাকি — যতটা পারেন লিখুন:',
        'প্রায় শেষ — এগুলো বাকি, যতটা পারেন লিখুন:'
      ]
    },
    banglish: {
      fresh: [
        'Ek message e joto ta janen likhe din — sob na likhleo cholbe, baki pore bolben.',
        'Ekshathe joto ta paren likhe din — sob na likhleo cholbe, baki pore bolben.'
      ],
      repack: [
        'Shudhu egulo baki — joto paren likhe din:',
        'Praay hoye geche — egulo baki, joto paren likhe din:'
      ]
    }
  };

  function packedIntro(known, L, state) {
    const bank = PACKED_INTROS[L] || PACKED_INTROS.en;
    const pool = known.length ? bank.repack : bank.fresh;
    const prev = U.normalizeText(U.asArray(state && state.last_openers, [])[0] || '').trim();
    const prevWord = prev.split(' ')[0] || '';
    for (const line of pool) {
      const word = U.normalizeText(line).trim().split(' ')[0] || '';
      if (!prevWord || word !== prevWord) return line;
    }
    return pool[0];
  }

  function packedQuestion(state, q, L) {
    const query = q || {};
    const fields = U.asArray(query.fields, []);
    const levels = U.asArray(query.allowed_levels, []);
    const levelText = levels.length
      ? ' (' + joinList(levels.map(function (l) { return (LEVEL_TEXT[L] || LEVEL_TEXT.en)[l] || l; }), L, L === 'bn' ? 'অথবা' : L === 'banglish' ? 'ba' : 'or') + ')'
      : '';
    const lines = fields.map(function (f) {
      const ask = PACKED_ASK[f];
      let label = ask ? (ask[L] || ask.en) : (EG.leadstate.FIELD_LABELS[f] || f);
      if (f === 'programme_level') label = label + levelText;
      return '• ' + label;
    });
    const known = Object.keys((state && state.fields) || {}).filter(function (k) {
      return EG.leadstate.hasValue(state, k);
    });
    const intro = packedIntro(known, L, state);
    const heading = L === 'bn' ? 'যা লাগবে:' : L === 'banglish' ? 'Ja lagbe:' : 'We still need:';
    const list = known.length
      ? intro + '\n' + lines.join('\n')
      : intro + '\n' + heading + '\n' + lines.join('\n');
    const blocks = [list];
    const example = packedExample(state, query, L);
    if (example) blocks.push(example);
    return blocks.join('\n\n');
  }

  function questionFor(state, q, lang, attempt) {
    const L = langOf(lang);
    const query = q || {};
    const fields = U.asArray(query.fields, []).length ? U.asArray(query.fields, []) : (query.field ? [query.field] : []);
    const key = U.str(query.prompt_key);
    if (key === 'everything' || query.packed === true) return packedQuestion(state, query, L);

    // Single field that was already asked once and missed/unparsed -> gentle format hint
    if (fields.length === 1 && !query.sub) {
      const only = fields[0];
      const entry = EG.leadstate.entryOf(state, only);
      if (entry && U.int(entry.ask_count, 0) >= 1 && REASK_HINT[only] && REASK_HINT[only][L]) {
        return REASK_HINT[only][L];
      }
    }

    if (key && PROMPT_Q[key] && (fields.length > 1 || key === 'edu_snapshot' || !Q[fields[0]])) {
      const bank = (PROMPT_Q[key][L] || PROMPT_Q[key].en).map(function (t) { return fillPromptText(t, query, state, L); });
      const seed = 'prompt|' + key + '|' + fields.join(',') + '|' + (attempt || 0) + '|' + (EG.leadstate.levelOf(state) || '');
      const avoid = state && state.last_question ? [state.last_question] : [];
      return pick(bank, seed, avoid);
    }

    const field = U.str(query.field) || fields[0] || '';
    const sub = U.str(query.sub) || (query.subs && query.subs[field]) || '';
    const seed = (attempt || 0) + '|' + field + '|' + sub + '|' + (EG.leadstate.rawValue(state, 'programme_level') || '');
    if (sub && SUB[sub] && SUB[sub][L]) return pick(SUB[sub][L], seed, []);
    const bank = (Q[field] && Q[field][L]) || (Q[field] && Q[field].en) || [];
    if (!bank.length) return L === 'bn' ? 'এ বিষয়ে আরেকটু বিস্তারিত জানাবেন?' : L === 'banglish' ? 'Ei bishoye arektu bistarito janaben?' : 'Could you share a bit more about that?';
    const avoid = state && state.last_question ? [state.last_question] : [];
    return pick(bank, seed, avoid);
  }

  function connectors(lang) {
    return OPENERS[langOf(lang)] || OPENERS.en;
  }

  function composeAsk(state, q, opts) {
    const o = opts || {};
    const L = langOf(o.language);
    const attempt = U.int(o.attempt, 0);
    const query = q || {};
    const seedBase = String(o.seed || '') + '|' + (query.prompt_key || query.field || '') + '|' + attempt;
    const isPacked = U.str(query.prompt_key) === 'everything' || query.packed === true;
    const dbTemplate = isPacked ? null : selectPromptTemplate(o.templates, query, state, L, seedBase);
    const dbText = dbTemplate ? fillSelectedTemplate(dbTemplate, query, state, L) : '';
    const question = dbText || questionFor(state, query, L, attempt);
    // Prefer specific contextual reaction (e.g. no-IELTS / low-GPA reassurance)
    // over generic praise so we never sound robotic.
    const contextualAck = (o.applied || []).length ? ackFor(o.applied || [], state, L) : '';
    const affirmation = o.affirmation !== undefined
      ? o.affirmation
      : (o.ack === undefined && !contextualAck && (o.applied || []).length ? pickAffirmation(state, L, seedBase) : '');
    const ack = o.ack === '' ? '' : (o.ack || contextualAck || affirmation);
    const previous = ((state && state.last_openers) || []).slice(0, 1).map(function (x) { return U.normalizeText(x).split(' ')[0]; });
    const lastQuestion = (state && state.last_question) || '';
    const shape = isPacked ? 2 : ((parseInt(U.hash(String(o.seed || '') + attempt), 16) + attempt) % 3);
    const connPool = connectors(L).filter(function (c) {
      const w = U.normalizeText(c).replace(/[^a-z0-9\u0980-\u09ff ]+/g, '').trim().split(' ')[0];
      return previous.indexOf(w) < 0;
    });
    const conn = pick(connPool.length ? connPool : connectors(L), String(o.seed || '') + '|conn|' + attempt, []);

    const lower = function (s) {
      if (!s || L !== 'en') return s;
      if (/^(I\b|[A-Z]{2,}|South|Hanseo|Endow)/.test(s)) return s;
      return s.charAt(0).toLowerCase() + s.slice(1);
    };
    const afterConn = function (c, s) {
      if (!c) return s;
      if (/[.!।]$/.test(c)) return s;
      return lower(s);
    };

    let text;
    if (isPacked) {
      text = ack ? ack.trim() + '\n\n' + question.trim() : question.trim();
    } else if (ack) {
      const ackOpener = openerOf(ack);
      const ackFirst = U.normalizeText(ack).split(' ')[0];
      const startsNumber = /^\d/.test(ackFirst);
      if (shape !== 0 && previous.indexOf(ackOpener) < 0 && !(startsNumber && previous.indexOf(ackFirst) > -1)) {
        text = join([ack, question]);
      } else {
        text = join([conn, afterConn(conn, ack), question]);
      }
    } else if (shape === 2 && previous.indexOf(openerOf(question)) < 0) {
      text = question;
    } else {
      text = join([conn, afterConn(conn, question)]);
    }

    if (!isPacked && U.normalizeText(text) === U.normalizeText(lastQuestion)) text = join([conn, afterConn(conn, question)]);
    return {
      text: isPacked ? stripEndMulti(text) : stripEnd(text),
      question: question,
      opener: openerOf(text),
      field: query.field || '',
      sub: query.sub || '',
      subs: query.subs || null,
      prompt_key: query.prompt_key || '',
      fields: U.asArray(query.fields, []),
      template_id: dbText ? U.str(dbTemplate.template_id) : 'engine',
      template_use_count: dbText ? U.int(dbTemplate.use_count, 0) : 0,
      affirmation: affirmation && ack === affirmation ? affirmation : ''
    };
  }

  function composeFirst(state, q, opts) {
    const o = opts || {};
    const L = langOf(o.language);
    const query = q || {};
    const dbTemplate = U.str(query.prompt_key) === 'everything' ? null : selectPromptTemplate(o.templates, query, state, L, String(o.seed || ''));
    const dbText = dbTemplate ? fillSelectedTemplate(dbTemplate, query, state, L) : '';
    const question = dbText || questionFor(state, query, L, 0);
    const name = EG.leadstate.rawValue(state, 'name');
    const packed = U.str(query.prompt_key) === 'everything' || query.packed === true;
    const base = {
      question: question,
      opener: 'hi',
      field: query.field || '',
      prompt_key: query.prompt_key || '',
      fields: U.asArray(query.fields, []),
      template_id: dbText ? U.str(dbTemplate.template_id) : 'engine',
      template_use_count: dbText ? U.int(dbTemplate.use_count, 0) : 0,
      packed: packed
    };
    const style = EG.greeting ? EG.greeting.detectStyle(o.firstText || '', L) : null;
    const greet = EG.greeting ? EG.greeting.pick(style, L, String(o.seed || '')) : (L === 'bn' ? 'স্বাগতম!' : 'Hello!');
    if (packed) {
      const head = name ? greet + ' ' + String(name).split(' ')[0] : greet;
      return Object.assign(base, { text: stripEndMulti(head + '\n\n' + question) });
    }
    if (name) {
      const first = String(name).split(' ')[0];
      const cleanGreet = greet.replace(/[!।.]+$/, '');
      return Object.assign(base, { text: stripEnd(cleanGreet + ' ' + first + ' — ' + question) });
    }
    return Object.assign(base, { text: stripEnd(greet + ' ' + question) });
  }

  function composeCorrection(state, correction, q, opts) {
    const o = opts || {};
    const L = langOf(o.language);
    const label = EG.leadstate.LEVEL_LABEL[correction.value] || EG.leadstate.displayValue(state, correction.field) || correction.value;
    const ack = pick(ACKED_CORRECTION[L], 'corr' + correction.field + label, []).replace('{value}', label);
    if (!q) return { text: ack, opener: openerOf(ack), field: correction.field };
    const question = questionFor(state, q, L, 1);
    return { text: withQuestion([ack], question, q), opener: openerOf(ack), field: q.field, prompt_key: q.prompt_key || '', fields: U.asArray(q.fields, []) };
  }

  /**
   * Answers 1 or 2 KB topics directly first (1-2 sentences), then optionally
   * appends the next bundled follow-up question (keeping total <= 3 sentences).
   */
  function composeAnswer(state, topicOrList, q, opts) {
    const o = opts || {};
    const L = langOf(o.language);
    const hasQuestion = !!q;
    let answer = '';
    if (EG.kb) {
      answer = EG.kb.answerFor(topicOrList, L, { compact: hasQuestion });
    } else {
      const key = typeof topicOrList === 'string' && ANSWER[topicOrList] ? topicOrList : 'generic';
      answer = L === 'bn' ? (ANSWER_BN[key] || ANSWER_BN.generic) : L === 'banglish' ? (ANSWER_BANGLISH[key] || ANSWER_BANGLISH.generic) : ANSWER[key];
    }
    const ack = hasQuestion ? '' : (o.ack || ackFor(o.applied || [], state, L));
    if (!q) return { text: stripEnd(join([ack, answer])), opener: openerOf(answer), field: '' };
    const question = questionFor(state, q, L, 2);
    return {
      text: withQuestion([answer], question, q),
      question: question,
      opener: openerOf(answer),
      field: q.field,
      sub: q.sub || '',
      subs: q.subs || null,
      prompt_key: q.prompt_key || '',
      fields: U.asArray(q.fields, [])
    };
  }

  function composeHandoff(state, opts) {
    const L = langOf(opts && opts.language);
    const text = pick(HANDOFF[L] || HANDOFF.en, String((opts && opts.seed) || 'handoff'), []);
    return { text: text, opener: openerOf(text), field: '' };
  }

  // A question the bot cannot answer is handed to a named counselor. The
  // phone ask comes first when no usable number is known.
  function composeComplexAskPhone(state, opts) {
    const L = langOf(opts && opts.language);
    const name = U.str(opts && opts.counselorName) || 'Nusrat Jahan';
    const second = U.int(opts && opts.attempt, 1) > 1;
    const text = second
      ? (L === 'bn'
        ? name + ' যাতে যোগাযোগ করতে পারেন, আপনার ফোন নম্বরটি এখনো দরকার। এখানেই পাঠিয়ে দিন।'
        : L === 'banglish'
          ? name + ' jate contact korte paren, apnar phone number ta ekhono dorkar. Ekhanei pathiye din.'
          : 'I still need a phone number so ' + name + ' can contact you. Please send it here.')
      : (L === 'bn'
        ? 'এই প্রশ্নটি আমার উত্তর দেওয়ার সীমার বাইরে, তাই আমি আমাদের টিমের ' + name + '-এর সঙ্গে যোগাযোগ করিয়ে দিচ্ছি। তিনি যাতে যোগাযোগ করতে পারেন, আপনার ফোন নম্বরটি শেয়ার করুন।'
        : L === 'banglish'
          ? 'Ei proshno ta amar uttor dewar limit-er baire, tai ami amader team-er ' + name + '-er sathe jogajog koriye dicchi. Uni jate contact korte paren, apnar phone number ta share korun.'
          : 'This question is outside what I can answer, so I am connecting you with ' + name + ' from our team. Please share your phone number so she can contact you.');
    return { text: text, opener: openerOf(text), field: 'phone', prompt_key: 'complex_phone', question: text, attempt: second ? 2 : 1 };
  }

  function composeComplexHandoff(state, opts) {
    const L = langOf(opts && opts.language);
    const name = U.str(opts && opts.counselorName) || 'Nusrat Jahan';
    const text = L === 'bn'
      ? 'বুঝেছি। পরবর্তী বিষয়গুলোতে ' + name + ' এখানেই আপনার সঙ্গে যোগাযোগ করবেন।'
      : L === 'banglish'
        ? 'Bujhechi. Poroborti bishoye ' + name + ' ekhanei apnar sathe jogajog korben.'
        : 'Understood. ' + name + ' will reply to you here for further follow-ups.';
    return { text: text, opener: openerOf(text), field: '' };
  }

  function composeMedia(opts) {
    const L = langOf(opts && opts.language);
    const text = pick(MEDIA[L] || MEDIA.en, String((opts && opts.seed) || 'media'), []);
    return { text: text, opener: openerOf(text), field: '' };
  }

  function composeOptOut(opts) {
    const L = langOf(opts && opts.language);
    const text = pick(OPTOUT[L] || OPTOUT.en, String((opts && opts.seed) || 'optout'), []);
    return { text: text, opener: openerOf(text), field: '', template_id: 'engine' };
  }

  function consentLine(language) {
    return CONSENT[langOf(language)] || '';
  }

  function composeNoConfirm(state, q, opts) {
    const L = langOf(opts && opts.language);
    const ack = pick(NO_CONFIRM[L] || NO_CONFIRM.en, 'noconfirm', []);
    if (!q) return { text: ack, opener: openerOf(ack), field: '' };
    const question = questionFor(state, q, L, 1);
    return { text: withQuestion([ack], question, q), opener: openerOf(ack), field: q.field, prompt_key: q.prompt_key || '', fields: U.asArray(q.fields, []) };
  }

  const BN_MONTHS = ['জানুয়ারি', 'ফেব্রুয়ারি', 'মার্চ', 'এপ্রিল', 'মে', 'জুন', 'জুলাই', 'আগস্ট', 'সেপ্টেম্বর', 'অক্টোবর', 'নভেম্বর', 'ডিসেম্বর'];
  const EN_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const BN_DIGITS = '০১২৩৪৫৬৭৮৯';

  function bnDigits(s) {
    return String(s).replace(/[0-9]/g, function (d) { return BN_DIGITS[Number(d)]; });
  }

  function finalLines(state, L, opts) {
    const level = EG.leadstate.levelOf(state);
    const subject = EG.leadstate.rawValue(state, 'programme_field');
    const levelLabel = LEVEL_TEXT[L] || EG.leadstate.LEVEL_LABEL;
    const eduLabel = L === 'bn'
      ? { ssc: 'SSC', hsc: 'HSC', bachelor: 'Bachelor', masters: 'Master’s', phd: 'PhD', diploma: 'Diploma', other: 'অন্যান্য' }
      : { ssc: 'SSC', hsc: 'HSC', bachelor: 'Bachelor', masters: "Master's", phd: 'PhD', diploma: 'Diploma', other: 'Other' };
    const lines = [];
    if (level) {
      const prefix = L === 'bn' ? 'প্রোগ্রাম: ' : L === 'banglish' ? 'Program: ' : 'Program: ';
      lines.push(prefix + (levelLabel[level] || level) + (subject ? ' · ' + subject : '') + ' · South Korea');
    }
    const last = EG.leadstate.lastEducationOf(state);
    const lastKey = last ? EG.leadstate.LAST_EDU_TO_KEY[last] : '';
    if (last) {
      const rec = lastKey ? EG.leadstate.displayValue(state, lastKey) : '';
      const prefix = L === 'bn' ? 'শিক্ষাগত যোগ্যতা: ' : L === 'banglish' ? 'Last education: ' : 'Last completed: ';
      const lbl = L === 'bn' ? (eduLabel[lastKey] || last) : (EG.leadstate.LAST_EDU_LABEL[last] || last);
      lines.push(prefix + lbl + (rec ? ' ' + rec : ''));
    }
    const eduBits = [];
    for (const k of ['hsc', 'ssc', 'bachelor', 'masters', 'phd', 'diploma', 'other']) {
      if (k !== lastKey && EG.leadstate.hasValue(state, k)) eduBits.push(eduLabel[k] + ' ' + EG.leadstate.displayValue(state, k));
    }
    if (eduBits.length) lines.push(eduBits.join(' · '));
    // An age rejection is universal, so it must not offer an alternative
    // programme. Every other outcome keeps the path line.
    if (!opts || opts.skipEligibilityPath !== true) {
      const elig = EG.leadstate.eligibilityFor(state);
      if (elig === 'COUNSELOR_REVIEW') lines.push(L === 'bn' ? 'পর্যালোচনা: কাউন্সেলর যাচাই করবেন' : L === 'banglish' ? 'Review: counselor jachai korben' : 'Path: counselor review');
      else if (elig === 'NOT_ELIGIBLE') lines.push(L === 'bn' ? 'পর্যালোচনা: বিকল্প প্রোগ্রাম দেখা হবে' : L === 'banglish' ? 'Review: bikolpo program dekha hobe' : 'Path: alternative program review');
    }

    const lang = EG.leadstate.rawValue(state, 'language');
    let langText = '';
    if (lang && lang.test) {
      if (L === 'bn') {
        if (lang.test === 'none') langText = 'IELTS এখনো নেই';
        else if (lang.test === 'plan') langText = 'ইংরেজি টেস্ট দেবেন';
        else if (lang.test === 'MOI') langText = 'English Medium (MOI)';
        else if (lang.test === 'CEFR') langText = 'CEFR ' + (lang.cefr || '');
        else langText = lang.test + (lang.score !== null && lang.score !== undefined ? ' ' + lang.score : '');
      } else if (L === 'banglish') {
        langText = lang.test === 'none' ? 'IELTS ekhono nei' : (lang.test === 'plan' ? 'English test deben' : (lang.test === 'MOI' ? 'English medium (MOI)' : (lang.test === 'CEFR' ? 'CEFR ' + (lang.cefr || '') : lang.test + (lang.score !== null && lang.score !== undefined ? ' ' + lang.score : ''))));
      } else {
        langText = EG.leadstate.displayValue(state, 'language');
      }
    }
    const dob = EG.leadstate.rawValue(state, 'dob');
    const dobText = dob ? ((L === 'bn' ? 'জন্ম তারিখ: ' : 'DOB: ') + dob) : '';
    const intake = EG.leadstate.rawValue(state, 'intake');
    let intakeText = '';
    const m = intake ? String(intake).match(/^(\d{4})-(\d{2})$/) : null;
    if (m) {
      const idx = Number(m[2]) - 1;
      intakeText = L === 'bn'
        ? BN_MONTHS[idx] + ' ' + bnDigits(m[1]) + ' intake'
        : EN_MONTHS[idx] + ' ' + m[1] + ' intake';
    }
    const tail = [langText, dobText, intakeText].filter(Boolean).join(' · ');
    if (tail) lines.push(tail);
    return lines;
  }

  // Mandatory Rule 6 closing + counselor handoff summary (no question mark).
  function composeFinal(state, opts) {
    const o = opts || {};
    const L = langOf(o.language);
    const ageOver = o.ageOver === true;
    const lines = finalLines(state, L, { skipEligibilityPath: ageOver });
    const counselor = U.str(o.counselorName);
    const cat = U.str(o.eligibilityCategory);
    const ageLimit = U.int(o.ageLimit, 30);
    let outcome = '';
    if (ageOver) {
      if (L === 'bn') outcome = 'প্রাথমিক যাচাই: আমাদের প্রোগ্রামগুলোতে আবেদনের সর্বোচ্চ বয়স ' + bnDigits(ageLimit) + ' বছর। আপনার দেওয়া জন্মতারিখ এই সীমার বাইরে, তাই এই আবেদনটি এগিয়ে নেওয়া যাচ্ছে না।';
      else if (L === 'banglish') outcome = 'Preliminary check: amader program-gulote application-er maximum age ' + ageLimit + ' bochor. Apnar deya date of birth ei limit-er baire, tai ei application ta egiye neoa jacche na.';
      else outcome = 'Preliminary check: our programmes accept applicants up to ' + ageLimit + ' years old. The date of birth you shared is outside that limit, so this application cannot proceed.';
    } else if (L === 'bn') {
      if (cat === 'Eligible') outcome = 'প্রাথমিক যাচাই: প্রকাশিত ন্যূনতম শর্ত পূরণ হয়েছে।';
      else if (cat === 'Potentially Eligible') outcome = 'প্রাথমিক যাচাই: শর্ত পূরণের ভালো সম্ভাবনা আছে, কিছু তথ্য যাচাই বাকি।';
      else if (cat === 'Not Eligible') outcome = 'প্রাথমিক যাচাই: এই প্রোগ্রামের ন্যূনতম শর্তে কিছুটা ঘাটতি আছে, বিকল্প অপশন দেখা যাবে।';
      else if (cat === 'Insufficient Information') outcome = 'প্রাথমিক যাচাইয়ের বাকি অংশ কাউন্সেলর আপনার সঙ্গে কথা বলে সম্পন্ন করবেন।';
    } else if (L === 'banglish') {
      if (cat === 'Eligible') outcome = 'Preliminary check: minimum shortogulo meet korchen.';
      else if (cat === 'Potentially Eligible') outcome = 'Preliminary check: likely meet korchen, kichu tottho verify baki.';
      else if (cat === 'Not Eligible') outcome = 'Preliminary check: minimum shorte kichuta gap ache, bikolpo option dekha jabe.';
      else if (cat === 'Insufficient Information') outcome = 'Preliminary check-er baki ongsho counselor apnar sathe kotha bole sesh korben.';
    } else {
      if (cat === 'Eligible') outcome = 'Preliminary check: you meet the published minimums.';
      else if (cat === 'Potentially Eligible') outcome = 'Preliminary check: you look likely to meet the minimums, with a few details to verify.';
      else if (cat === 'Not Eligible') outcome = 'Preliminary check shows a gap for this track, though alternative options can be explored.';
      else if (cat === 'Insufficient Information') outcome = 'Our counselor will verify the remaining details directly with you.';
    }

    const assignState = U.str(o.assignmentState);
    let next;
    if (ageOver) {
      next = L === 'bn'
        ? 'এই সীমার কারণে আমরা এই আবেদনটি নিতে পারছি না।'
        : L === 'banglish'
          ? 'Ei limit-er karone amra ei application ta nite parchi na.'
          : 'Because of this limit, we are unable to take this application forward.';
    } else if (assignState === 'queued' || assignState === 'failed') {
      if (L === 'bn') {
        next = assignState === 'queued'
          ? 'আমাদের টিম একজন কাউন্সেলর অ্যাসাইন করে এখানেই আপনার সঙ্গে যোগাযোগ করবে।'
          : 'আমাদের টিম আপনার প্রোফাইল পেয়েছে এবং একজন কাউন্সেলর অ্যাসাইন করবে।';
      } else if (L === 'banglish') {
        next = assignState === 'queued'
          ? 'Amader team ekjon counselor assign kore ekhanei apnar sathe jogajog korbe.'
          : 'Amader team apnar profile peyeche ebong ekjon counselor assign korbe.';
      } else {
        next = assignState === 'queued'
          ? 'Our team will assign a counselor and message you here.'
          : 'Our team has your profile and will assign a counselor.';
      }
    } else if (L === 'bn') {
      next = counselor
        ? 'আপনার প্রোফাইল অনুযায়ী কোন অপশনটা ভালো হতে পারে, সেটা আমাদের কাউন্সেলর ' + counselor + ' বিস্তারিত বুঝিয়ে দেবেন—তিনি এখানেই মেসেজ করবেন।'
        : 'আপনার প্রোফাইল অনুযায়ী কোন অপশনটা ভালো হতে পারে, সেটা আমাদের কাউন্সেলর বিস্তারিত বুঝিয়ে দেবেন—তিনি এখানেই মেসেজ করবেন।';
    } else if (L === 'banglish') {
      next = counselor
        ? 'Apnar profile onujayi kon option-ta bhalo hote pare, seta amader counselor ' + counselor + ' bistarito bujhiye deben—uni ekhanei message korben.'
        : 'Apnar profile onujayi kon option-ta bhalo hote pare, seta amader counselor bistarito bujhiye deben—uni ekhanei message korben.';
    } else {
      next = counselor
        ? 'Our counselor ' + counselor + ' will walk you through the best options for your profile and message you right here.'
        : 'One of our South Korea counselors will review the best options for your profile and message you right here.';
    }

    const head = L === 'bn'
      ? 'ঠিক আছে — আপনার প্রাথমিক তথ্যগুলো নোট করে নিয়েছি:'
      : L === 'banglish'
        ? 'Okay — apnar prathomik totthogulo note kore niyechi:'
        : 'Okay — here is your preliminary profile summary:';
    const bullets = lines.map(function (l) { return '• ' + l; }).join('\n');
    const body = [head, bullets, outcome, next].filter(Boolean).join('\n');
    return { text: body, opener: openerOf(head), field: '', summary: true };
  }

  function safeFallback(state, opts) {
    const L = langOf(opts && opts.language);
    const q = EG.leadstate.nextPrompt(state);
    if (!q) {
      const text = L === 'bn'
        ? 'সব প্রয়োজনীয় তথ্য নোট করেছি — আমাদের কাউন্সেলর এখানেই যোগাযোগ করবেন।'
        : L === 'banglish'
          ? 'Sob proyojoniyo tottho note korechi — amader counselor ekhanei jogajog korben.'
          : 'I have noted your details — our counselor will message you right here.';
      return { text: text, opener: openerOf(text), field: '' };
    }
    const question = questionFor(state, q, L, 3);
    const lead = L === 'bn' ? 'ঠিক আছে।' : L === 'banglish' ? 'Thik ache.' : 'Okay.';
    return { text: withQuestion([lead], question, q), opener: openerOf(lead), field: q.field, prompt_key: q.prompt_key || '', fields: U.asArray(q.fields, []) };
  }

  function regenerate(input, violations) {
    const v = (violations || []).map(function (x) { return x.code || x; });
    const o = Object.assign({}, input.opts || {});
    o.attempt = U.int(o.attempt, 0) + 1;
    o.seed = String(o.seed || '') + '|regen' + o.attempt;
    if (v.indexOf('same_opener') > -1 || v.indexOf('greeting_name') > -1 || v.indexOf('too_long') > -1) {
      o.ack = '';
    }
    if (input.kind === 'answer') return composeAnswer(input.state, input.topic, input.q, o);
    if (input.kind === 'final') return composeFinal(input.state, o);
    return composeAsk(input.state, input.q, o);
  }

  EG.voice = {
    OPENERS, AFFIRMATIONS, AFFIRMATION_WINDOW, Q, PROMPT_Q, SUB, REASK_HINT, ANSWER, ANSWER_BN, ANSWER_BANGLISH,
    langOf, pick, openerOf, ackFor, questionFor, pickAffirmation, selectPromptTemplate,
    packedQuestion, packedExample, itemDescription, bundlePhrase,
    eduPhrase, goalPhrase, recordsPhrase, detailsPhrase,
    composeAsk, composeFirst, composeCorrection, composeAnswer,
    composeHandoff, composeComplexAskPhone, composeComplexHandoff, composeMedia, composeNoConfirm, composeFinal, composeOptOut,
    consentLine, OPTOUT, CONSENT,
    safeFallback, regenerate, subjectPhrase
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = EG.voice;
})(typeof globalThis !== 'undefined' ? globalThis : this);
