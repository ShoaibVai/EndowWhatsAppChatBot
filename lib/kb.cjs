// ============================================================================
//  Endow Global Education — 50-Q&A Counseling Knowledge Base & Policy Engine
//
//  Implements all 8 categories (Q1-Q50) and the 6 Mandatory Agent Instructions:
//   - Primary focus: South Korea (Priority: Hanseo University EAP & KLP)
//   - Respectful 'আপনি' / 'apni' counselor tone in Bangla, Banglish & English
//   - Zero 100% visa guarantees; ~95% visa ratio cited ONLY with strict caveats
//   - Direct answer first (1-2 short sentences), never inventing live fees/dates
//   - Soft handling for browsing leads (Q49) and polite non-pushy close (Rule 6)
//
//  Pure IIFE: no Node APIs, safe inside n8n Code nodes.
// ============================================================================
(function (root) {
  const EG = (root.EG = root.EG || {});
  const U = EG.util;

  // Ordered from most specific to broadest so specific objections win over
  // generic words like "visa" or "fee".
  const KB_ENTRIES = [
    // --- Category 6 (critical ethical guard first: Q44 fake documents) ------
    {
      id: 'fake_documents',
      re: /ভুয়া|ভুয়া|নকল\s*(?:ডকুমেন্ট|কাগজ|সার্টিফিকেট|ব্যাংক)|জাল\s*(?:ডকুমেন্ট|কাগজ)|fake\s*(?:doc|document|paper|certificate|bank)|forged|bhuya\s*doc|nokol\s*(?:doc|kagoj)/i,
      bn: 'না, ভুয়া ডকুমেন্ট বা মিথ্যা তথ্য ব্যবহার করা উচিত নয়—আবেদনে সঠিক ও যাচাইযোগ্য তথ্য দেওয়া জরুরি। কোনো কাগজপত্র নিয়ে সমস্যা থাকলে বৈধভাবে কী করা যায়, সে বিষয়ে কাউন্সেলরের সঙ্গে কথা বলতে পারেন।',
      banglish: 'Na, bhuya document ba mittha tottho byabohar kora uchit noy—application-e sothik o jachaijoggo tottho dewa joruri. Kono document niye somossa thakle boidhovabe ki kora jay, seta counselor-er sathe alochona korte paren.',
      en: 'No, fake documents or false information must never be used—verifiable, accurate records are essential for any application. If you have a concern about a document, a counselor can advise on valid options.',
      short_bn: 'না, ভুয়া ডকুমেন্ট বা মিথ্যা তথ্য আমরা তৈরি বা সমর্থন করি না।',
      short_banglish: 'Na, bhuya document ba mittha tottho amra toiri ba somorthon kori na.',
      short_en: 'No, we never prepare or support fake documents or false information.'
    },

    // --- Category 2 & 3: 100% visa guarantee & 95% visa ratio (Q16, Q21) ----
    {
      id: 'visa_guarantee',
      re: /(?:100%|১০০%| শতভাগ|গ্যারান্টি|নিশ্চিত\s*ভিসা|guaranteed?\s*visa|visa\s*guarantee|sure\s*visa|confirm\s*visa)/i,
      bn: 'না, কোনো প্রোগ্রামেই ১০০% ভিসা গ্যারান্টি বলা ঠিক হবে না—ভিসার চূড়ান্ত সিদ্ধান্ত সংশ্লিষ্ট Embassy নেয়। Hanseo University-এর EAP ও KLP-তে আমাদের অভিজ্ঞতা ভালো, এবং আমরা আবেদন যথাযথভাবে প্রস্তুত করতে সহায়তা করি।',
      banglish: 'Na, kono program-ei 100% visa guarantee bola thik hobe na—visar churanto siddhanto Embassy ney. Tobe Hanseo University-er EAP o KLP-te amader obhiggota bhalo, ebong amra application sothikvabe prostut korte sohayota kori.',
      en: 'No, claiming a 100% visa guarantee on any program would not be honest—the final visa decision always rests with the Embassy. While our experience with Hanseo University’s EAP and KLP is strong, we focus on preparing your application properly.',
      short_bn: 'না, কোনো প্রোগ্রামেই ১০০% ভিসা গ্যারান্টি বলা ঠিক হবে না—ভিসার চূড়ান্ত সিদ্ধান্ত Embassy নেয়।',
      short_banglish: 'Na, kono program-ei 100% visa guarantee bola thik hobe na—visar siddhanto Embassy ney.',
      short_en: 'No program carries a 100% visa guarantee, as the Embassy makes the final visa decision.'
    },
    {
      id: 'visa_ratio_95',
      re: /ভিসা\s*(?:রেশিও|রেট|সাকসেস|হার)|সাকসেস\s*রেট|visa\s*(?:success|ratio|rate|percentage)|success\s*rate/i,
      bn: 'আমাদের বর্তমান অভ্যন্তরীণ হিসাব অনুযায়ী South Korea-র ক্ষেত্রে প্রায় ৯৫% ভিসা রেশিও রয়েছে। তবে এই হার সময়, প্রোগ্রাম ও প্রোফাইলভেদে পরিবর্তিত হতে পারে এবং এটি ব্যক্তিগত বা আলাদা কোনো প্রোগ্রামের ভিসার নিশ্চয়তা নয়।',
      banglish: 'Amader bortoman obhyontorin hisab onujayi South Korea-r khetre praay 95% visa ratio royeche. Tobe ei har somoy, program o profile onujayi poribortito hote pare ebong eti byaktigoto visar nishchoyota noy.',
      en: 'Based on our current internal records, our overall South Korea visa ratio is around 95%. However, this varies by intake, program, and applicant profile, and it is not a personal or program-specific visa guarantee.',
      short_bn: 'আমাদের অভ্যন্তরীণ হিসাবে South Korea-য় প্রায় ৯৫% ভিসা রেশিও রয়েছে, তবে এটি ব্যক্তিগত ভিসার নিশ্চয়তা নয়।',
      short_banglish: 'Amader obhyontorin hisabe South Korea-y praay 95% visa ratio royeche, tobe eti byaktigoto nishchoyota noy.',
      short_en: 'Our internal South Korea visa ratio is around 95%, though it varies by profile and is not a personal guarantee.'
    },

    // --- Category 1: Company Profile & Trust (Q1-Q8) ------------------------
    {
      id: 'broker_objection',
      re: /দালাল|প্রতারক|প্রতারণা|ভুয়া\s*এজেন্সি|dalal|broker|scam|fraud|cheat/i,
      bn: 'আপনার প্রশ্নটা বুঝতে পারছি—বিদেশে পড়তে যাওয়ার ক্ষেত্রে যাচাই করে সিদ্ধান্ত নেওয়া খুবই গুরুত্বপূর্ণ। আমরা শিক্ষার্থীদের ইউনিভার্সিটি নির্বাচন ও আবেদনে সহায়তা করি; আপনি চাইলে শ্যামলী স্কয়ারের অফিসে এসে সার্ভিস ও খরচ বিস্তারিত জেনে নিতে পারেন।',
      banglish: 'Apnar proshnota bujhte parchi—bideshe porte jawar khetre jachai kore siddhanto newa khubi guruttopurno. Amra university nirbachon o application process-e sohayota kori; chaile amader office-e eshe service o khoroch jene nite paren.',
      en: 'I understand your concern—verifying everything carefully before studying abroad is very important. We assist students with university selection and application prep, and you are welcome to visit our office to review our services and terms in person.',
      short_bn: 'বিদেশে পড়তে যাওয়ার আগে যাচাই করা খুবই জরুরি—আপনি চাইলে আমাদের অফিসে এসে সরাসরি সব জেনে নিতে পারেন।',
      short_banglish: 'Bideshe jawar age jachai kora joruri—apni chaile amader office-e eshe sorasori sob jene nite paren.',
      short_en: 'Verifying before applying abroad is smart—you are welcome to visit our office and review everything directly.'
    },
    {
      id: 'visa_issuer',
      re: /আপনারা\s*(?:কি|নাকি)?\s*ভিসা\s*দেন|ভিসা\s*(?:কি\s*)?আপনারা\s*দেন|apnara\s*(?:ki|naki)?\s*visa\s*den|do\s*you\s*(?:give|issue|provide)\s*visas?/i,
      bn: 'জি, বিষয়টা একটু পরিষ্কার করে বলি—ভিসা আমরা ইস্যু করি না, ভিসা দেয় সংশ্লিষ্ট Embassy বা কর্তৃপক্ষ। আমরা South Korea-তে ইউনিভার্সিটি ও প্রোগ্রাম নির্বাচন, আবেদন এবং ভিসা প্রসেসের প্রস্তুতিতে সহায়তা করি।',
      banglish: 'Ji, bishoyta ektu porishkar kore boli—visa amra issue kori na, visa dey Embassy ba kortripokkho. Amra South Korea-te university o program nirbachon, application ebong visa process-er prostutite sohayota kori.',
      en: 'To clarify, we do not issue visas—visas are granted solely by the Embassy. We guide you through South Korea university and program selection, application filing, and visa preparation.',
      short_bn: 'ভিসা আমরা ইস্যু করি না, ভিসা দেয় Embassy; আমরা ইউনিভার্সিটি আবেদন ও ভিসা প্রস্তুতিতে সহায়তা করি।',
      short_banglish: 'Visa amra issue kori na, visa dey Embassy; amra university application o visa prostutite sohayota kori.',
      short_en: 'We do not issue visas—the Embassy does; we assist with university applications and visa preparation.'
    },
    {
      id: 'office_location',
      re: /অফিস\s*কোথা[য়য়]|ঠিকানা\s*(?:কী|কি|কোথা[য়য়])|লোকেশন|office\s*kothay|address\s*(?:ki|kothay)?|where\s*is\s*(?:your|the)\s*office|office\s*(?:location|address)/i,
      bn: 'আমাদের অফিস শ্যামলী স্কয়ারের ৮ম তলায়। আপনি চাইলে অফিসে এসে আমাদের কাউন্সেলরের সঙ্গে সরাসরি কথা বলতে পারেন।',
      banglish: 'Amader office Shyamoli Square-er 8th floor-e. Apni chaile office-e eshe amader counselor-er sathe sorasori kotha bolte paren.',
      en: 'Our office is on the 8th floor of Shyamoli Square in Dhaka. You are welcome to visit and speak directly with one of our counselors.',
      short_bn: 'আমাদের অফিস শ্যামলী স্কয়ারের ৮ম তলায়।',
      short_banglish: 'Amader office Shyamoli Square-er 8th floor-e.',
      short_en: 'Our office is on the 8th floor of Shyamoli Square in Dhaka.'
    },
    {
      id: 'office_visit',
      re: /অফিসে\s*(?:এসে|আসা|যেতে|দেখা)|সরাসরি\s*কথা|office\s*e\s*(?:eshe|asha|ashbo|jete|kotha)|visit\s*(?:your|the)?\s*office|come\s*to\s*(?:your|the)?\s*office/i,
      bn: 'অবশ্যই, আপনি শ্যামলী স্কয়ারের ৮ম তলায় আমাদের অফিসে এসে সরাসরি কথা বলতে পারবেন। আসার আগে আমাদের টিমের সঙ্গে যোগাযোগ করে অফিসের সময়টা নিশ্চিত করে নিলে ভালো হবে।',
      banglish: 'Obosshoi, apni Shyamoli Square-er 8th floor-e amader office-e eshe sorasori kotha bolte parben. Ashar age amader team-er sathe jogajog kore office-er somoy nishchit kore nile bhalo hobe.',
      en: 'Of course—you can visit our office on the 8th floor of Shyamoli Square to speak directly with a counselor. Checking our visiting hours with the team beforehand is recommended.',
      short_bn: 'অবশ্যই, আসার আগে সময় নিশ্চিত করে শ্যামলী স্কয়ারের ৮ম তলায় অফিসে এসে কথা বলতে পারবেন।',
      short_banglish: 'Obosshoi, ashar age somoy nishchit kore Shyamoli Square-er 8th floor-e eshe kotha bolte parben.',
      short_en: 'Of course—you can visit our Shyamoli Square 8th floor office after confirming hours with our team.'
    },
    {
      id: 'online_presence',
      re: /ওয়েবসাইট|ওয়েবসাইট|ফেসবুক|পেজ\s*আছে|website|facebook|fb\s*page|online\s*page|social\s*media/i,
      bn: 'জি, Google-এ Endow Global Education লিখে সার্চ করলে আমাদের ওয়েবসাইট ও অনলাইন প্ল্যাটফর্মগুলো খুঁজে পাবেন। সেখান থেকে আমাদের প্রতিষ্ঠান সম্পর্কে আরও জানতে পারবেন।',
      banglish: 'Ji, Google-e Endow Global Education likhe search korle amader website o online platform-gulo khuje paben. Sekhan theke amader protishthan somporke aro jante parben.',
      en: 'Yes—if you search "Endow Global Education" on Google, you will find our website and official online platforms with more details about our work.',
      short_bn: 'জি, Google-এ Endow Global Education লিখে সার্চ করলে আমাদের অনলাইন প্ল্যাটফর্মগুলো পেয়ে যাবেন।',
      short_banglish: 'Ji, Google-e Endow Global Education likhe search korle amader online platform-gulo peye jaben.',
      short_en: 'Yes—searching "Endow Global Education" on Google brings up our website and official pages.'
    },
    {
      id: 'track_record',
      re: /কতজন\s*(?:বিদেশে|গিয়েছে|গিয়েছে|গেছে|পাঠিয়েছেন|পাঠিয়েছেন)|কত\s*স্টুডেন্ট|kotojon\s*(?:bideshe|geche|giyeche|pathiyechen)|how\s*many\s*students|korea.*office\s*ache/i,
      bn: 'আমাদের প্রতিষ্ঠানের মাধ্যমে এখন পর্যন্ত প্রায় ২,০০০ শিক্ষার্থীর ভিসা প্রসেস করা হয়েছে। South Korea-তেও আমাদের অফিস রয়েছে, তাই সেখানে যাওয়ার পরও প্রয়োজন অনুযায়ী আমাদের টিমের সঙ্গে যোগাযোগ করা যায়।',
      banglish: 'Amader protishthaner madhyome ekhon porjonto praay 2,000 shikkhonarthir visa process kora hoyeche. South Korea-teo amader office royeche, tai sekhane jawar poro proyojon onujayi jogajog kora jay.',
      en: 'We have processed visas for around 2,000 students so far, and we also have an office in South Korea so students can reach our team after arrival if needed.',
      short_bn: 'এখন পর্যন্ত আমাদের মাধ্যমে প্রায় ২,০০০ শিক্ষার্থীর ভিসা প্রসেস হয়েছে এবং South Korea-তেও আমাদের অফিস আছে।',
      short_banglish: 'Ekhon porjonto amader madhyome praay 2,000 student-er visa process hoyeche ebong South Korea-teo office ache.',
      short_en: 'We have processed around 2,000 student visas so far and also maintain an office in South Korea.'
    },
    {
      id: 'trust_proof',
      re: /বিশ্বাস\s*করব\s*কেন|কেন\s*বিশ্বাস|ভরসা|bishwas\s*korbo\s*keno|trust\s*you|why\s*should\s*i\s*trust/i,
      bn: 'জি, বিশ্বাসের বিষয়টা খুবই গুরুত্বপূর্ণ। আপনি অফিসে এসে সরাসরি কথা বলতে পারেন এবং কোনো পেমেন্ট করার আগে সার্ভিস, খরচ ও লিখিত শর্তগুলো পরিষ্কারভাবে যাচাই করে সিদ্ধান্ত নিতে পারেন।',
      banglish: 'Ji, bishwas-er bishoyta khub guruttopurno. Apni office-e eshe sorasori kotha bolte paren ebong kono payment korar age service, khoroch o shortogulo porishkarvabe jachai kore siddhanto nite paren.',
      en: 'Trust is very important—you are welcome to visit our office, speak with our team, and verify all service scope, costs, and written terms clearly before making any payment.',
      short_bn: 'কোনো পেমেন্টের আগেই আপনি আমাদের অফিসে এসে সার্ভিস, খরচ ও শর্তগুলো যাচাই করে সিদ্ধান্ত নিতে পারেন।',
      short_banglish: 'Kono payment-er agei apni amader office-e eshe service, khoroch o shortogulo jachai kore nite paren.',
      short_en: 'You can visit our office and verify all services, costs, and written terms before making any payment.'
    },
    {
      id: 'legitimacy',
      re: /আসলেই\s*(?:কি\s*)?স্টুডেন্ট\s*পাঠান|সত্যিই\s*কি\s*পাঠান|asholei\s*student\s*pathan|do\s*you\s*really\s*send\s*students/i,
      bn: 'জি, Endow Global Education বিদেশে উচ্চশিক্ষার জন্য শিক্ষার্থীদের সহযোগিতা করে এবং আমাদের প্রধান ফোকাস South Korea। আপনার একাডেমিক প্রোফাইল অনুযায়ী কোন প্রোগ্রামে আবেদন করা যাবে, তা আমরা যাচাই করতে সাহায্য করি।',
      banglish: 'Ji, Endow Global Education bideshe ucchoshikkhar jonno student-der sohayota kore ebong amader mul focus South Korea. Apnar academic profile onujayi upojukto program jachai korte amra sahajjo kori.',
      en: 'Yes, Endow Global Education guides students for higher studies abroad with a primary focus on South Korea, helping assess which programs fit your academic profile.',
      short_bn: 'জি, Endow Global Education মূলত South Korea-তে উচ্চশিক্ষার আবেদন ও প্রসেসে শিক্ষার্থীদের সহায়তা করে।',
      short_banglish: 'Ji, Endow Global Education muloto South Korea-te ucchoshikkhar application o process-e sohayota kore.',
      short_en: 'Yes, Endow Global Education focuses on guiding students through South Korea university admissions.'
    },

    // --- Category 7: Objections & Skepticism (Q45-Q48) ----------------------
    {
      id: 'money_motive',
      re: /শুধু\s*টাকা\s*নেওয়ার|শুধু\s*টাকা\s*নেওয়ার|টাকা\s*খাওয়ার|shudhu\s*taka\s*newar|only\s*(?:want|after|for)\s*money/i,
      bn: 'আপনার উদ্বেগটা বুঝতে পারছি। তাই কোনো পেমেন্টের আগে আমাদের সার্ভিস, খরচ, শর্ত এবং প্রযোজ্য কাগজপত্র ভালোভাবে যাচাই করে সবকিছু পরিষ্কার হওয়ার পর সিদ্ধান্ত নেওয়াই ভালো।',
      banglish: 'Apnar udbeg-ta bujhte parchi. Tai kono payment-er age amader service, khoroch, shorto o kagojpotro jachai kore sobkichu porishkar howar por siddhanto newai bhalo.',
      en: 'I understand your concern. That is why we encourage reviewing our exact services, costs, and written terms thoroughly before making any payment or commitment.',
      short_bn: 'আপনার উদ্বেগটা যৌক্তিক—কোনো পেমেন্টের আগে সার্ভিস, খরচ ও লিখিত শর্ত যাচাই করে সিদ্ধান্ত নেওয়াই ভালো।',
      short_banglish: 'Apnar udbeg-ta jouktik—kono payment-er age service, khoroch o shorto jachai kore siddhanto newai bhalo.',
      short_en: 'I understand your concern—please review all services, costs, and written terms before any payment.'
    },
    {
      id: 'friend_warned_agency',
      re: /পরিচিত\s*একজন\s*বলেছে|এজেন্সির\s*মাধ্যমে\s*যাওয়া\s*উচিত\s*না|এজেন্সি\s*ছাড়া|friend\s*(?:said|told).*agency|without\s*(?:an\s*)?agency|porichito.*agency/i,
      bn: 'উনি হয়তো নিজের অভিজ্ঞতা থেকে বলেছেন। আপনি চাইলে ইউনিভার্সিটির তথ্য নিজেও যাচাই করতে পারেন এবং আমাদের সার্ভিস সম্পর্কে জেনে নিজের প্রয়োজন অনুযায়ী সিদ্ধান্ত নিতে পারেন।',
      banglish: 'Uni hoyto nijer obhiggota theke bolechen. Apni chaile university-r tottho nijeo jachai korte paren ebong amader service somporke jene nijer proyojon onujayi siddhanto nite paren.',
      en: 'They may be speaking from their own experience. You can independently verify the university details yourself and decide whether our guidance is useful for your needs.',
      short_bn: 'আপনি চাইলে ইউনিভার্সিটির তথ্য নিজেও যাচাই করে নিজের প্রয়োজন অনুযায়ী সিদ্ধান্ত নিতে পারেন।',
      short_banglish: 'Apni chaile university-r tottho nijeo jachai kore nijer proyojon onujayi siddhanto nite paren.',
      short_en: 'You are always free to verify university information yourself and decide what suits you best.'
    },
    {
      id: 'known_rejection_case',
      re: /আপনাদের\s*মাধ্যমে\s*(?:একজনের\s*)?ভিসা\s*হয়নি|আপনাদের\s*মাধ্যমে.*রিজেক্ট|apnader\s*madhyome.*visa\s*hoyni|someone.*visa.*rejected.*through\s*you/i,
      bn: 'এটা শুনে খারাপ লাগছে। তবে প্রতিটি আবেদনকারীর প্রোফাইল ও ভিসার সিদ্ধান্তের কারণ আলাদা হয়, তাই নির্দিষ্ট ঘটনা না দেখে মন্তব্য করা ঠিক হবে না—আপনার প্রোফাইল আলাদাভাবে মূল্যায়ন করা যেতে পারে।',
      banglish: 'Eta shune kharap lagche. Tobe protiti abedonkarir profile o visar siddhanter karon alada hoy, tai nirdishto ghotona jachai chara montobbo kora thik hobe na—apnar profile aladavabe mullayon kora jete pare.',
      en: 'I am sorry to hear that. Every applicant’s profile and Embassy assessment differ, so without reviewing that specific case we cannot comment—your own profile can be evaluated on its individual merits.',
      short_bn: 'প্রতিটি আবেদনকারীর প্রোফাইল ও ভিসার সিদ্ধান্ত আলাদা হয়; আপনার প্রোফাইল আলাদাভাবে মূল্যায়ন করা যেতে পারে।',
      short_banglish: 'Protiti abedonkarir profile o visar siddhanto alada hoy; apnar profile aladavabe mullayon kora jabe.',
      short_en: 'Every applicant’s profile and Embassy decision is unique, and we can assess yours individually.'
    },
    {
      id: 'self_apply',
      re: /নিজেই\s*আবেদন|নিজে\s*অ্যাপ্লাই|আপনাদের\s*কেন\s*লাগবে|nijei?\s*(?:abedon|apply)|apply\s*(?:by\s*)?myself|why\s*(?:do\s*i\s*)?need\s*you/i,
      bn: 'জি, আপনি নিজেও আবেদন করতে পারেন। তবে আমাদের সহায়তা নিলে প্রোফাইল অনুযায়ী উপযুক্ত প্রোগ্রাম নির্বাচন, ডকুমেন্ট চেকলিস্ট এবং আবেদন প্রক্রিয়া নির্ভুলভাবে বুঝতে সুবিধা হতে পারে।',
      banglish: 'Ji, apni nijeo apply korte paren. Tobe amader sohayota nile upojukto program nirbachon, document checklist ebong application process bujhte subidha hote pare.',
      en: 'Yes, you can certainly apply on your own. Working with us simply makes program matching, document checklists, and application steps smoother if you want structured support.',
      short_bn: 'জি, নিজেও আবেদন করতে পারেন; আমাদের সহায়তা নিলে প্রোগ্রাম নির্বাচন ও ডকুমেন্ট প্রস্তুতি সহজ হয়।',
      short_banglish: 'Ji, nijeo apply korte paren; amader sohayota nile program nirbachon o document prostuti sohoj hoy.',
      short_en: 'Yes, you can apply independently—our support helps streamline program selection and document checklists.'
    },

    // --- Category 2: South Korea & Hanseo University EAP / KLP (Q9-Q20) -----
    {
      id: 'eap_vs_klp',
      re: /(?:eap\s*(?:আর|ও|এবং|নাকি|vs|versus|and|or|ar|ba)\s*klp|klp\s*(?:আর|ও|এবং|নাকি|vs|versus|and|or|ar|ba)\s*eap).*(?:পার্থক্য|তফাৎ|কি|কী|difference|diff|parthokko)|(?:পার্থক্য|difference|parthokko).*(?:eap|klp)/i,
      bn: 'EAP মূলত ইংরেজি ভাষায় একাডেমিক প্রস্তুতির প্রোগ্রাম (English for Academic Purposes), আর KLP হলো Korean Language Program। কোনটা আপনার জন্য উপযুক্ত হবে, তা আপনার লক্ষ্য, যোগ্যতা ও বর্তমান ভর্তি শর্তের ওপর নির্ভর করবে।',
      banglish: 'EAP muloto English bhashay academic prostutir program (English for Academic Purposes), ar KLP holo Korean Language Program. Konta apnar jonno upojukto hobe, ta apnar lokkho o joggotar opor nirbhor korbe.',
      en: 'EAP (English for Academic Purposes) focuses on academic English preparation, whereas KLP is the Korean Language Program. The better fit depends on your study goals, background, and current intake rules.',
      short_bn: 'EAP ইংরেজি ভাষায় একাডেমিক প্রস্তুতির প্রোগ্রাম, আর KLP হলো Korean Language Program।',
      short_banglish: 'EAP English bhashay academic prostutir program, ar KLP holo Korean Language Program.',
      short_en: 'EAP focuses on English for Academic Purposes, while KLP is the Korean Language Program.'
    },
    {
      id: 'eap_info',
      re: /\beap\b/i,
      bn: 'EAP-এর অর্থ English for Academic Purposes। Hanseo University-এর এই প্রোগ্রামের বর্তমান ভর্তি শর্ত এবং এটি আপনার প্রোফাইলের জন্য উপযুক্ত কি না, তা আমাদের কাউন্সেলর নিশ্চিত করে জানাতে পারবেন।',
      banglish: 'EAP-er ortho English for Academic Purposes. Hanseo University-er ei program-er bortoman bhorti shorto ebong eti apnar jonno upojukto ki na, ta counselor nishchit kore janate parben.',
      en: 'EAP stands for English for Academic Purposes. A counselor can confirm Hanseo University’s current admission criteria for EAP and whether it matches your profile.',
      short_bn: 'EAP হলো English for Academic Purposes প্রোগ্রাম।',
      short_banglish: 'EAP holo English for Academic Purposes program.',
      short_en: 'EAP stands for English for Academic Purposes.'
    },
    {
      id: 'klp_info',
      re: /\bklp\b/i,
      bn: 'KLP বলতে Korean Language Program বোঝানো হয়। আপনি South Korea-তে কোরিয়ান ভাষা প্রোগ্রামে পড়তে চাইলে Hanseo University-এর বর্তমান ভর্তি শর্ত ও বিস্তারিত কাউন্সেলরের কাছ থেকে জেনে নিতে পারেন।',
      banglish: 'KLP bolte Korean Language Program bojhano hoy. Apni South Korea-te Korean Language Program-e porte chaile Hanseo University-er bortoman bhorti shorto jene nite paren.',
      en: 'KLP stands for Korean Language Program. If you want to study Korean in South Korea, our counselor can walk you through Hanseo University’s current entry requirements.',
      short_bn: 'KLP হলো Korean Language Program।',
      short_banglish: 'KLP holo Korean Language Program.',
      short_en: 'KLP stands for Korean Language Program.'
    },
    {
      id: 'hanseo_visa_chance',
      re: /hanseo.*(?:ভিসা|সম্ভাবনা|কেমন|chance|visa)|হানসিও.*ভিসা|(?:eap|klp).*(?:ভিসা\s*পাওয়ার|ভিসা\s*পাওয়ার|সম্ভাবনা|visa\s*chance)/i,
      bn: 'আমাদের এখন পর্যন্ত অভিজ্ঞতায় Hanseo University-এর EAP ও KLP প্রোগ্রামে ভালো ভিসার ফলাফল রয়েছে। তবে প্রত্যেক শিক্ষার্থীর প্রোফাইল আলাদা এবং চূড়ান্ত সিদ্ধান্ত Embassy নেয়।',
      banglish: 'Amader ekhon porjonto obhiggotay Hanseo University-er EAP o KLP program-e bhalo visar folafol royeche. Tobe prottek student-er profile alada ebong churanto siddhanto Embassy ney.',
      en: 'In our experience so far, Hanseo University’s EAP and KLP programs have shown strong visa outcomes. However, every student’s profile is assessed individually and the Embassy makes the final decision.',
      short_bn: 'Hanseo University-এর EAP ও KLP-তে আমাদের ভিসার অভিজ্ঞতা ভালো, তবে চূড়ান্ত সিদ্ধান্ত Embassy নেয়।',
      short_banglish: 'Hanseo University-er EAP o KLP-te amader visar obhiggota bhalo, tobe churanto siddhanto Embassy ney.',
      short_en: 'Our visa track record with Hanseo EAP and KLP is strong, though the Embassy decides each case individually.'
    },
    {
      id: 'hanseo_no_ielts',
      re: /(?:hanseo|হানসিও|eap|klp).*(?:ielts\s*(?:ছাড়া|ছাড়া|লাগে|নাই|নেই)|without\s*ielts|no\s*ielts|ielts\s*chara)|(?:without\s*ielts|ielts\s*(?:ছাড়া|ছাড়া|chara)).*(?:hanseo|হানসিও|eap|klp)/i,
      bn: 'নির্দিষ্ট EAP বা KLP intake-এর বর্তমান শর্ত অনুযায়ী IELTS-এর প্রয়োজনীয়তা ভিন্ন হতে পারে। IELTS ছাড়াই আবেদন করা যাবে কি না, তা আপনার নির্বাচিত প্রোগ্রাম ও বর্তমান intake-এর নিয়ম যাচাই করে নিশ্চিত করতে হবে।',
      banglish: 'Nirdishto EAP ba KLP intake-er bortoman shorto onujayi IELTS-er proyojoniyota bhinno hote pare. IELTS charai apply kora jabe ki na, ta bortoman intake-er niyom jachai kore nishchit korte hobe.',
      en: 'Depending on the current intake rules for Hanseo University’s EAP or KLP programs, IELTS requirements can vary, so a counselor will confirm whether your chosen intake allows applying without IELTS.',
      short_bn: 'নির্দিষ্ট EAP বা KLP intake-এর শর্ত অনুযায়ী IELTS ছাড়া সুযোগ থাকতে পারে, যা বর্তমান নিয়ম দেখে নিশ্চিত করতে হবে।',
      short_banglish: 'Nirdishto EAP ba KLP intake-er shorto onujayi IELTS chara sujog thakte pare, ja jachai kore dekhte hobe.',
      short_en: 'IELTS rules for EAP or KLP vary by intake, so a counselor will verify the current intake requirement.'
    },
    {
      id: 'hanseo_start',
      re: /(?:hanseo|হানসিও).*(?:ভর্তি|শুরু|আবেদন|কিভাবে|কীভাবে|apply|admit|admission|start)/i,
      bn: 'Hanseo University-তে আমরা বিশেষ করে EAP ও KLP প্রোগ্রাম নিয়ে শিক্ষার্থীদের গাইড করি। আপনার একাডেমিক প্রোফাইল অনুযায়ী উপযুক্ত প্রোগ্রাম আছে কি না দেখে কাউন্সেলর পরবর্তী ধাপ বুঝিয়ে দেবেন।',
      banglish: 'Hanseo University-te amra bishesh kore EAP o KLP program niye student-der guide kori. Apnar academic tottho dekhe counselor poroborti dhap bujhiye dite parben.',
      en: 'For Hanseo University, we primarily guide students on the EAP and KLP programs. Once we check your academic background, a counselor can walk you through the next steps.',
      short_bn: 'Hanseo University-তে আমরা মূলত EAP ও KLP প্রোগ্রামে প্রোফাইল যাচাই ও আবেদনে গাইড করি।',
      short_banglish: 'Hanseo University-te amra muloto EAP o KLP program-e profile jachai o application-e guide kori.',
      short_en: 'We guide students on Hanseo University’s EAP and KLP programs based on their academic profile.'
    },
    {
      id: 'focus_country',
      re: /কোন\s*(?:কোন\s*)?দেশে\s*কাজ\s*করেন|অন্য\s*(?:কোনো\s*)?দেশ|kon\s*deshe\s*kaj\s*koren|which\s*countr(?:y|ies)\s*do\s*you\s*(?:work|cover|handle)/i,
      bn: 'আমাদের মূল ফোকাস South Korea—বিশেষ করে সেখানে পড়তে আগ্রহী শিক্ষার্থীদের ইউনিভার্সিটি নির্বাচন, আবেদন ও ভিসা প্রস্তুতিতে আমরা সহায়তা করি। অন্য দেশের বিষয়ে বর্তমান সার্ভিস যাচাই ছাড়া আমরা অতিরিক্ত প্রতিশ্রুতি দিই না।',
      banglish: 'Amader mul focus South Korea—sekhane porte agrohi student-der university nirbachon, application o visa prostutite amra sohayota kori. Onno desher bishoye jachai chara amra otirikto protishruti dii na.',
      en: 'Our primary focus is South Korea—helping students select programs, apply, and prepare for their visa. We do not make commitments on other destinations without checking current service availability.',
      short_bn: 'আমাদের মূল ফোকাস South Korea-তে উচ্চশিক্ষা ও ভিসা প্রসেসিং সহায়তা।',
      short_banglish: 'Amader mul focus South Korea-te ucchoshikkha o visa processing sohayota.',
      short_en: 'Our primary focus is guiding students for higher education in South Korea.'
    },
    {
      id: 'other_universities',
      re: /অন্য\s*(?:কোনো\s*)?(?:ইউনিভার্সিটি|বিশ্ববিদ্যালয়|বিশ্ববিদ্যালয়)|আর\s*কোন\s*ইউনিভার্সিটি|onno\s*university|other\s*universit(?:y|ies)/i,
      bn: 'জি, আপনার যোগ্যতা, বাজেট এবং পছন্দের প্রোগ্রাম অনুযায়ী South Korea-র অন্য ইউনিভার্সিটির অপশনও যাচাই করা যেতে পারে। তবে কোনটা সবচেয়ে উপযুক্ত হবে, তা আপনার প্রোফাইল দেখেই বলা ভালো।',
      banglish: 'Ji, apnar joggota, budget o pochonder program onujayi South Korea-r onno university-r option-o jachai kora jete pare. Tobe konta upojukto hobe, ta profile dekhei bola bhalo.',
      en: 'Yes, we can also check other South Korean universities based on your grades, budget, and program goals once we review your profile.',
      short_bn: 'জি, আপনার প্রোফাইল ও বাজেট অনুযায়ী South Korea-র অন্য ইউনিভার্সিটির অপশনও দেখা যাবে।',
      short_banglish: 'Ji, apnar profile o budget onujayi South Korea-r onno university-r option-o dekha jabe.',
      short_en: 'Yes, other South Korean university options can also be checked based on your profile and budget.'
    },

    // --- Category 3: Visa Rejection, Bank Statement, Timeline (Q22-Q26) -----
    {
      id: 'prior_rejection',
      re: /রিজেক্ট\s*(?:হয়েছে|হয়েছে|হইছে)|আগে.*ভিসা\s*(?:রিজেক্ট|পাইনি|হয়নি|হয়নি)|visa\s*(?:was\s*)?rejected|previous\s*refusal|refused\s*before|age.*reject/i,
      bn: 'প্রথমে আগের ভিসা রিজেকশনের কারণটা ভালোভাবে বুঝতে হবে। আপনার রিজেকশন লেটার এবং বর্তমান প্রোফাইল পর্যালোচনা করে আমাদের কাউন্সেলর পরবর্তী করণীয় ঠিক করতে সাহায্য করতে পারবেন।',
      banglish: 'Prothome ager visa rejection-er karonta bhalovabe bujhte hobe. Apnar rejection letter ebong bortoman profile porjalochona kore amader counselor poroborti podokkhep thik korte parben.',
      en: 'First we need to understand the reason behind the earlier refusal. Our counselor can review your rejection letter alongside your current profile to advise on realistic next steps.',
      short_bn: 'আগের রিজেকশন লেটার ও বর্তমান প্রোফাইল পর্যালোচনা করে কাউন্সেলর পরবর্তী পদক্ষেপ জানাতে পারবেন।',
      short_banglish: 'Ager rejection letter o bortoman profile dekhe counselor poroborti podokkhep janate parben.',
      short_en: 'A counselor will need to review your previous refusal letter and current profile to advise properly.'
    },
    {
      id: 'bank_statement',
      re: /ব্যাংক\s*স্টেটমেন্ট|আর্থিক\s*সক্ষমতা|স্পন্সর|ব্যাংক\s*ব্যালেন্স|solvency|slovency|সলভেন্সি|সলভেন্সী|ফিক্সড\s*ডিপোজিট|fixed\s*deposit|bank\s*statement|bank\s*balance|financial\s*proof|bank\s*ready|ব্যাংক\s*রেডি|sponsor\s*lagbe|bank\s*e\s*taka/i,
      bn: 'South Korea-তে স্টুডেন্ট ভিসার জন্য সাধারণত আর্থিক সক্ষমতার প্রমাণ বা ব্যাংক স্টেটমেন্ট প্রয়োজন হয়। ঠিক কত টাকা ও কোন ডকুমেন্ট লাগবে, তা আপনার প্রোগ্রাম ও বর্তমান নিয়ম অনুযায়ী যাচাই করতে হবে।',
      banglish: 'South Korea-te student visar jonno sadharonoto arthik sokkhomotar proman ba bank statement proyojon hoy. Thik ki poriman ortho o kon document lagbe, ta bortoman niyom o program onujayi jachai korte hobe.',
      en: 'Student visas for South Korea generally require proof of financial capacity such as a bank statement. The exact amount and paperwork depend on your chosen program and current Embassy rules.',
      short_bn: 'স্টুডেন্ট ভিসার জন্য সাধারণত ব্যাংক স্টেটমেন্ট প্রয়োজন হয়; সঠিক পরিমাণ প্রোগ্রাম অনুযায়ী যাচাই করতে হবে।',
      short_banglish: 'Student visar jonno sadharonoto bank statement lage; sothik poriman program onujayi jachai korte hobe.',
      short_en: 'Proof of funds is generally required for a South Korea student visa, with exact amounts depending on the program.'
    },
    {
      id: 'visa_processing_time',
      re: /ভিসা\s*(?:পেতে|হতে)\s*কত\s*(?:দিন|সময়|সময়|মাস)|কত\s*দিন\s*লাগে\s*ভিসা|visa.*how\s*(?:long|many\s*days)|visa\s*processing\s*time|koto\s*din\s*lage.*visa/i,
      bn: 'ভিসা প্রসেসিংয়ের সময় Embassy-র কাজের চাপ, আবেদনকারীর পরিস্থিতি এবং সংশ্লিষ্ট নিয়মের ওপর নির্ভর করে। তাই নির্দিষ্ট দিনক্ষণ নিশ্চিত করে না বলে আপনার intake অনুযায়ী হাতে সময় রেখে পরিকল্পনা করাই ভালো।',
      banglish: 'Visa processing-er somoy Embassy-r kajer chap o niyomer opor nirbhor kore, tai nirdishto somoy nishchit kore bola sombhob noy. Apnar intake onujayi hate somoy rekhe porikolpona kora bhalo.',
      en: 'Visa processing time depends on Embassy workload and current rules, so an exact number of days cannot be guaranteed—planning early around your target intake is best.',
      short_bn: 'ভিসা প্রসেসিংয়ের সময় Embassy-র কাজের চাপের ওপর নির্ভর করে, তাই নির্দিষ্ট দিন নিশ্চিত করে বলা যায় না।',
      short_banglish: 'Visa processing-er somoy Embassy-r kajer chaper opor nirbhor kore, tai nirdishto din bola jay na.',
      short_en: 'Embassy processing times vary with workload, so an exact duration cannot be guaranteed.'
    },
    {
      id: 'refund_policy',
      re: /টাকা\s*ফেরত|রিফান্ড|ভিসা\s*না\s*হলে\s*(?:টাকা|কি|কী)|refund|money\s*back|taka\s*ferot|visa\s*na\s*hole/i,
      bn: 'ভিসার সিদ্ধান্ত Embassy নেয়, আর ভিসা না হলে অর্থ ফেরত বা পরবর্তী পদক্ষেপ আপনার নির্বাচিত সার্ভিস ও প্রযোজ্য রিফান্ড পলিসির ওপর নির্ভর করবে। নিশ্চিত না হয়ে আমি কোনো প্রতিশ্রুতি দিতে চাই না—পেমেন্টের আগে লিখিত শর্তগুলো দেখে নেবেন।',
      banglish: 'Visar siddhanto Embassy ney, ar visa na hole taka ferot pawa jabe ki na seta apnar nirbachito service o refund policy-r opor nirbhor korbe. Payment-er age likhito shortogulo porishkarvabe dekhe neben.',
      en: 'Because the Embassy decides on visas, any refund if a visa is refused depends on your selected service package and written refund policy—please review the written terms with a counselor before paying.',
      short_bn: 'রিফান্ডের বিষয়টি আপনার সার্ভিস প্যাকেজ ও লিখিত রিফান্ড পলিসির ওপর নির্ভর করে—পেমেন্টের আগে লিখিত শর্ত দেখে নেবেন।',
      short_banglish: 'Refund-er bishoyti apnar service package o likhito refund policy-r opor nirbhor kore—payment-er age dekhe neben.',
      short_en: 'Refunds depend on your chosen service package and written refund policy, which you should review before payment.'
    },
    {
      id: 'will_i_get_visa',
      re: /আমার\s*(?:কি\s*)?ভিসা\s*হবে|ভিসা\s*পাব\s*তো|amar\s*(?:ki\s*)?visa\s*hobe|will\s*i\s*get\s*(?:a|the)\s*visa/i,
      bn: 'আপনার ভিসা নিশ্চিত হবে কি না, তা আগে থেকে বলা সম্ভব নয় কারণ চূড়ান্ত সিদ্ধান্ত Embassy নেয়। তবে আপনার একাডেমিক রেজাল্ট, স্টাডি গ্যাপ ও আর্থিক কাগজপত্র দেখে সম্ভাব্য বিষয়গুলো মূল্যায়ন করা যায়।',
      banglish: 'Apnar visa nishchit hobe ki na, seta age theke bola sombhob noy karon siddhanto Embassy ney. Tobe apnar result, study gap o financial document dekhe sombhabona mullayon kora jay.',
      en: 'No one can guarantee a visa in advance since the Embassy makes that decision, but we can assess your realistic prospects once we check your grades, study gap, and financial readiness.',
      short_bn: 'ভিসা আগে থেকে নিশ্চিত বলা যায় না, তবে রেজাল্ট ও প্রোফাইল দেখে সম্ভাবনা মূল্যায়ন করা যায়।',
      short_banglish: 'Visa age theke nishchit bola jay na, tobe result o profile dekhe sombhabona mullayon kora jay.',
      short_en: 'A visa cannot be guaranteed upfront, though we can evaluate your profile and realistic prospects.'
    },

    // --- Category 4: Academic Eligibility Objections (Q27-Q33) --------------
    {
      id: 'low_cgpa',
      re: /(?:cgpa|gpa|রেজাল্ট|ফলাফল|গ্রেড)\s*(?:খুব\s*)?(?:কম|খারাপ|ভালো\s*না)|কম\s*(?:cgpa|gpa|রেজাল্ট)|low\s*(?:cgpa|gpa|grade|marks)|poor\s*(?:result|grade|cgpa)|result\s*(?:kom|bhalo\s*na|kharap)|(?:cgpa|gpa)\s*kom/i,
      bn: 'চিন্তা করবেন না—CGPA বা রেজাল্ট কম হলেই যে সব সুযোগ বন্ধ, তা নয়। ইউনিভার্সিটি ও প্রোগ্রামভেদে শর্ত আলাদা হয়, তাই আপনার পুরো প্রোফাইল দেখে বাস্তবসম্মত অপশন যাচাই করা যাবে।',
      banglish: 'Chinta korben na—CGPA ba result kom holei je sob sujog bondho, ta noy. University o program-bhede shorto alada hoy, tai apnar puro profile dekhe realistic option jachai kora jabe.',
      en: 'Do not worry—a lower GPA or CGPA does not close every door. Requirements vary across universities and programs, so we can check realistic options once we see your full profile.',
      short_bn: 'রেজাল্ট কম হলেই সব সুযোগ বন্ধ নয়; প্রোফাইল দেখে উপযুক্ত প্রোগ্রাম যাচাই করা যাবে।',
      short_banglish: 'Result kom holei sob sujog bondho noy; profile dekhe upojukto program jachai kora jabe.',
      short_en: 'A lower GPA does not close every option—we can check suitable programs once we see your profile.'
    },
    {
      id: 'study_gap',
      re: /স্টাডি\s*গ্যাপ|পড়াশোনায়\s*গ্যাপ|পড়াশোনায়\s*গ্যাপ|গ্যাপ\s*আছে|বিরতি|study\s*gap|gap\s*ache|year\s*gap|education\s*gap/i,
      bn: 'স্টাডি গ্যাপ থাকলে সেটি কত বছরের, কী কারণে হয়েছে এবং ওই সময়ে কী করেছেন তা গুরুত্বপূর্ণ। ইউনিভার্সিটি ও ভিসার শর্ত অনুযায়ী বিষয়টি মূল্যায়ন করে সম্ভাব্য অপশন দেখা যাবে।',
      banglish: 'Study gap thakle seti koto bochorer, ki karone hoyeche ebong oi somoye ki korechen ta guruttopurno. University o visar shorto onujayi bishoyti mullayon kore option dekha jabe.',
      en: 'When there is a study gap, how long it is and what you did during that time matter for university and visa review—we can evaluate your options once we have your passing year and grades.',
      short_bn: 'স্টাডি গ্যাপের কারণ ও সময়কাল দেখে ইউনিভার্সিটি ও ভিসার শর্ত অনুযায়ী অপশন মূল্যায়ন করা যায়।',
      short_banglish: 'Study gap-er karon o somoykal dekhe university o visar shorto onujayi option mullayon kora jay.',
      short_en: 'A study gap is evaluated based on its length and reason against each university’s criteria.'
    },
    {
      id: 'age_limit',
      re: /বয়স\s*বেশি|বয়স\s*বেশি|বয়স\s*কত|বয়স\s*সীমা|age\s*(?:limit|problem|issue|high|too\s*old)|boyosh\s*(?:beshi|koto)/i,
      bn: 'বয়সের বিষয়টি ইউনিভার্সিটি, প্রোগ্রাম এবং ভিসা মূল্যায়নের ওপর নির্ভর করে। আপনার জন্মসাল ও শিক্ষাগত যোগ্যতা জানালে কোন অপশনগুলো উপযুক্ত হতে পারে তা যাচাই করা যাবে।',
      banglish: 'Boyosh-er bishoyti university, program ebong visa mullayoner opor nirbhor kore. Apnar jonmo tarikh o shikkha-goto joggota janale sombhabbo option jachai kora jabe.',
      en: 'Age limits depend on the university, program level, and visa assessment. Once we know your date of birth and academic background, we can check which options fit.',
      short_bn: 'বয়সের শর্ত ইউনিভার্সিটি ও প্রোগ্রামভেদে আলাদা হয়, যা আপনার জন্মতারিখ ও যোগ্যতা দেখে যাচাই করা যায়।',
      short_banglish: 'Boyosh-er shorto university o program-bhede alada hoy, ja apnar jonmo tarikh dekhe jachai kora jay.',
      short_en: 'Age criteria vary by university and program, which we can check using your date of birth and qualifications.'
    },
    {
      id: 'no_ielts',
      re: /ielts\s*(?:নাই|নেই|ছাড়া|ছাড়া).*সুযোগ|ielts\s*না\s*থাকলে|without\s*ielts|no\s*ielts.*(?:chance|possible|option)|ielts\s*chara\s*(?:jawa|sujog|apply)/i,
      bn: 'IELTS না থাকলেও কিছু প্রোগ্রামে (বিশেষ করে নির্দিষ্ট EAP বা KLP intake-এ) আবেদনের সুযোগ থাকতে পারে, তবে সব ইউনিভার্সিটির নিয়ম এক নয়। বর্তমান শর্ত যাচাই করে আপনার জন্য উপযুক্ত অপশন দেখা যাবে।',
      banglish: 'IELTS na thakleo kichu program-e (bishesh kore nirdishto EAP ba KLP intake-e) sujog thakte pare, tobe sob university-r niyom ek noy. Bortoman shorto jachai kore upojukto option dekha jabe.',
      en: 'Even without IELTS, certain programs—especially specific EAP or KLP intakes—may still be an option, though rules vary by university and intake.',
      short_bn: 'IELTS না থাকলেও কিছু EAP বা KLP প্রোগ্রামে সুযোগ থাকতে পারে, তবে intake অনুযায়ী নিয়ম যাচাই করতে হয়।',
      short_banglish: 'IELTS na thakleo kichu EAP ba KLP program-e sujog thakte pare, tobe intake onujayi jachai korte hoy.',
      short_en: 'Some programs like specific EAP or KLP intakes can work without IELTS, depending on current intake rules.'
    },
    {
      id: 'after_hsc',
      re: /hsc\s*(?:শেষ\s*করে|পাস\s*করে|এর\s*পর|পরে).*জেতে|hsc.*korea\s*jete\s*parbo|after\s*hsc.*(?:study|go|korea)/i,
      bn: 'জি, HSC-এর পর Hanseo University-এর EAP বা KLP-সহ Bachelor প্রোগ্রামে আবেদনের সুযোগ থাকতে পারে, তবে বর্তমান যোগ্যতার শর্ত যাচাই করতে হবে।',
      banglish: 'Ji, HSC-er por Hanseo University-er EAP ba KLP-soho Bachelor program-e apply korar sujog thakte pare, tobe bortoman joggotar shorto jachai korte hobe.',
      en: 'Yes, after HSC there are pathways including Hanseo University’s EAP or KLP as well as Bachelor’s programs, subject to meeting the current entry criteria.',
      short_bn: 'জি, HSC-এর পর যোগ্যতা অনুযায়ী EAP, KLP বা Bachelor প্রোগ্রামে আবেদনের সুযোগ থাকে।',
      short_banglish: 'Ji, HSC-er por joggota onujayi EAP, KLP ba Bachelor program-e apply korar sujog thake.',
      short_en: 'Yes, after HSC you can explore EAP, KLP, or Bachelor’s programs depending on your results.'
    },
    {
      id: 'bachelor_to_masters',
      re: /bachelor\s*(?:শেষ\s*করে|পাস\s*করে).*master|ব্যাচেলর\s*শেষ\s*করে\s*মাস্টার্স|master'?s\s*korte\s*chai.*bachelor/i,
      bn: 'অবশ্যই, Bachelor শেষ করে South Korea-তে Master’s প্রোগ্রামের ভালো অপশন খুঁজে দেখা যেতে পারে।',
      banglish: 'Obosshoi, Bachelor sesh kore South Korea-te Master’s program-er bhalo option khuje dekha jete pare.',
      en: 'Certainly—after completing a Bachelor’s degree, we can check suitable Master’s programs across South Korean universities.',
      short_bn: 'অবশ্যই, Bachelor-এর পর South Korea-তে Master’s প্রোগ্রামের অপশন যাচাই করা যাবে।',
      short_banglish: 'Obosshoi, Bachelor-er por South Korea-te Master’s program-er option jachai kora jabe.',
      short_en: 'Certainly—we can explore South Korea Master’s options tailored to your Bachelor’s background.'
    },

    // --- Category 5: Cost, Service Charge & Comparisons (Q34-Q40) -----------
    {
      id: 'service_charge',
      re: /সার্ভিস\s*চার্জ|এজেন্সি\s*(?:ফি|চার্জ)|আপনাদের\s*(?:চার্জ|ফি)\s*কত|service\s*(?:charge|fee)|agency\s*(?:fee|charge)|apnader\s*(?:charge|fee)/i,
      bn: 'আমাদের সার্ভিস চার্জ ইউনিভার্সিটি ও প্রোগ্রাম অনুযায়ী আলাদা হতে পারে। আপনি Hanseo University-এর EAP, KLP নাকি অন্য প্রোগ্রামে আগ্রহী তা জানালে কাউন্সেলর নির্দিষ্ট চার্জ জানিয়ে দেবেন।',
      banglish: 'Amader service charge university o program onujayi alada hote pare. Apni Hanseo University-er EAP, KLP naki onno program-e interested janale counselor nirdishto charge janate parben.',
      en: 'Our service charge varies depending on the university and program. Once we know whether you are looking at Hanseo’s EAP, KLP, or a degree program, a counselor will share the exact charge.',
      short_bn: 'আমাদের সার্ভিস চার্জ ইউনিভার্সিটি ও প্রোগ্রামভেদে আলাদা হয়, যা কাউন্সেলর নির্দিষ্ট করে জানাবেন।',
      short_banglish: 'Amader service charge university o program-bhede alada hoy, ja counselor nirdishto kore janaben.',
      short_en: 'Our service charge varies by university and program, and a counselor will share the exact figure.'
    },
    {
      id: 'cheaper_agency',
      re: /অন্য\s*(?:এজেন্সি|প্রতিষ্ঠান)\s*কম|কমে\s*করছে|onno\s*agency\s*kom|other\s*agenc(?:y|ies)\s*(?:charge|take)\s*less|cheaper\s*agency/i,
      bn: 'অবশ্যই, আপনি অন্য প্রতিষ্ঠানের সঙ্গে তুলনা করে দেখতে পারেন। শুধু চার্জ নয়—কোন কোন সার্ভিস অন্তর্ভুক্ত, অতিরিক্ত কোনো খরচ আছে কি না এবং লিখিত রিফান্ডের নিয়ম কী, সেগুলোও মিলিয়ে দেখবেন।',
      banglish: 'Obosshoi, apni onno protishthaner sathe tulona kore dekhte paren. Shudhu charge noy—kon kon service ontorbhukto, otirikto khoroch ache ki na ebong refund-er niyom ki, segulo-o miliye dekhben.',
      en: 'Of course—comparing agencies is wise. Beyond the headline fee, be sure to compare which services are included, whether there are hidden extras, and what the written refund terms say.',
      short_bn: 'অন্যদের সঙ্গে তুলনার সময় চার্জের পাশাপাশি অন্তর্ভুক্ত সার্ভিস ও রিফান্ড শর্তগুলোও মিলিয়ে দেখবেন।',
      short_banglish: 'Onnoder sathe tulonar somoy charge-er pashapashi ontorbhukto service o refund shortogulo-o miliye dekhben.',
      short_en: 'When comparing agencies, check included services, extra costs, and written refund terms alongside the fee.'
    },
    {
      id: 'why_high_fee',
      re: /এত\s*টাকা\s*(?:কেন|দিতে\s*হবে\s*কেন)|চার্জ\s*(?:এত\s*)?বেশি\s*কেন|eto\s*taka\s*keno|why\s*(?:so\s*much|so\s*expensive|charge\s*so\s*much)/i,
      bn: 'আপনার প্রশ্নটা যৌক্তিক। কোন কোন সার্ভিসের জন্য চার্জ প্রযোজ্য, প্যাকেজে কী কী অন্তর্ভুক্ত এবং আলাদা খরচ আছে কি না—সব বিস্তারিত বুঝে তারপর সিদ্ধান্ত নেবেন।',
      banglish: 'Apnar proshnota jouktik. Kon kon service-er jonno charge projojjo, ki ki ontorbhukto ebong alada khoroch ache ki na—sob bistarito bujhe tarpor siddhanto neben.',
      en: 'That is a fair question—you can review a full breakdown of what services are covered, any separate third-party costs, and all terms before making any decision.',
      short_bn: 'কোন কোন সার্ভিস অন্তর্ভুক্ত এবং আলাদা খরচ আছে কি না, সব বিস্তারিত বুঝে তারপর সিদ্ধান্ত নিতে পারবেন।',
      short_banglish: 'Kon kon service ontorbhukto ebong alada khoroch ache ki na, sob bujhe tarpor siddhanto nite parben.',
      short_en: 'You can review the exact breakdown of included services and separate costs before deciding.'
    },
    {
      id: 'upfront_payment',
      re: /আগে\s*(?:কি\s*)?টাকা\s*দিতে|অগ্রিম\s*টাকা|আগে\s*পেমেন্ট|age\s*(?:ki\s*)?(?:taka|payment)|pay\s*(?:upfront|in\s*advance|before\s*visa|first)/i,
      bn: 'পেমেন্টের ধাপ নির্দিষ্ট সার্ভিস ও প্রসেসের ওপর নির্ভর করে। কখন, কত টাকা এবং কোন খাতে দিতে হবে—সেটা পেমেন্টের আগে কাউন্সেলরের কাছ থেকে পরিষ্কারভাবে জেনে নেবেন।',
      banglish: 'Payment-er dhap nirdishto service o process-er opor nirbhor kore. Kokhon, koto taka ebong kon khate dite hobe, seta counselor-er kach theke porishkarvabe jene neben.',
      en: 'Payment stages depend on the specific program and process. A counselor will explain clearly how much is due at each stage and for which item before you commit.',
      short_bn: 'পেমেন্টের ধাপ সার্ভিস অনুযায়ী ঠিক হয়—কখন কোন খাতে কত দিতে হবে তা কাউন্সেলর আগে পরিষ্কার করে জানাবেন।',
      short_banglish: 'Payment-er dhap service onujayi thik hoy—kokhon kon khate koto dite hobe ta counselor age janaben.',
      short_en: 'Payment stages depend on the program, and a counselor will outline every stage clearly beforehand.'
    },
    {
      id: 'is_service_free',
      re: /সার্ভিস\s*(?:কি\s*)?ফ্রি|ফ্রি\s*(?:কি\s*না|কাউন্সেলিং|সার্ভিস)|service\s*(?:ki\s*)?free|free\s*(?:service|consultation|counseling)/i,
      bn: 'সব সার্ভিস ফ্রি নয়—প্রাথমিক তথ্য ও পরামর্শ নিতে পারেন, তবে আবেদন ও পরবর্তী সার্ভিসের খরচ প্রোগ্রামভেদে আলাদা হয়। কোন সার্ভিসে কত খরচ হবে তা কাউন্সেলর পরিষ্কারভাবে জানাতে পারবেন।',
      banglish: 'Sob service free noy—prathomik poramorsho nite paren, tobe application o onnanno service-er khoroch alada hote pare. Kon service-e koto khoroch hobe ta counselor janate parben.',
      en: 'Not all services are free—initial guidance is available, while full application services carry program-specific fees that a counselor will explain upfront.',
      short_bn: 'প্রাথমিক পরামর্শ নেওয়া গেলেও সব সার্ভিস ফ্রি নয়; প্রোগ্রাম অনুযায়ী খরচ কাউন্সেলর জানাবেন।',
      short_banglish: 'Prathomik poramorsho newa geleo sob service free noy; program onujayi khoroch counselor janaben.',
      short_en: 'Initial guidance is free, while full application processing fees vary by program and will be shared upfront.'
    },
    {
      id: 'fees',
      re: /মোট\s*কত\s*টাকা|কত\s*(?:টাকা\s*)?(?:লাগবে|খরচ)|টিউশন|ফি|খরচ\s*কত|tuition|fees?\b|total\s*cost|how\s*much.*(?:cost|money|need)|koto\s*(?:taka|khoroch)|khoroch/i,
      bn: 'মোট খরচের মধ্যে প্রোগ্রামভেদে টিউশন ফি, আবেদন ফি, ডকুমেন্ট ও ভিসাসংক্রান্ত খরচ এবং বিমানভাড়া অন্তর্ভুক্ত থাকে। আপনার পছন্দের প্রোগ্রাম জানালে কাউন্সেলর আনুমানিক খরচের হিসাব দিতে পারবেন।',
      banglish: 'Mot khorocher moddhe program-bhede tuition fee, application fee, document o visa khoroch ebong airfare thakte pare. Apnar nirbachito program janale counselor anumanik hisab dite parben.',
      en: 'Total costs include tuition, application fees, documentation, visa charges, and airfare depending on the university and program. Once we check your program fit, a counselor will share an accurate estimate.',
      short_bn: 'মোট খরচ (টিউশন, আবেদন, ভিসা ও বিমানভাড়া) প্রোগ্রামভেদে আলাদা হয়, যা কাউন্সেলর আপনার প্রোফাইল দেখে জানাবেন।',
      short_banglish: 'Mot khoroch (tuition, application, visa o airfare) program-bhede alada hoy, ja counselor profile dekhe janaben.',
      short_en: 'Total costs (tuition, application, visa, and travel) vary by program, and a counselor will share exact estimates.'
    },

    // --- Category 6: Documents & Passport (Q41-Q43) -------------------------
    {
      id: 'no_passport',
      re: /পাসপোর্ট\s*(?:নাই|নেই|করিনি|হয়নি|হয়নি)|পাসপোর্ট\s*ছাড়া|passport\s*(?:nai|nei|kori\s*nai|hoyni|chara)|no\s*passport|don'?t\s*have\s*(?:a\s*)?passport/i,
      bn: 'কোনো সমস্যা নেই—পাসপোর্ট না থাকলেও এখনই প্রাথমিক পরামর্শ ও যোগ্যতা যাচাই করতে পারবেন। তবে আবেদন বা ভিসার নির্দিষ্ট ধাপে পাসপোর্ট লাগবে, তাই আপনার পরিকল্পনা অনুযায়ী কখন করতে হবে তা বুঝিয়ে দেওয়া যাবে।',
      banglish: 'Kono somossa nei—passport na thakleo ekhoni prathomik poramorsho nite parben. Tobe application ba visar nirdishto dhape passport lagbe, tai kokhon korte hobe ta bujhiye dewa jabe.',
      en: 'No problem at all—you can get initial counseling and check eligibility right now without a passport, and we will guide you on when to apply for one before the formal application stage.',
      short_bn: 'কোনো সমস্যা নেই, পাসপোর্ট ছাড়াও এখন প্রাথমিক যোগ্যতা যাচাই ও পরামর্শ নিতে পারবেন।',
      short_banglish: 'Kono somossa nei, passport charao ekhon prathomik joggota jachai o poramorsho nite parben.',
      short_en: 'No problem—you can start initial counseling now and arrange your passport before formal submission.'
    },
    {
      id: 'doc_preparation',
      re: /সব\s*ডকুমেন্ট\s*(?:কি\s*)?(?:তৈরি|রেডি)\s*করে\s*(?:দেবেন|দিবেন)|কাগজপত্র.*তৈরি\s*করে|prepare\s*(?:all\s*)?(?:my\s*)?documents|sob\s*document.*(?:toiri|ready)/i,
      bn: 'আমরা আবেদনসংক্রান্ত ডকুমেন্টের তালিকা ও প্রস্তুতির বিষয়ে গাইড করি। নির্দিষ্ট প্যাকেজে কোন সহায়তা অন্তর্ভুক্ত তা কাউন্সেলর জানাবেন, তবে সব তথ্য অবশ্যই আপনার সঠিক ও যাচাইযোগ্য হতে হবে।',
      banglish: 'Amra application-er document checklist o prostutir bishoye guide kori. Kon sahajjo package-e ontorbhukto ta counselor janaben, tobe sob tottho obosshoi sothik hote hobe.',
      en: 'We guide you on the full document checklist and preparation process; a counselor will confirm what your package covers, while all personal records must be genuine and accurate.',
      short_bn: 'আমরা ডকুমেন্ট চেকলিস্ট ও প্রস্তুতিতে গাইড করি, তবে সব তথ্য অবশ্যই সঠিক হতে হবে।',
      short_banglish: 'Amra document checklist o prostutite guide kori, tobe sob tottho obosshoi sothik hote hobe.',
      short_en: 'We guide you through the document checklist and formatting using your genuine records.'
    },
    {
      id: 'required_documents',
      re: /কী\s*কী\s*(?:ডকুমেন্ট|কাগজ|কাগজপত্র)|কি\s*কি\s*(?:ডকুমেন্ট|কাগজ)|ডকুমেন্ট\s*লাগবে|what\s*documents|required\s*documents|ki\s*ki\s*(?:document|kagoj)|documents?\s*(?:list|checklist)|document\s*(?:ki\s*ki|list|checklist)|(?:ki\s*ki|kon\s*kon)\s*document|ডকুমেন্ট\s*(?:চেকলিস্ট|লিস্ট)|document\s*checklist/i,
      bn: 'সাধারণত পাসপোর্ট, একাডেমিক সার্টিফিকেট ও ট্রান্সক্রিপ্ট এবং আর্থিক সক্ষমতার প্রমাণসহ কিছু ডকুমেন্ট প্রয়োজন হয়। আপনার নির্বাচিত প্রোগ্রাম ও বর্তমান নিয়ম অনুযায়ী সঠিক তালিকা নিশ্চিত করা হবে।',
      banglish: 'Sadharonoto passport, academic certificate o transcript ebong arthik sokkhomotar proman-soho kichu document proyojon hoy. Sothik talika apnar program onujayi nishchit kora hobe.',
      en: 'Typically you will need a passport, academic certificates and transcripts, and financial proof, with the exact checklist confirmed for your chosen program and intake.',
      short_bn: 'সাধারণত পাসপোর্ট, একাডেমিক সার্টিফিকেট-ট্রান্সক্রিপ্ট ও আর্থিক সক্ষমতার ডকুমেন্ট প্রয়োজন হয়।',
      short_banglish: 'Sadharonoto passport, academic certificate-transcript o financial proof document proyojon hoy.',
      short_en: 'You generally need a passport, academic transcripts/certificates, and financial proof.'
    },

    // --- Category 8 & Rule 6: Info-Only / Browsing & Polite Exit (Q49, Q50) --
    {
      id: 'info_only',
      softLead: true,
      re: /শুধু\s*তথ্য\s*জানতে|এখনই?\s*(?:যাব|আবেদন\s*করব)\s*না|পরে\s*যাব|just\s*(?:want\s*)?(?:info|information|exploring|looking|checking)|not\s*(?:going|applying)\s*(?:right\s*)?now|shudhu\s*(?:tottho|info|jante)|ekhoni?\s*jabo\s*na/i,
      bn: 'অবশ্যই, আগে সব তথ্য জেনে নেওয়াই ভালো। আপনি South Korea-তে কোন প্রোগ্রাম নিয়ে জানতে চাচ্ছেন—EAP নাকি KLP?',
      banglish: 'Obosshoi, age sob tottho jene newai bhalo. Apni South Korea-te kon program niye jante chacchen—EAP naki KLP?',
      en: 'Of course—gathering clear information first is always best. Are you mainly curious about South Korea’s EAP program, KLP, or a degree program?',
      short_bn: 'অবশ্যই, আগে তথ্য জেনে নেওয়াই ভালো।',
      short_banglish: 'Obosshoi, age tottho jene newai bhalo.',
      short_en: 'Of course—it is always best to explore the information first.'
    },
    {
      id: 'not_interested',
      closingOnly: true,
      re: /^(?:আচ্ছা\s*)?(?:ধন্যবাদ[,। ]*)?(?:আমি\s*)?(?:পরে\s*জানাব|এখন\s*লাগবে\s*না|আগ্রহী\s*না|আগ্রহী\s*নই|থাক\s*এখন)[.!। ]*$|^(?:thanks[, ]*)?(?:i'?ll\s*let\s*you\s*know\s*later|not\s*interested(?:\s*right\s*now)?|maybe\s*later|no\s*thanks)[.! ]*$|^(?:achha\s*)?(?:dhonnobad[, ]*)?(?:ami\s*)?(?:pore\s*janabo|ekhon\s*lagbe\s*na|interested\s*na)[.! ]*$/i,
      bn: 'অবশ্যই, কোনো তাড়া নেই। ভবিষ্যতে South Korea-তে পড়াশোনা নিয়ে যেকোনো তথ্য লাগলে মেসেজ দেবেন অথবা শ্যামলী স্কয়ারের ৮ম তলায় আমাদের অফিসে আসতে পারেন—শুভকামনা!',
      banglish: 'Obosshoi, kono tara nei. Bhobishyote South Korea-te porashona niye jekono tottho lagle message deben othoba Shyamoli Square-er 8th floor-e amader office-e ashte paren—shubhokamona!',
      en: 'Of course, no rush at all. Feel free to message us anytime in the future or visit our office at Shyamoli Square (8th floor) whenever you need guidance—best wishes!'
    },

    // --- Remaining core & legacy study topics (Q10, Q18, Q19, scholarships...)
    {
      id: 'how_to_start',
      re: /কী\s*করতে\s*হবে|কিভাবে\s*শুরু|কীভাবে\s*শুরু|প্রসেস\s*(?:কী|কি)|how\s*(?:to|do\s*i)\s*(?:start|apply|begin)|kivabe\s*(?:shuru|apply)\s*korbo|ki\s*korte\s*hobe/i,
      bn: 'খুব ভালো। প্রথমে আপনার পছন্দের প্রোগ্রাম ও একাডেমিক যোগ্যতা জেনে নিলে প্রোফাইল অনুযায়ী উপযুক্ত ইউনিভার্সিটি ও পরবর্তী ধাপ ঠিক করা সহজ হবে।',
      banglish: 'Khub bhalo. Prothome apnar pochonder program o academic joggota jene nile profile onujayi upojukto university o poroborti dhap thik kora sohoj hobe.',
      en: 'Glad to help you get started. Once we check your preferred program and academic background, we can match suitable South Korean options and outline the next steps.',
      short_bn: 'প্রথমে আপনার একাডেমিক প্রোফাইল ও পছন্দের প্রোগ্রাম জেনে উপযুক্ত অপশন যাচাই করা হবে।',
      short_banglish: 'Prothome apnar academic profile o pochonder program jene upojukto option jachai kora hobe.',
      short_en: 'We start by checking your academic background and preferred program to match suitable options.'
    },
    {
      id: 'deadline',
      re: /ডেডলাইন|শেষ\s*তারিখ|লাস্ট\s*ডেট|কবে\s*শেষ|deadline|last\s*date|apply\s*by|closing\s*date|sesh\s*tarikh|kobe\s*porjonto|শেষ\s*সময়|শেষ\s*সময়/i,
      bn: 'আবেদনের শেষ তারিখ বা ডেডলাইন ইউনিভার্সিটি ও নির্দিষ্ট intake অনুযায়ী পরিবর্তিত হয়। ভুল তারিখ দেওয়ার চেয়ে আপনার পছন্দের প্রোগ্রাম জেনে কাউন্সেলরের মাধ্যমে বর্তমান অফিসিয়াল ডেডলাইন যাচাই করাই ভালো।',
      banglish: 'Application-er deadline university o nirdishto intake onujayi poribortito hoy. Bhul tarikh dewar cheye bortoman intake-er official deadline counselor-er madhyome jachai kore newa bhalo.',
      en: 'Application deadlines vary by university and intake. Rather than guessing a date, a counselor will verify the official deadline for your target intake and shortlist.',
      short_bn: 'ডেডলাইন intake ও ইউনিভার্সিটি অনুযায়ী পরিবর্তিত হয়, যা কাউন্সেলর অফিসিয়ালভাবে নিশ্চিত করবেন।',
      short_banglish: 'Deadline intake o university onujayi poribortito hoy, ja counselor official-vabe nishchit korben.',
      short_en: 'Deadlines vary by intake and university, and a counselor will verify the current official dates.'
    },
    {
      id: 'intake',
      re: /কোন\s*ইনটেক|কোন\s*intake|আবেদন\s*চলছে|ভর্তি\s*চলছে|which\s*intake|when.*(?:intake|open)|kon\s*intake|intake\s*cholche|\b(?:january|february|march|april|may|june|july|august|september|october|november|december)\s+intake\b|intake\s*(?:e|a|te|er)\b|ইনটেক|ইন্টেক/i,
      bn: 'আবেদন খোলা আছে কি না, তা নির্দিষ্ট ইউনিভার্সিটি, প্রোগ্রাম ও সময়ের ওপর নির্ভর করে। আপনার প্রোফাইল ও পছন্দের প্রোগ্রাম জানালে কাউন্সেলর বর্তমান চালু থাকা intake নিশ্চিত করে দিতে পারবেন।',
      banglish: 'Application khola ache ki na, ta nirdishto university, program o somoyer opor nirbhor kore. Apnar pochonder program janale counselor bortoman intake somporke nishchit tottho dite parben.',
      en: 'Open intakes depend on the specific university, program, and time of year—a counselor will confirm which upcoming intake is currently open for your profile.',
      short_bn: 'চালু থাকা intake নির্দিষ্ট প্রোগ্রাম ও সময়ের ওপর নির্ভর করে, যা কাউন্সেলর যাচাই করে জানাবেন।',
      short_banglish: 'Chalu thaka intake nirdishto program o somoyer opor nirbhor kore, ja counselor jachai kore janaben.',
      short_en: 'Available intakes depend on the program and timing, which a counselor will verify for you.'
    },
    {
      id: 'scholarship',
      re: /স্কলারশিপ|বৃত্তি|ওয়েভার|ওয়েভার|scholarships?|waiver|funding|stipend/i,
      bn: 'South Korea-র কিছু ইউনিভার্সিটিতে একাডেমিক রেজাল্ট, ভাষাগত স্কোর ও ইন্টারভিউয়ের ওপর ভিত্তি করে স্কলারশিপের সুযোগ থাকে। আপনার প্রোফাইল দেখে কাউন্সেলর সম্ভাব্য স্কলারশিপ যাচাই করে জানাবেন।',
      banglish: 'South Korea-r kichu university-te academic result, language score o interview-er opor bhitti kore scholarship-er sujog thake. Apnar profile dekhe counselor seta jachai kore janaben.',
      en: 'Several South Korean universities offer merit scholarships based on grades, language scores, and interviews—a counselor can check what your profile may qualify for.',
      short_bn: 'কিছু ইউনিভার্সিটিতে রেজাল্ট ও ভাষাগত স্কোরের ভিত্তিতে স্কলারশিপ থাকে, যা প্রোফাইল দেখে যাচাই করা যাবে।',
      short_banglish: 'Kichu university-te result o language score-er bhittite scholarship thake, ja profile dekhe jachai kora jabe.',
      short_en: 'Some Korean universities offer merit scholarships based on grades and language scores.'
    },
    {
      id: 'part_time',
      re: /পার্ট[\s-]*টাইম|কাজ\s*করার\s*সুযোগ|চাকরি|আয়|আয়|part[\s-]*time|work\s*while|job\s*in\s*korea|earn\s*in\s*korea/i,
      bn: 'South Korea-তে যাওয়ার পর ভিসা ও ইউনিভার্সিটির নিয়ম মেনে নির্দিষ্ট সময় পার্ট-টাইম কাজের সুযোগ থাকতে পারে। এ বিষয়ে বর্তমান নিয়ম কাউন্সেলর বিস্তারিত বুঝিয়ে দেবেন।',
      banglish: 'South Korea-te jawar por visa o university-r niyom mene nirdishto somoy part-time kajer sujog thakte pare. Ei bishoye bortoman niyom counselor bistarito bujhiye deben.',
      en: 'Students in South Korea can generally work part-time within Embassy and university visa rules after the eligible period—a counselor will explain the current regulations.',
      short_bn: 'ভিসার নিয়ম মেনে South Korea-তে পার্ট-টাইম কাজের সুযোগ থাকে, যা কাউন্সেলর বিস্তারিত জানাবেন।',
      short_banglish: 'Visar niyom mene South Korea-te part-time kajer sujog thake, ja counselor bistarito janaben.',
      short_en: 'Part-time work in South Korea is permitted within student visa regulations, which a counselor can explain.'
    },
    {
      id: 'accommodation',
      re: /থাকার\s*ব্যবস্থা|ডরমিটরি|হোস্টেল|আবাসন|accommodation|hostel|dorm(?:itory)?|housing|living/i,
      bn: 'অধিকাংশ ইউনিভার্সিটিতেই শিক্ষার্থীদের জন্য ডরমিটরি বা আবাসনের ব্যবস্থা থাকে। আপনার নির্বাচিত ইউনিভার্সিটি ও intake অনুযায়ী কাউন্সেলর আবাসনের বিস্তারিত জানাতে পারবেন।',
      banglish: 'Odhikangsho university-tei student-der jonno dormitory ba thakar byabostha thake. Apnar nirbachito university onujayi counselor bistarito janate parben.',
      en: 'Most South Korean universities offer on-campus dormitories or housing guidance, and a counselor can confirm options for your chosen university and intake.',
      short_bn: 'অধিকাংশ ইউনিভার্সিটিতে ডরমিটরি সুবিধা থাকে, যা নির্বাচিত ইউনিভার্সিটি অনুযায়ী কাউন্সেলর জানাবেন।',
      short_banglish: 'Odhikangsho university-te dormitory subidha thake, ja university onujayi counselor janaben.',
      short_en: 'Most Korean universities provide dormitory options, which a counselor can confirm for your shortlist.'
    },
    {
      id: 'university',
      re: /কোন\s*ইউনিভার্সিটি|কোন\s*বিশ্ববিদ্যালয়|ভালো\s*ইউনিভার্সিটি|শর্টলিস্ট|which\s*uni(?:versity)?|best\s*uni(?:versity)?|suggest.*uni|shortlist|kon\s*kon\s*(?:university|versity|varsity|uni)|kon\s*university|kon\s*versity|universit(?:y|ies)\s*(?:list|option|gula)|university\s*(?:er\s*)?name|কোন\s*কোন\s*(?:ইউনিভার্সিটি|বিশ্ববিদ্যালয়|ভার্সিটি)|ইউনিভার্সিটির\s*নাম|ভার্সিটির\s*নাম|kont[ao]\s*(?:valo|ভালো)/i,
      bn: 'আমরা বিশেষ করে Hanseo University-এর EAP ও KLP প্রোগ্রামসহ প্রোফাইল অনুযায়ী South Korea-র অন্যান্য ইউনিভার্সিটি নিয়েও কাজ করি। আপনার রেজাল্ট ও লক্ষ্য জানলে বাস্তবসম্মত ইউনিভার্সিটি শর্টলিস্ট করা যাবে।',
      banglish: 'Amra bishesh kore Hanseo University-er EAP o KLP-soho profile onujayi South Korea-r onnanno university niyeo kaj kori. Apnar result o lokkho janle realistic shortlist kora jabe.',
      en: 'We work closely with Hanseo University’s EAP and KLP programs as well as other South Korean universities—once we have your grades, a counselor can shortlist realistic matches.',
      short_bn: 'Hanseo University-সহ আপনার রেজাল্ট অনুযায়ী South Korea-র বাস্তবসম্মত ইউনিভার্সিটি শর্টলিস্ট করা যাবে।',
      short_banglish: 'Hanseo University-soho apnar result onujayi South Korea-r realistic university shortlist kora jabe.',
      short_en: 'We can shortlist realistic South Korean universities, including Hanseo University, once we check your grades.'
    },
    {
      id: 'korean',
      re: /টপিক|কোরিয়ান\s*ভাষা|কোরিয়ান\s*ভাষা|topik|korean\s*language\s*lagbe/i,
      bn: 'ইংরেজি মাধ্যমের প্রোগ্রাম বা EAP-এ সাধারণত আগে থেকে TOPIK বাধ্যতামূলক নয়, আর কোরিয়ান ভাষা শেখার মূল পথ হলো KLP (Korean Language Program)। প্রোগ্রামভেদে ভাষাগত শর্ত কাউন্সেলর নিশ্চিত করবেন।',
      banglish: 'English-taught program ba EAP-e sadharonoto age theke TOPIK badhyotamulok noy, ar Korean bhasha shekhar mul poth holo KLP. Program onujayi shorto counselor nishchit korben.',
      en: 'TOPIK is generally not required upfront for English-taught programs or EAP, while KLP is designed specifically to learn Korean.',
      short_bn: 'ইংরেজি প্রোগ্রামে আগে থেকে TOPIK লাগে না, আর কোরিয়ান ভাষা শেখার জন্য KLP প্রোগ্রাম রয়েছে।',
      short_banglish: 'English program-e age theke TOPIK lage na, ar Korean bhasha shekhar jonno KLP program royeche.',
      short_en: 'TOPIK is not needed upfront for English-taught tracks, while KLP is the dedicated Korean language path.'
    },
    {
      id: 'visa',
      re: /ভিসা|d-2|d2|d-4|d4|embassy|immigration|\bvisa\b/i,
      bn: 'ভিসার চূড়ান্ত সিদ্ধান্ত সংশ্লিষ্ট Embassy নেয়—আমরা ইউনিভার্সিটি নির্বাচন, আবেদন ও ভিসা প্রসেসের ডকুমেন্ট প্রস্তুতিতে সহায়তা করি। আপনার প্রোফাইল দেখে কাউন্সেলর ভিসার ধাপগুলো বিস্তারিত বুঝিয়ে দেবেন।',
      banglish: 'Visar churanto siddhanto Embassy ney—amra university nirbachon, application o visa process-er prostutite sohayota kori. Apnar profile dekhe counselor purono o bortoman niyom bujhiye deben.',
      en: 'The Embassy makes the final visa decision, while we guide you through university admission and visa document preparation step by step.',
      short_bn: 'ভিসার সিদ্ধান্ত Embassy নেয়, আর আমরা ভর্তি ও ভিসা ডকুমেন্ট প্রস্তুতিতে সহায়তা করি।',
      short_banglish: 'Visar siddhanto Embassy ney, ar amra admission o visa document prostutite sohayota kori.',
      short_en: 'The Embassy decides on visas, while we support your university admission and visa preparation.'
    },
    {
      id: 'english_test_requirement',
      re: /\b(?:pte|toefl|tofel|cefr|duolingo|toeic|moi)\b|(?:ielts|আইইএলটিএস)\b.{0,25}(?:minimum|min\b|band|score|koto|lagbe|lagb|required?|requirement|accept|accepte?|kora\s*jabe|diye|nilam|niye|কত|লাগবে|দরকার|স্কোর)|no\s*band|(?:english|ইংরেজি)\s*(?:test|language|proficiency|porikkha|পরীক্ষা|দক্ষতা)\s*(?:lagbe|dorkar|koto|ki|required?|লাগবে|দরকার|কত)|medium\s*of\s*instruction/i,
      bn: 'ইংরেজি পরীক্ষার শর্ত ইউনিভার্সিটি ও প্রোগ্রাম অনুযায়ী আলাদা—সাধারণত IELTS গৃহীত হয়, আর PTE, TOEFL বা CEFR গ্রহণযোগ্য হবে কি না তা ইউনিভার্সিটির নিয়মের ওপর নির্ভর করে। আপনার শর্টলিস্টের জন্য সঠিক পরীক্ষা ও ন্যূনতম স্কোর কাউন্সেলর যাচাই করবেন।',
      banglish: 'English test-er shorto university o program onujayi alada—sadharonoto IELTS gribhito hoy, ar PTE, TOEFL ba CEFR grahon-joggo hobe kina ta university-r niyom-er opor nirbhor kore. Apnar shortlist-er jonno sothik test o minimum score counselor jachai korben.',
      en: 'English test requirements vary by university and programme—IELTS is usually accepted, while whether PTE, TOEFL or CEFR is accepted depends on the university’s rules. A counselor will verify the right test and minimum score for your shortlist.',
      short_bn: 'ইংরেজি পরীক্ষার শর্ত ইউনিভার্সিটি অনুযায়ী আলাদা—IELTS সাধারণত গৃহীত, PTE/TOEFL/CEFR নির্ভর করে ইউনিভার্সিটির নিয়মের ওপর।',
      short_banglish: 'English test-er shorto university onujayi alada—IELTS sadharonoto gribhito, PTE/TOEFL/CEFR university-r niyom-er opor nirbhor kore.',
      short_en: 'English test rules vary by university—IELTS is usually accepted, while PTE, TOEFL or CEFR depends on the university.'
    },
    {
      id: 'interview_info',
      re: /\binterview\b|ইন্টারভিউ/i,
      bn: 'কিছু ইউনিভার্সিটি কিছু প্রোগ্রামের জন্য ইন্টারভিউ নিয়ে থাকে—আপনার প্রোগ্রামে ইন্টারভিউ আছে কি না কাউন্সেলর যাচাই করে প্রস্তুতিতে সহায়তা করবেন।',
      banglish: 'Kichu university kichu program-er jonno interview niye thake—apnar program-e interview ache kina counselor jachai kore prostuti te sohayota korben.',
      en: 'Some universities arrange interviews for certain programmes—a counselor will verify whether your programme has one and help you prepare.',
      short_bn: 'কিছু প্রোগ্রামে ইন্টারভিউ থাকে—কাউন্সেলর যাচাই করে প্রস্তুতিতে সহায়তা করবেন।',
      short_banglish: 'Kichu program-e interview thake—counselor jachai kore prostuti te sohayota korben.',
      short_en: 'Some university programmes arrange interviews—a counselor can check yours and help you prepare.'
    },
    {
      id: 'transfer_change',
      re: /\btransfer\b|credit\s*transfer|(?:university|versity|varsity|program|programme|course|subject|department|dept)\s*(?:change|switch|bodl[ae]|badl[ae])|(?:universit(?:y|ies)|programme?|ভার্সিটি|বিশ্ববিদ্যালয়|প্রোগ্রাম).{0,20}(?:change|switch|transfer|পরিবর্তন|বদল)|ট্রান্সফার|বিশ্ববিদ্যালয়\s*পরিবর্তন|ইউনিভার্সিটি\s*পরিবর্তন|প্রোগ্রাম\s*পরিবর্তন|move\s*korte/i,
      bn: 'ইউনিভার্সিটি বা প্রোগ্রাম পরিবর্তন করা রিসিভিং ইউনিভার্সিটির নিয়মের ওপর নির্ভর করে—আপনার বর্তমান অবস্থায় ট্রান্সফার নেওয়া যাবে কি না কাউন্সেলর যাচাই করবেন।',
      banglish: 'University ba program poriborton kora receiving university-r niyom-er opor nirbhor kore—apnar bortoman obosthay transfer newa jabe kina counselor jachai korben.',
      en: 'Changing your university or programme depends on the receiving university’s rules—a counselor will check whether your current status allows a transfer.',
      short_bn: 'ইউনিভার্সিটি বা প্রোগ্রাম পরিবর্তন রিসিভিং ইউনিভার্সিটির নিয়মের ওপর নির্ভর করে।',
      short_banglish: 'University ba program change receiving university-r niyom-er opor nirbhor kore.',
      short_en: 'University or programme change depends on the receiving university’s rules.'
    },
    {
      id: 'office_hours',
      re: /(?:office|অফিস).{0,30}(?:time|somoy|khule|khula|open|bondho|close|weekend|saturday|sunday|kobe|kokhon|koyta)|(?:weekend|saturday|sunday|shonibar|shukrobar|শনিবার|রবিবার|শুক্রবার).{0,30}(?:open|bondho|khula|kaj|thake|থাকে|খোলা|বন্ধ)|(?:kobe|kokhon|koyta|কবে|কখন|কয়টা).{0,25}(?:open|khule|khula|bondho|free|থাকে|খোলা|বন্ধ)|(?:office|অফিস)\s*(?:a|e|এ)?\s*(?:asen|achen|ache|ase|আছেন|আছে)\s*(?:ki|কি)?|(?:ajke|aj|আজ)\s*(?:office|অফিস)/i,
      bn: 'আমাদের শ্যামলী স্কয়ারের ৮ম তলার অফিস শনিবার থেকে বৃহস্পতিবার সকাল ৯টা থেকে সন্ধ্যা ৬টা পর্যন্ত খোলা থাকে; শুক্রবার বন্ধ। আসার আগে মেসেজ করলে কাউন্সেলর উপস্থিত আছেন কি না জেনে নিতে পারবেন।',
      banglish: 'Amader Shyamoli Square-er 8th floor-er office Shonibar theke Brihospotibar sokal 9 ta theke bikAl 6 ta porjonto khula thake; Shukrobar bondho. Ashar age message korle counselor uposthito achen kina jene nite parben.',
      en: 'Our office on the 8th floor of Shyamoli Square is open Saturday to Thursday, 9 AM to 6 PM, and closed on Friday. Message us before visiting to make sure a counselor is available.',
      short_bn: 'অফিস শনিবার–বৃহস্পতিবার সকাল ৯টা–সন্ধ্যা ৬টা খোলা; শুক্রবার বন্ধ।',
      short_banglish: 'Office Shonibar–Brihospotibar sokal 9 ta–bikAl 6 ta khula; Shukrobar bondho.',
      short_en: 'Our office is open Saturday–Thursday, 9 AM–6 PM (closed Friday).'
    },
    {
      id: 'contact_counselor',
      re: /(?:apnar|apnader|আপনার|আপনাদের)\s*(?:number|contact|নম্বর|নাম্বার)|(?:number|নম্বর|নাম্বার)\s*(?:ta\s*)?(?:den|diben|dibe|din|dao|dewa|দেন|দিবেন|দিন|দিতে|দেওয়া)|(?:call|কল|ফোন|phone)\s*(?:korte|kora|korbo|korben|dile|দিতে|করা)?\s*(?:parbo|jabe|pari|hobe|parb|পারবো|যাবে|পারি)|call\s*back|callback|কল\s*ব্যাক|(?:can|could)\s*i\s+(?:call|talk)|(?:talk|kotha|কথা)\s*(?:bolte|bolbo|বলতে)?\s*(?:chai|chacchi|chachchi|চাই)|how\s+can\s+i\s+contact|contact\s*(?:number|kora|korbo|korte|kivabe|you)|counselor\s*(?:er\s*)?(?:sathe|with)\s*(?:kotha|talk)/i,
      bn: 'আপনি এখানেই WhatsApp-এ কাউন্সেলরের সাথে যোগাযোগ করতে পারেন—প্রোফাইল ও কথা বলার উপযুক্ত সময় জানালে কাউন্সেলর আপনার সাথে যোগাযোগ করবেন।',
      banglish: 'Apni ekhanei WhatsApp-e counselor-er sathe jogajog korte paren—profile o kotha bolar upojukto somoy janale counselor apnar sathe jogajog korben.',
      en: 'You can reach a counselor right here on WhatsApp—share your profile and a suitable time to talk, and a counselor will get back to you.',
      short_bn: 'এখানেই WhatsApp-এ কাউন্সেলরের সাথে যোগাযোগ করতে পারেন—প্রোফাইল ও সময় জানান।',
      short_banglish: 'Ekhanei WhatsApp-e counselor-er sathe jogajog korte paren—profile o somoy janan.',
      short_en: 'You can reach a counselor right here on WhatsApp—share your profile and a suitable time.'
    },
    {
      id: 'application_status',
      re: /\b(?:any\s*update|update\s*(?:ki|ache|ase|den|diben|din|dao|dite|kemon)|ki\s*update|ki\s*holo|ki\s*hoise|ki\s*hoyeche|ki\s*hoiche|hoise\s*(?:ki)?|hoyeche\s*(?:ki)?|status\s*(?:ki|kemon|update)|file\s*(?:er|ta)?\s*(?:ki|kothay|kemon)|vin\s*(?:ki|ashe|asse|kobe)|result\s*(?:kobe|dibe|esheche|ase)|documents?\s*(?:pa[il]s[eu]n|paise|peyech|peyechhen|ashe|asse|esheche|ashlo)|paper\s*(?:pa[il]sen|paise|peyech)|tax\s*paper)\b|আপডেট|অবস্থা|কি\s*হলো|কি\s*হয়েছে|কি\s*হইছে|রেজাল্ট\s*(?:কবে|কি)|পেয়েছেন\s*(?:কি|কিনা)|পেয়েছি/i,
      bn: 'এই বিষয়টি আমি আপনার কাউন্সেলরকে জানিয়ে দেব—তিনি ফাইলের সর্বশেষ অবস্থা দেখে এখানেই উত্তর দেবেন।',
      banglish: 'Ei bishoyta ami apnar counselor-ke janiye debbo—tini file-er latest update dekhe ekhanei reply deben.',
      en: 'I will pass this to your counselor, who can check the latest status of your application and reply here.',
      short_bn: 'আপনার কাউন্সেলর ফাইলের সর্বশেষ অবস্থা দেখে এখানেই উত্তর দেবেন।',
      short_banglish: 'Apnar counselor file-er latest update dekhe ekhanei reply deben.',
      short_en: 'Your counselor can check the latest status of your application and reply here.'
    },
    {
      id: 'application_process',
      re: /(?:how\s+(?:to|do\s+i|can\s+i|should\s+i)\s+(?:apply|start|begin|proceed)|application\s*(?:process|procedure|er\s*process|korar\s*process)|apply\s*(?:er|korar)\s*(?:process|procedure|upay|niyom)|(?:kivabe|kibhabe|ki\s*bhabe|কিভাবে|কীভাবে)\s*(?:apply|abedon|আবেদন|এপ্লাই)|(?:apply|abedon|আবেদন|এপ্লাই)\s*(?:kivabe|kibhabe|কিভাবে|কীভাবে)|(?:apply|abedon|আবেদন|এপ্লাই)\s*(?:korte|করতে)\s*(?:chai|chacchi|chachchi|চাই)|(?:prosess|process)\s*(?:ki|kemon|kivabe|kibhabe|কি|কী)|(?:ki\s*korte\s*hobe|কী\s*করতে\s*হবে)|apply\s*korte\s*ki\s*korte\s*hobe|(?:start|shuru|শুরু)\s*(?:korte|korbo|kivabe|kibhabe|করতে|করবো))/i,
      bn: 'আবেদন শুরু হয় আপনার একাডেমিক প্রোফাইল দিয়ে—কাউন্সেলর আপনার ফলাফল, ইংরেজি পরীক্ষা ও জন্মতারিখ দেখে উপযুক্ত প্রোগ্রাম এবং ডকুমেন্ট ও আবেদনের ধাপগুলো বুঝিয়ে দেবেন।',
      banglish: 'Apply korar shuru holo apnar academic profile diye—counselor apnar result, English test o date of birth dekhe upojukto program ebong document o application-er step gulo bujhiye deben.',
      en: 'Applying starts with your academic profile—a counselor will check your grades, English test and date of birth, then outline the right programme and the document and application steps.',
      short_bn: 'প্রোফাইল শেয়ার করলে কাউন্সেলর প্রোগ্রাম নির্বাচন ও আবেদনের ধাপ বুঝিয়ে দেবেন।',
      short_banglish: 'Profile share korle counselor program choice o application steps bujhiye deben.',
      short_en: 'Share your profile and a counselor will guide you through the programme choice and application steps.'
    },
    {
      id: 'eligibility_check',
      re: /(?:am\s*i\s*eligible|eligible\s*(?:kina|ki|na|hobo|hobe)?|eligibility|যোগ্য(?:তা)?)|(?:apply|abedon|এপ্লাই|আবেদন)\s*(?:korte|kora|করতে|করা)?\s*(?:parbo|parb|parbe|jabe|jai|jabo|jaay|jae|possible|somvob|সম্ভব|পারবো|পারব|যাবে)|(?:can|could|may)\s+i\s+(?:apply|be\s+eligible)|apply\s*korte\s*(?:chai|chacchi|chachchi)|(?:amar|amr|আমার)\s*(?:profile|প্রোফাইল)?\s*(?:diye|দিয়ে)?\s*(?:hobe\s*ki|apply\s*kora\s*jabe)|(?:varsity|versity|university|ভার্সিটি|বিশ্ববিদ্যালয়).{0,20}(?:asha|আশা)\s*(?:rakh|রাখ)|(?:bachelor|master|masters|programme|program|korea|korean|eap|klp)\b.{0,25}\b(?:possible|hobe|hoy|jabe|jai|jay)\b|\b(?:possible|hobe|hoy|jabe)\b.{0,15}\b(?:ki|kina)\b/i,
      bn: 'আপনি আবেদন করতে পারবেন কি না তা আপনার সর্বশেষ শিক্ষা, জিপিএ, স্টাডি গ্যাপ, বয়স ও ইংরেজি পরীক্ষার ওপর নির্ভর করে। প্রোফাইল শেয়ার করলে কাউন্সেলর আপনার সুযোগগুলো যাচাই করে জানাবেন।',
      banglish: 'Apni apply korte parben kina ta apnar last education, GPA, study gap, boyosh o English test-er opor nirbhor kore. Profile share korle counselor apnar sujog gulo jachai kore janaben.',
      en: 'Whether you can apply depends on your last education, GPA, study gap, age and English test. Share your profile and a counselor will verify which programmes and universities are open to you.',
      short_bn: 'যোগ্যতা আপনার সর্বশেষ শিক্ষা, জিপিএ, স্টাডি গ্যাপ, বয়স ও ইংরেজি পরীক্ষার ওপর নির্ভর করে।',
      short_banglish: 'Joggota apnar last education, GPA, study gap, boyosh o English test-er opor nirbhor kore.',
      short_en: 'Eligibility depends on your last education, GPA, study gap, age and English test.'
    }
  ];

  // Mandatory Rule 5: Unknown-information fallback (never guess live details).
  const GENERIC = {
    bn: 'এই তথ্যটা নিশ্চিত করে বলার জন্য আমাদের কাউন্সেলরের সঙ্গে কথা বলতে হবে। চাইলে আপনার প্রাথমিক তথ্য নিয়ে আমি কাউন্সেলরের সঙ্গে যোগাযোগের ব্যবস্থা করতে পারি।',
    banglish: 'Ei totthota nishchit kore bolar jonno amader counselor-er sathe kotha bolte hobe. Chaile apnar prathomik tottho niye ami counselor-er sathe jogajoger byabostha korte pari.',
    en: 'For accurate details without guessing, one of our counselors will verify that for you—I can note your background and connect you right here.'
  };

  const BY_ID = {};
  for (const e of KB_ENTRIES) BY_ID[e.id] = e;

  function langOf(lang) {
    const s = U.str(lang).toLowerCase();
    if (s === 'bn') return 'bn';
    if (s === 'banglish') return 'banglish';
    return 'en';
  }

  /**
   * Detect up to `limit` (default 2) distinct KB topics in a single message.
   * Allows answering composite questions like "১০০% ভিসা গ্যারান্টি দেন? আর অফিস কোথায়?"
   */
  function detectTopics(text, limit) {
    const raw = String(text || '');
    if (!raw.trim()) return [];
    const max = limit && limit > 0 ? limit : 2;
    const hits = [];
    for (const entry of KB_ENTRIES) {
      if (entry.closingOnly) {
        if (entry.re.test(raw.trim())) return [entry.id];
        continue;
      }
      if (entry.re.test(raw)) {
        // Avoid pairing a specific visa/fee topic with the generic fallback "visa"/"fees"
        if (entry.id === 'visa' && hits.some(function (h) { return /visa/.test(h) || h === 'prior_rejection' || h === 'bank_statement' || h === 'refund_policy'; })) continue;
        if (entry.id === 'fees' && hits.some(function (h) { return h === 'service_charge' || h === 'cheaper_agency' || h === 'why_high_fee' || h === 'upfront_payment' || h === 'is_service_free'; })) continue;
        if ((entry.id === 'eap_info' || entry.id === 'klp_info') && hits.indexOf('eap_vs_klp') > -1) continue;
        if (entry.id === 'no_ielts' && hits.indexOf('hanseo_no_ielts') > -1) continue;
        // New training-derived topics: stay out of the way of the more specific
        // answers when those already matched.
        if (entry.id === 'english_test_requirement' && hits.indexOf('no_ielts') > -1) continue;
        if (entry.id === 'eligibility_check' && hits.some(function (h) {
          return h === 'low_cgpa' || h === 'study_gap' || h === 'age_limit' || h === 'no_ielts' ||
            h === 'after_hsc' || h === 'bachelor_to_masters' || h === 'application_process';
        })) continue;
        hits.push(entry.id);
        if (hits.length >= max) break;
      }
    }
    return hits;
  }

  function detectTopic(text) {
    const list = detectTopics(text, 1);
    return list.length ? list[0] : '';
  }

  function entryOf(id) {
    return BY_ID[U.str(id)] || null;
  }

  function isSoftLeadTopic(id) {
    const e = entryOf(id);
    return !!(e && e.softLead);
  }

  function isClosingTopic(id) {
    const e = entryOf(id);
    return !!(e && e.closingOnly);
  }

  /**
   * Returns a concise 1-2 sentence counseling answer for 1 or 2 topics,
   * leaving budget inside the 3-sentence WhatsApp guard for the bundled question.
   */
  function answerFor(topicOrList, lang, opts) {
    const L = langOf(lang);
    const list = Array.isArray(topicOrList)
      ? topicOrList.filter(Boolean)
      : (topicOrList ? [String(topicOrList)] : []);
    const compact = !!(opts && opts.compact);

    if (!list.length || (list.length === 1 && list[0] === 'generic')) {
      if (compact) {
        return L === 'bn'
          ? 'এই বিষয়টা আমাদের কাউন্সেলর যাচাই করে নিশ্চিতভাবে জানাতে পারবেন।'
          : L === 'banglish'
            ? 'Ei bishoyta amader counselor jachai kore nishchitvabe janate parben.'
            : 'One of our counselors will verify that detail accurately for you.';
      }
      return GENERIC[L] || GENERIC.en;
    }

    if (list.length === 1) {
      const e = BY_ID[list[0]];
      if (!e) return GENERIC[L] || GENERIC.en;
      if (compact && e['short_' + L]) return e['short_' + L];
      return e[L] || e.en;
    }

    // Two distinct questions in one message -> combine their 1-sentence short
    // answers into at most 2 crisp sentences (or 1 joined sentence when a
    // follow-up question will also be appended).
    const first = BY_ID[list[0]];
    const second = BY_ID[list[1]];
    if (!first) return answerFor([list[1]], L, opts);
    if (!second) return answerFor([list[0]], L, opts);
    const a = (first['short_' + L] || first[L] || first.en).replace(/[.।!]+$/, '');
    const b = (second['short_' + L] || second[L] || second.en);
    const joiner = L === 'bn' ? '—আর ' : L === 'banglish' ? '—ar ' : '—and ';
    const bLower = (L === 'en' && !/^(I\b|South|Hanseo|Endow|EAP|KLP|TOPIK|IELTS|Embassy|Shyamoli|Google)/.test(b))
      ? b.charAt(0).toLowerCase() + b.slice(1)
      : b;
    return a + joiner + bLower;
  }

  EG.kb = {
    KB_ENTRIES: KB_ENTRIES,
    BY_ID: BY_ID,
    GENERIC: GENERIC,
    detectTopics: detectTopics,
    detectTopic: detectTopic,
    entryOf: entryOf,
    isSoftLeadTopic: isSoftLeadTopic,
    isClosingTopic: isClosingTopic,
    answerFor: answerFor
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = EG.kb;
})(typeof globalThis !== 'undefined' ? globalThis : this);
