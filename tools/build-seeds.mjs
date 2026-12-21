// ============================================================================
//  Build the editable seed JSON consumed by EG · 00 Setup.
//  Run: node tools/build-seeds.mjs
//  The generated files are committed; this script is for maintenance.
// ============================================================================
import { writeFileSync, mkdirSync, readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DATA = join(ROOT, 'data');
mkdirSync(DATA, { recursive: true });

const TEMPLATES = {
  greeting: [
    ['en', "Welcome to Endow Global Education! Personalised counselling for South Korea — from university selection to the day your visa clears. How can we help with your study plans today?"],
    ['en', "So glad you reached out to Endow Global Education! Personalised counselling for South Korea — from university selection to the day your visa clears. Are you exploring EAP, KLP, Bachelor's, or Master's?"],
    ['en', "Warm welcome to Endow Global Education! Personalised counselling for South Korea — from university selection to the day your visa clears. Which program would you like to explore first?"],
    ['en', "Welcome! Personalised counselling for South Korea — from university selection to the day your visa clears. What would you like to know today?"],
    ['bn', "Endow Global Education-এ আপনাকে আন্তরিক স্বাগতম! South Korea-র জন্য পার্সোনালাইজড কাউন্সেলিং — ইউনিভার্সিটি নির্বাচন থেকে আপনার ভিসা হওয়ার দিন পর্যন্ত আমরা পাশে আছি। আজ কীভাবে সহায়তা করতে পারি?"],
    ['bn', "আপনার মেসেজ পেয়ে খুব ভালো লাগলো—Endow Global Education-এ স্বাগতম! South Korea-তে ইউনিভার্সিটি নির্বাচন থেকে ভিসা হওয়ার দিন পর্যন্ত আমরা পার্সোনালাইজড কাউন্সেলিং দিই। আপনি কোন প্রোগ্রামে আগ্রহী?"],
    ['bn', "আন্তরিক স্বাগতম! ইউনিভার্সিটি বাছাই থেকে শুরু করে ভিসা হওয়া পর্যন্ত South Korea-র জন্য পার্সোনালাইজড কাউন্সেলিং পাবেন। আপনি কি EAP, KLP নাকি ডিগ্রি প্রোগ্রাম খুঁজছেন?"],
    ['banglish', "Endow Global Education-e apnake antorik swagotom! Personalised counselling for South Korea — university selection theke apnar visa clear howa porjonto amra apnar pashe achi. Aj apnake kivabe sohayota korte pari?"],
    ['banglish', "Apnar message peye khub bhalo laglo — Endow Global Education-e swagotom! South Korea-r jonno personalised counselling — university selection theke visa howa porjonto amra guide kori. Apni ki EAP, KLP naki degree program khujchen?"],
    ['banglish', "Antorik swagotom! Personalised counselling for South Korea — university bachai theke visa clear howar din porjonto amra sathe thaki. Aj kon bishoye jante chacchen?"]
  ],
  greeting_religious: [
    ['en', "Wa alaikum assalam — welcome to Endow Global Education! Personalised counselling for South Korea — from university selection to the day your visa clears. How can we help today?"],
    ['en', "Wa'alaikum salam! Warm welcome to Endow Global Education — personalised counselling for South Korea, from university selection to the day your visa clears. Which program are you thinking of?"],
    ['en', "Wa alaikum assalam! Glad you reached out to Endow Global Education — personalised counselling for South Korea, from university selection to the day your visa clears. How can I assist?"],
    ['en', "Wa'alaikum salam — welcome! Personalised counselling for South Korea — from university selection to the day your visa clears. What would you like to know first?"],
    ['en', "Shalom and warm welcome to Endow Global Education! Personalised counselling for South Korea — from university selection to the day your visa clears. How can we help today?"],
    ['bn', "ওয়ালাইকুম আসসালাম! Endow Global Education-এ আপনাকে আন্তরিক স্বাগতম — ইউনিভার্সিটি নির্বাচন থেকে ভিসা হওয়ার দিন পর্যন্ত South Korea-র জন্য পার্সোনালাইজড কাউন্সেলিং দিই। আজ কীভাবে সহায়তা করতে পারি?"],
    ['bn', "ওয়ালাইকুম সালাম, আন্তরিক স্বাগতম! South Korea-তে ইউনিভার্সিটি বাছাই থেকে ভিসা ক্লিয়ার হওয়া পর্যন্ত আমরা আপনার পাশে আছি। আপনি কোন প্রোগ্রাম নিয়ে জানতে চাচ্ছেন?"],
    ['bn', "নমস্কার, স্বাগতম! Endow Global Education-এ South Korea-র জন্য পার্সোনালাইজড কাউন্সেলিং — ইউনিভার্সিটি নির্বাচন থেকে ভিসা হওয়া পর্যন্ত পূর্ণ সহায়তা পাবেন। কীভাবে সাহায্য করতে পারি?"],
    ['banglish', "Wa alaikum assalam — Endow Global Education-e antorik swagotom! Personalised counselling for South Korea — university selection theke visa clear howa porjonto amra pashe achi. Aj kivabe sohayota korte pari?"],
    ['banglish', "Wa-alaikum salam, swagotom! South Korea-r jonno personalised counselling — university selection theke visa howa porjonto amra apnar sathe achi. Kon program niye jante chan?"]
  ],
  greeting_formal: [
    ['en', "Good day and warm welcome to Endow Global Education! Personalised counselling for South Korea — from university selection to the day your visa clears. How may we assist you today?"],
    ['en', "Welcome to Endow Global Education! Personalised counselling for South Korea — from university selection to the day your visa clears. Which program would you like to explore?"],
    ['en', "Good day! Personalised counselling for South Korea — from university selection to the day your visa clears. Are you looking into EAP, KLP, Bachelor's, or Master's?"],
    ['en', "Welcome to Endow Global Education — personalised counselling for South Korea, from university selection to the day your visa clears. Please share how we can help with your study plans."],
    ['en', "Warm welcome! Personalised counselling for South Korea — from university selection to the day your visa clears. What questions can I answer for you today?"],
    ['bn', "আন্তরিক স্বাগতম! Endow Global Education-এ South Korea-র জন্য পার্সোনালাইজড কাউন্সেলিং — ইউনিভার্সিটি নির্বাচন থেকে ভিসা হওয়ার দিন পর্যন্ত আমরা পাশে আছি। কীভাবে সহায়তা করতে পারি?"],
    ['bn', "স্বাগতম। South Korea-তে ইউনিভার্সিটি বাছাই থেকে ভিসা ক্লিয়ার হওয়া পর্যন্ত আপনার প্রোফাইল অনুযায়ী পার্সোনালাইজড কাউন্সেলিং দিতে পারি। আজ কোন বিষয়ে জানতে চাচ্ছেন?"],
    ['bn', "Endow Global Education-এ স্বাগতম! ইউনিভার্সিটি নির্বাচন থেকে ভিসা হওয়ার দিন পর্যন্ত পার্সোনালাইজড গাইডেন্স দিই। আপনি কি EAP, KLP নাকি ডিগ্রি প্রোগ্রামে আগ্রহী?"],
    ['banglish', "Antorik swagotom! Endow Global Education-e personalised counselling for South Korea — university selection theke visa clear howa porjonto amra pashe achi. Kivabe sohayota korte pari?"],
    ['banglish', "Swagotom. South Korea-r jonno personalised counselling — university selection theke visa howa porjonto amra guide kori. Apni kon program niye jante chacchen?"]
  ],
  greeting_casual: [
    ['en', "Hi and welcome to Endow Global Education! Personalised counselling for South Korea — from university selection to the day your visa clears. What are you looking to study?"],
    ['en', "Hello! So glad you messaged Endow Global Education — personalised counselling for South Korea, from university selection to the day your visa clears. Exploring EAP, KLP, Bachelor's, or Master's?"],
    ['en', "Hey there, welcome! Personalised counselling for South Korea — from university selection to the day your visa clears. Which program would you like to check out?"],
    ['en', "Hi there! At Endow Global Education we offer personalised counselling for South Korea — from university selection to the day your visa clears. How can I help today?"],
    ['en', "Hello! Welcome to Endow Global Education — personalised counselling for South Korea, from university selection to the day your visa clears. Where would you like to start?"],
    ['bn', "হ্যালো, আন্তরিক স্বাগতম! Endow Global Education-এ South Korea-র জন্য পার্সোনালাইজড কাউন্সেলিং — ইউনিভার্সিটি নির্বাচন থেকে ভিসা হওয়া পর্যন্ত আমরা পাশে আছি। কোন প্রোগ্রামে আগ্রহী?"],
    ['bn', "হ্যালো, স্বাগতম! South Korea-তে ইউনিভার্সিটি বাছাই থেকে ভিসা ক্লিয়ার হওয়া পর্যন্ত আমরা ব্যক্তিগতভাবে গাইড করি। আপনি কি EAP, KLP নাকি ডিগ্রি খুঁজছেন?"],
    ['bn', "স্বাগতম! South Korea-তে পড়াশোনার জন্য ইউনিভার্সিটি সিলেকশন থেকে ভিসা হওয়া পর্যন্ত পার্সোনালাইজড কাউন্সেলিং পাবেন। কী জানতে চান বলুন।"],
    ['banglish', "Hello, antorik swagotom! Personalised counselling for South Korea — university selection theke visa clear howa porjonto amra pashe achi. Kon program-e interested?"],
    ['banglish', "Hi, swagotom! South Korea-r jonno personalised counselling — university selection theke visa howa porjonto amra guide kori. Ki jante chan bolun."]
  ],
  ask_profile: [
    ['en', "{{questions}}"],
    ['en', "I still need this: {{questions}}"],
    ['en', "Next up: {{questions}}"],
    ['en', "Just this one: {{questions}}"],
    ['bn', "{{questions}}"],
    ['bn', "একটা তথ্য দরকার: {{questions}}"],
    ['bn', "পরের ধাপ: {{questions}}"],
    ['banglish', "{{questions}}"],
    ['banglish', "Ektu info dorkar: {{questions}}"],
    ['banglish', "Erpor: {{questions}}"]
  ],
  confirm_profile: [
    ['en', "Okay — I've got: {{summary}}. I'll pass this to a counselor who handles Korea programmes."],
    ['en', "Here's what I'm passing on: {{summary}}. A counselor will message you here."],
    ['en', "Got everything I need. {{summary}}. A counselor will take it from here."],
    ['en', "That's enough for the preliminary check. {{summary}}. A counselor will go through the details with you."],
    ['bn', "ঠিক আছে — যা পেয়েছি: {{summary}}। কোরিয়া প্রোগ্রামের কাউন্সেলরকে দিয়ে দিচ্ছি।"],
    ['bn', "আমি এগুলো কাউন্সেলরের কাছে পাঠাচ্ছি: {{summary}}। তিনি এখানেই মেসেজ করবেন।"],
    ['bn', "সব তথ্য পেয়ে গেছি। {{summary}}। এরপর কাউন্সেলর দেখবেন।"],
    ['banglish', "Okay — ja peyechi: {{summary}}. Korea programme er counselor ke diye dicchi."],
    ['banglish', "Egula counselor ke pathacchi: {{summary}}. Uni ekhanei message korben."],
    ['banglish', "Sob info peye gechi. {{summary}}. Erpor counselor dekhe niben."]
  ],
  eligible: [
    ['en', "Good news — you look preliminarily eligible for {{program}}. {{eligibility}} A counselor will verify the documents."],
    ['en', "{{eligibility}} That's a preliminary match for {{program}}, not an admission offer. A counselor will confirm the final picture."],
    ['en', "You meet the published minimums for {{program}} on these details. {{eligibility}} Next step is the document check with a counselor."],
    ['en', "Preliminary check for {{program}}: eligible. {{eligibility}} A counselor will take it from here."],
    ['bn', "সুখবর — {{program}}-এর জন্য প্রাথমিকভাবে উপযুক্ত মনে হচ্ছে। {{eligibility}} কাউন্সেলর কাগজপত্র যাচাই করবেন।"],
    ['bn', "{{eligibility}} এটি {{program}}-এর প্রাথমিক মিল, ভর্তির নিশ্চয়তা নয়। কাউন্সেলর চূড়ান্তটা দেখবেন।"],
    ['bn', "আপনার তথ্য অনুযায়ী {{program}}-এর ন্যূনতম শর্ত পূরণ হচ্ছে। {{eligibility}} এরপর ডকুমেন্ট চেক করবেন কাউন্সেলর।"],
    ['banglish', "Good news — {{program}} er jonno preliminarily eligible. {{eligibility}} Counselor documents verify korben."],
    ['banglish', "{{eligibility}} Eta {{program}} er preliminary match, admission offer na. Counselor final ta confirm korben."],
    ['banglish', "Apnar details onujayi {{program}} er minimum meet korchen. {{eligibility}} Erpor document check korben counselor."]
  ],
  potentially_eligible: [
    ['en', "You look likely to meet the {{program}} minimums, with a couple of things to verify. {{eligibility}} A counselor will check them."],
    ['en', "{{eligibility}} So {{program}} is possible, but not confirmed yet. A counselor will go through the open points."],
    ['en', "Preliminary result for {{program}}: potentially eligible. {{eligibility}} The remaining details need a human check."],
    ['en', "Close to the {{program}} minimums on these details. {{eligibility}} A counselor will confirm the gaps."],
    ['bn', "{{program}}-এর শর্ত পূরণের ভালো সম্ভাবনা আছে, কিছু তথ্য যাচাই বাকি। {{eligibility}} কাউন্সেলর দেখবেন।"],
    ['bn', "{{eligibility}} তাই {{program}} সম্ভব, তবে এখনো নিশ্চিত নয়। কাউন্সেলর বাকি বিষয়গুলো দেখবেন।"],
    ['bn', "{{program}}-এর প্রাথমিক ফল: সম্ভাব্য উপযুক্ত। {{eligibility}} বাকিগুলো মানুষ দেখে নিশ্চিত করবেন।"],
    ['banglish', "{{program}} er minimum meet korar bhalo chance ache, kichu verify korte hobe. {{eligibility}} Counselor dekhe niben."],
    ['banglish', "{{eligibility}} Tai {{program}} possible, kintu ekhono confirm na. Counselor baki point gulo dekhen."],
    ['banglish', "{{program}} er preliminary result: potentially eligible. {{eligibility}} Baki details human check lagbe."]
  ],
  not_eligible: [
    ['en', "On these details you don't meet the published {{program}} minimums. {{eligibility}} A counselor can look at alternatives with you."],
    ['en', "{{eligibility}} That puts {{program}} out of reach for now. There may be another level or intake that fits."],
    ['en', "Preliminary check for {{program}} shows a gap. {{eligibility}} A counselor can suggest other options."],
    ['en', "{{program}} doesn't look possible on the current result. {{eligibility}} Worth checking a different programme with a counselor."],
    ['bn', "এই তথ্য অনুযায়ী {{program}}-এর ন্যূনতম শর্ত পূরণ হচ্ছে না। {{eligibility}} কাউন্সেলর বিকল্প দেখতে পারবেন।"],
    ['bn', "{{eligibility}} তাই আপাতত {{program}} সম্ভব হচ্ছে না। অন্য লেভেল বা ইনটেক দেখা যেতে পারে।"],
    ['bn', "{{program}}-এর প্রাথমিক যাচাইয়ে ঘাটতি আছে। {{eligibility}} কাউন্সেলর অন্য অপশন জানাবেন।"],
    ['banglish', "Ei details onujayi {{program}} er minimum meet korche na. {{eligibility}} Counselor alternative dekhte parben."],
    ['banglish', "{{eligibility}} Tai ekhon {{program}} possible hocche na. Onno level ba intake dekha jete pare."],
    ['banglish', "{{program}} er preliminary check e gap ache. {{eligibility}} Counselor onno option janaben."]
  ],
  insufficient_info: [
    ['en', "I can finish the check with {{missing}}."],
    ['en', "Two details are still open: {{missing}}."],
    ['en', "{{missing}} would let me complete the preliminary check."],
    ['en', "Still missing {{missing}} before I can check {{program}}."],
    ['bn', "{{missing}} পেলে চেকটা শেষ করতে পারব।"],
    ['bn', "এখনো বাকি: {{missing}}।"],
    ['bn', "{{missing}} জানালে {{program}} যাচাই করতে পারব।"],
    ['banglish', "{{missing}} pele check ta sesh korte parbo."],
    ['banglish', "Ekhono baki: {{missing}}."],
    ['banglish', "{{missing}} janale {{program}} check korte parbo."]
  ],
  counselor_assigned: [
    ['en', "{{counselor}} has your file now and will message you here. {{next_step}}"],
    ['en', "Passing you to {{counselor}}, who handles {{program}}. {{next_step}}"],
    ['en', "{{counselor}} will take over from here for {{program}}. {{next_step}}"],
    ['en', "Your counselor is {{counselor}}. They'll review the details and reply here. {{next_step}}"],
    ['bn', "{{counselor}} আপনার ফাইলটা নিয়েছেন, এখানেই মেসেজ করবেন। {{next_step}}"],
    ['bn', "{{program}}-এর জন্য {{counselor}}-কে দিয়ে দিচ্ছি। {{next_step}}"],
    ['bn', "এখান থেকে {{counselor}} দেখবেন। {{next_step}}"],
    ['banglish', "{{counselor}} apnar file niyechen, ekhanei message korben. {{next_step}}"],
    ['banglish', "{{program}} er jonno {{counselor}} ke diye dicchi. {{next_step}}"],
    ['banglish', "Ekhane theke {{counselor}} dekben. {{next_step}}"]
  ],
  human_takeover: [
    ['en', "Sure — a counselor will take this over and reply here."],
    ['en', "Passing this to a counselor now. They'll message you here."],
    ['en', "Understood. A human counselor will pick this up here."],
    ['en', "No problem — I've asked a counselor to join this chat."],
    ['bn', "অবশ্যই — একজন কাউন্সেলর এটা দেখবেন, এখানেই লিখবেন।"],
    ['bn', "এখনই কাউন্সেলরকে জানাচ্ছি। তিনি এখানে মেসেজ করবেন।"],
    ['bn', "বুঝেছি। একজন মানুষ এই চ্যাট দেখবেন।"],
    ['banglish', "Obosshoi — ekjon counselor eta dekhen, ekhanei likhben."],
    ['banglish', "Ekhoni counselor ke janacchi. Uni ekhane message korben."],
    ['banglish', "Bujhechi. Ekjon manush ei chat ta dekhen."]
  ],
  spam_warning: [
    ['en', "I can only help with South Korea study questions."],
    ['en', "This looks like promotional or repeated content. Keep the chat to your study plans."],
    ['en', "I can't respond to advertising or spam — send your education question instead."],
    ['en', "Please avoid links, promotions or repeated messages. I'm here for admissions questions."],
    ['bn', "আমি শুধু দক্ষিণ কোরিয়ার পড়াশোনা নিয়ে সাহায্য করতে পারি।"],
    ['bn', "এটি প্রচার বা পুনরাবৃত্তি মনে হচ্ছে। পড়াশোনার বিষয়েই লিখুন।"],
    ['bn', "বিজ্ঞাপন বা স্প্যামে সাড়া দিতে পারি না। শিক্ষা সংক্রান্ত প্রশ্ন পাঠান।"],
    ['banglish', "Ami sudhu South Korea study niye help korte pari."],
    ['banglish', "Eta promotion ba repeat mone hocche. Study plan niye likhun."],
    ['banglish', "Advertising ba spam e respond korte pari na. Education question pathan."]
  ],
  rate_limited: [
    ['en', "You're sending messages faster than I can reply. Give me a few minutes."],
    ['en', "I need a short pause to catch up — message again in a few minutes."],
    ['en', "Too many at once. I'll be ready again shortly."],
    ['en', "Let's slow down for a moment, then send one question."],
    ['bn', "খুব দ্রুত একাধিক মেসেজ আসছে। কয়েক মিনিট পর আবার লিখুন।"],
    ['bn', "একটু বিরতি দরকার। কয়েক মিনিট পর মেসেজ করুন।"],
    ['bn', "একসাথে অনেক মেসেজ। কিছুক্ষণ পর আবার চেষ্টা করুন।"],
    ['banglish', "Khub fast message pathacchen. Koyek minute por abar likhun."],
    ['banglish', "Ektu break dorkar. Koyek minute por message korun."],
    ['banglish', "Ek sathe onek message. Kichukkhon por abar try korun."]
  ],
  followup: [
    ['en', "{{name}}, your {{program}} enquiry is still open. Send the next detail when you can."],
    ['en', "The {{program}} check is waiting on a couple of details whenever you're free."],
    ['en', "Picking this back up — {{program}} is still in progress."],
    ['en', "Whenever you're ready, the {{program}} enquiry can continue."],
    ['bn', "{{name}}, {{program}} নিয়ে আপনার এনকোয়েরি খোলা আছে। সুবিধামতো বাকি তথ্য পাঠান।"],
    ['bn', "{{program}} যাচাইয়ে আরও দুটো তথ্য দরকার, যখন সময় পাবেন।"],
    ['bn', "আবার শুরু করা যাক — {{program}} এখনো চলছে।"],
    ['banglish', "{{name}}, {{program}} niye enquiry khola ache. Shubidhamoto baki info pathan."],
    ['banglish', "{{program}} check e aro duto detail lagbe, jokhon free hoben."],
    ['banglish', "Abar start kori — {{program}} ekhono cholche."],
    ['en', "{{name}}, no rush at all — your {{program}} enquiry is still open whenever you'd like to continue."],
    ['en', "Hope things are going well, {{name}}. When you have a moment, a couple of details would let us move your {{program}} check forward."],
    ['en', "Just checking in on your {{program}} enquiry — reply whenever it suits you and we'll pick up from there."],
    ['en', "Your {{program}} enquiry is saved and ready. Send the remaining details whenever you're comfortable."],
    ['bn', "কোনো তাড়া নেই, {{name}} — আপনার {{program}} এনকোয়েরি যখন খুশি চালিয়ে যেতে পারেন।"],
    ['bn', "আশা করি ভালো আছেন, {{name}}। একটু সময় পেলে বাকি কয়েকটা তথ্য দিলেই {{program}} যাচাই এগিয়ে নিতে পারব।"],
    ['bn', "{{program}} এনকোয়েরিটা এখনো সেভ আছে — সুবিধামতো উত্তর দিলেই আমরা সেখান থেকেই শুরু করব।"],
    ['bn', "আপনার {{program}} এনকোয়েরি প্রস্তুত আছে। যখন আরাম লাগে, বাকি তথ্যটুকু পাঠিয়ে দিন।"],
    ['banglish', "Kono tara nei, {{name}} — apnar {{program}} enquiry jokhon khushi tokhon continue korte parben."],
    ['banglish', "Asha kori bhalo achen, {{name}}. Ektu somoy pele baki koyekta detail dilei {{program}} check aro ahead nite parbo."],
    ['banglish', "{{program}} enquiry ta ekhono save ache — shubidhamoto uttor dile amra sekhan theke-i shuru korbo."],
    ['banglish', "Apnar {{program}} enquiry ready ache. Jokhon aaram lagbe, baki infotuku pathiye din."],
    ['banglish', "Ektu check kore dekhlam, {{program}} er jonno shudhu koyekta detail baki. Jokhon free hoben, janaben."],
    ['banglish', "Kono chap nei — {{program}} niye apnar question thakle o jiggesh korte paren, ba baki info pathate paren."]
  ],
  closing: [
    ['en', "Closing this for now — message again whenever you need us."],
    ['en', "All done for today. Your notes are saved."],
    ['en', "I'll close the chat here; you can restart anytime."],
    ['en', "Pausing this enquiry. Send a message whenever you want to continue."],
    ['bn', "আপাতত বন্ধ করছি — প্রয়োজন হলে আবার মেসেজ করুন।"],
    ['bn', "আজকের মতো শেষ। আপনার তথ্য সেভ আছে।"],
    ['bn', "চ্যাটটি এখানে বন্ধ করছি; যখন চান আবার শুরু করা যাবে।"],
    ['banglish', "Ekhonkar moto bondho korchi — dorkar hole abar message korun."],
    ['banglish', "Ajker moto sesh. Apnar info save ache."],
    ['banglish', "Chat ta ekhane bondho korchi; jokhon chan abar start korte parben."]
  ],
  error: [
    ['en', "Something went wrong on my side. Your details are safe — try again in a moment."],
    ['en', "That step didn't complete. Send it again and I'll retry."],
    ['en', "Temporary issue here. I've logged it for the team."],
    ['en', "I'm having trouble processing that. Try once more, or ask for a counselor."],
    ['bn', "আমার দিকে একটা সমস্যা হয়েছে। আপনার তথ্য নিরাপদ — একটু পর আবার চেষ্টা করুন।"],
    ['bn', "ধাপটি শেষ হয়নি। আবার পাঠান, চেষ্টা করব।"],
    ['bn', "সাময়িক সমস্যা। টিমের জন্য লগ করা হয়েছে।"],
    ['banglish', "Amar dike problem hoyeche. Apnar info safe — ektu por abar try korun."],
    ['banglish', "Step ta sesh hoyni. Abar pathan, retry korbo."],
    ['banglish', "Temporary issue. Team er jonno log kora hoyeche."]
  ],
  answer: [
    ['en', "{{next_step}}"],
    ['en', "That one needs a counselor's confirmation. {{next_step}}"],
    ['en', "I can only give the general picture: {{next_step}}"],
    ['en', "Good question — {{next_step}}"],
    ['bn', "{{next_step}}"],
    ['bn', "এটার জন্য কাউন্সেলরের নিশ্চিত করা দরকার। {{next_step}}"],
    ['bn', "সাধারণ ধারণা দিতে পারি: {{next_step}}"],
    ['banglish', "{{next_step}}"],
    ['banglish', "Eta counselor confirm korben. {{next_step}}"],
    ['banglish', "General idea dite pari: {{next_step}}"]
  ]
};

// Unified prompt templates: five pre-written variants per prompt, per language.
// Keep these in sync with lib/voice.cjs PROMPT_Q (the offline floor).
const PROMPT_TEMPLATES = {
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

const AFFIRMATIONS = {
  en: [
    'Got it.', 'Good to know.', 'That helps.', 'Noted.',
    'Understood.', 'Alright.', 'Clear, got that.', 'Makes sense.',
    'That works.', 'Good.', 'All noted.', 'Right, got it.'
  ],
  bn: [
    'জি, খুব ভালো।', 'জি, বুঝতে পেরেছি।', 'ঠিক আছে।', 'জি, নোট করে নিলাম।',
    'বুঝতে পেরেছি।', 'অবশ্যই।', 'খুব ভালো।', 'আচ্ছা, ঠিক আছে।',
    'জি, এটি সহায়ক হবে।', 'ঠিক আছে, বুঝতে পেরেছি।', 'বেশ, নোট করে নিলাম।', 'জি, পরিষ্কার।'
  ],
  banglish: [
    'Ji, khub bhalo.', 'Ji, bujhte perechi.', 'Thik ache.', 'Ji, note kore nilam.',
    'Bujhte perechi.', 'Obosshoi.', 'Khub bhalo.', 'Achha, thik ache.',
    'Ji, eti sohayok hobe.', 'Thik ache, bujhte perechi.', 'Besh, note nilam.', 'Ji, porishkar.'
  ]
};

const FIELD_PROMPTS = {
  target_program: {
    en: "Which programme are you interested in? (EAP / KLP / Bachelor's / Master's / PhD)",
    bn: "আপনি কোন প্রোগ্রামে আগ্রহী? (EAP / KLP / ব্যাচেলর / মাস্টার্স / PhD)",
    banglish: "Kon program e interested? (EAP / KLP / Bachelor / Masters / PhD)"
  },
  full_name: {
    en: "What is your full name?",
    bn: "আপনার পূর্ণ নাম কী?",
    banglish: "Apnar full name ki?"
  },
  preferred_name: {
    en: "What name would you like me to use?",
    bn: "আপনাকে কী নামে ডাকব?",
    banglish: "Apnake kon name e dakbo?"
  },
  gender: {
    en: "What is your gender? (male / female / other / prefer not to say)",
    bn: "আপনার লিঙ্গ কী? (পুরুষ / নারী / অন্যান্য / বলতে চাই না)",
    banglish: "Apnar gender ki? (male / female / other / prefer not to say)"
  },
  date_of_birth: {
    en: "What is your date of birth? (YYYY-MM-DD)",
    bn: "আপনার জন্মতারিখ কী? (YYYY-MM-DD)",
    banglish: "Apnar date of birth ki? (YYYY-MM-DD)"
  },
  nationality: {
    en: "What is your nationality?",
    bn: "আপনার জাতীয়তা কী?",
    banglish: "Apnar nationality ki?"
  },
  current_country: {
    en: "Which country are you in now?",
    bn: "আপনি এখন কোন দেশে আছেন?",
    banglish: "Apni ekhon kon country te achen?"
  },
  city: {
    en: "Which city do you live in?",
    bn: "আপনি কোন শহরে থাকেন?",
    banglish: "Apni kon city te thaken?"
  },
  phone: {
    en: "What WhatsApp number should our counselor use to follow up?",
    bn: "কাউন্সেলর ফলো-আপের জন্য আপনার WhatsApp নম্বরটি একটু জানাবেন?",
    banglish: "Counselor follow-up-er jonno apnar WhatsApp number-ta ektu janaben?"
  },
  email: {
    en: "What is your email address?",
    bn: "আপনার ইমেইল ঠিকানা কী?",
    banglish: "Apnar email address ki?"
  },
  highest_education: {
    en: "What is your highest education so far? (SSC / HSC / Bachelor / Master / PhD / Diploma)",
    bn: "আপনার সর্বোচ্চ শিক্ষা কী? (SSC / HSC / ব্যাচেলর / মাস্টার্স / PhD / ডিপ্লোমা)",
    banglish: "Apnar highest education ki? (SSC / HSC / Bachelor / Masters / PhD / Diploma)"
  },
  graduation_year: {
    en: "In which year did you complete it?",
    bn: "কোন সালে সম্পন্ন করেছেন?",
    banglish: "Kon year e complete korchen?"
  },
  gpa: {
    en: "What is your GPA or CGPA?",
    bn: "আপনার GPA বা CGPA কত?",
    banglish: "Apnar GPA ba CGPA koto?"
  },
  gpa_scale: {
    en: "What is the GPA scale? (4, 5, 10 or 100)",
    bn: "GPA-এর স্কেল কত? (৪, ৫, ১০ বা ১০০)",
    banglish: "GPA scale koto? (4, 5, 10 ba 100)"
  },
  backlogs: {
    en: "How many backlogs do you have? (0 if none)",
    bn: "কতটি ব্যাকলগ আছে? (না থাকলে ০)",
    banglish: "Koyta backlog ache? (na thakle 0)"
  },
  english_test: {
    en: "Which English test have you taken? (IELTS / TOEFL / PTE / Duolingo / none / plan)",
    bn: "কোন ইংরেজি পরীক্ষা দিয়েছেন? (IELTS / TOEFL / PTE / Duolingo / নেই / দেব)",
    banglish: "Kon English test diyechen? (IELTS / TOEFL / PTE / Duolingo / none / plan)"
  },
  english_score: {
    en: "What is your English test score?",
    bn: "আপনার ইংরেজি পরীক্ষার স্কোর কত?",
    banglish: "Apnar English test score koto?"
  },
  korean_level: {
    en: "What is your Korean level? (TOPIK level, or Beginner / Intermediate / Advanced)",
    bn: "আপনার কোরিয়ান লেভেল কী? (TOPIK লেভেল, বা বিগিনার / ইন্টারমিডিয়েট / অ্যাডভান্সড)",
    banglish: "Apnar Korean level ki? (TOPIK level, ba Beginner / Intermediate / Advanced)"
  },
  target_intake: {
    en: "Which intake are you aiming for? (e.g. March 2027)",
    bn: "কোন ইনটেকের জন্য লক্ষ্য রেখেছেন? (যেমন মার্চ ২০২৭)",
    banglish: "Kon intake er jonno target korchen? (e.g. March 2027)"
  },
  budget_usd: {
    en: "What annual budget are you considering, in USD?",
    bn: "বার্ষিক বাজেট কত, ডলারে?",
    banglish: "Annual budget koto, USD te?"
  },
  sponsor: {
    en: "Who will sponsor your studies? (self / family / scholarship / other)",
    bn: "আপনার পড়াশোনার খরচ কে বহন করবেন? (নিজে / পরিবার / বৃত্তি / অন্যান্য)",
    banglish: "Apnar study sponsor ke? (self / family / scholarship / other)"
  },
  passport_status: {
    en: "Do you have a valid passport? (yes / no / in process)",
    bn: "আপনার বৈধ পাসপোর্ট আছে? (হ্যাঁ / না / প্রক্রিয়াধীন)",
    banglish: "Apnar valid passport ache? (yes / no / in process)"
  },
  documents_status: {
    en: "Which documents do you already have? (passport, transcript, certificate, bank statement)",
    bn: "কোন কোন ডকুমেন্ট আছে? (পাসপোর্ট, ট্রান্সক্রিপ্ট, সার্টিফিকেট, ব্যাংক স্টেটমেন্ট)",
    banglish: "Kon kon document ache? (passport, transcript, certificate, bank statement)"
  },
  work_years: {
    en: "How many years of work experience do you have?",
    bn: "কত বছরের কাজের অভিজ্ঞতা আছে?",
    banglish: "Koto bochor work experience ache?"
  },
  research_area: {
    en: "What research area are you interested in?",
    bn: "কোন গবেষণা ক্ষেত্রে আগ্রহী?",
    banglish: "Kon research area te interested?"
  },
  publications: {
    en: "How many research publications do you have?",
    bn: "কতটি গবেষণা প্রকাশনা আছে?",
    banglish: "Koyta publication ache?"
  },
  portfolio_url: {
    en: "Do you have a portfolio link to share?",
    bn: "শেয়ার করার মতো পোর্টফোলিও লিংক আছে?",
    banglish: "Share korar moto portfolio link ache?"
  },
  interview_ready: {
    en: "Have you prepared for an admission interview?",
    bn: "ভর্তি ইন্টারভিউয়ের প্রস্তুতি আছে?",
    banglish: "Admission interview er preparation ache?"
  }
};

const PROGRAMS = [
  {
    program_id: 'EAP', name: 'English for Academic Purposes', level: 'language', duration_months: 6,
    intakes: ['2027-03', '2027-09', '2028-03'],
    description: 'Academic English preparation for university study in South Korea.',
    required_documents: ['passport', 'transcript', 'certificate'],
    min_age: 16, max_age: null, active: true, sort_order: 1
  },
  {
    program_id: 'KLP', name: 'Korean Language Program', level: 'language', duration_months: 12,
    intakes: ['2027-03', '2027-06', '2027-09'],
    description: 'Korean language study, usually from beginner to TOPIK preparation.',
    required_documents: ['passport', 'transcript', 'certificate'],
    min_age: 16, max_age: null, active: true, sort_order: 2
  },
  {
    program_id: 'BACHELOR', name: "Bachelor's Degree", level: 'undergraduate', duration_months: 48,
    intakes: ['2027-03', '2027-09'],
    description: 'Undergraduate study at a South Korean university.',
    required_documents: ['passport', 'transcript', 'certificate', 'language_score', 'financial_proof'],
    min_age: 17, max_age: null, active: true, sort_order: 3
  },
  {
    program_id: 'MASTER', name: "Master's Degree", level: 'postgraduate', duration_months: 24,
    intakes: ['2027-03', '2027-09'],
    description: 'Postgraduate study at a South Korean university.',
    required_documents: ['passport', 'transcript', 'certificate', 'language_score', 'financial_proof', 'recommendation'],
    min_age: 20, max_age: null, active: true, sort_order: 4
  },
  {
    program_id: 'PHD', name: 'Doctoral Degree', level: 'doctorate', duration_months: 36,
    intakes: ['2027-03', '2027-09'],
    description: 'Doctoral research at a South Korean university.',
    required_documents: ['passport', 'transcript', 'certificate', 'language_score', 'research_proposal', 'recommendation'],
    min_age: 22, max_age: null, active: true, sort_order: 5
  }
];

const COUNSELORS = [
  {
    counselor_id: 'CNS-RINA', name: 'Rina Akter', email: 'rina@endowglobal.example',
    phone: '', wa_number: '', programs: ['EAP', 'KLP', 'BACHELOR', 'MASTER'],
    languages: ['bn', 'en', 'banglish'], max_capacity: 25, active_assignments: 0,
    active: true, priority: 10, last_assigned_ms: 0, timezone: 'Asia/Dhaka',
    is_sample: false, notes: 'Bangladesh desk; language and undergraduate applications.'
  },
  {
    counselor_id: 'CNS-ANIS', name: 'Anisur Hasan', email: 'anisur@endowglobal.example',
    phone: '', wa_number: '', programs: ['BACHELOR', 'MASTER', 'PHD'],
    languages: ['en', 'bn'], max_capacity: 20, active_assignments: 0,
    active: true, priority: 20, last_assigned_ms: 0, timezone: 'Asia/Dhaka',
    is_sample: false, notes: 'STEM and postgraduate applications.'
  },
  {
    counselor_id: 'CNS-MINA', name: 'Mina Park', email: 'mina@endowglobal.example',
    phone: '', wa_number: '', programs: ['MASTER', 'PHD'],
    languages: ['en'], max_capacity: 15, active_assignments: 0,
    active: true, priority: 30, last_assigned_ms: 0, timezone: 'Asia/Seoul',
    is_sample: false, notes: 'Korean universities; research and doctoral applications.'
  },
  {
    counselor_id: 'CNS-SADIA', name: 'Sadia Rahman', email: 'sadia@endowglobal.example',
    phone: '', wa_number: '', programs: ['EAP', 'KLP'],
    languages: ['bn', 'banglish', 'en'], max_capacity: 30, active_assignments: 0,
    active: true, priority: 5, last_assigned_ms: 0, timezone: 'Asia/Dhaka',
    is_sample: false, notes: 'Language-programme specialist.'
  },
  {
    counselor_id: 'CNS-ARIF', name: 'Arif Chowdhury', email: 'arif@endowglobal.example',
    phone: '', wa_number: '', programs: ['BACHELOR'],
    languages: ['en'], max_capacity: 10, active_assignments: 0,
    active: false, priority: 40, last_assigned_ms: 0, timezone: 'Asia/Dhaka',
    is_sample: false, notes: 'On leave — inactive, must not receive assignments.'
  }
];

// Active, future-dated seed rows. Requirements are what make eligibility and
// counselor matching testable end to end. Deadlines are deliberately after
// 2026-11 so the fixtures never fail on a passed deadline.
const REQUIREMENTS_SEED = [
  {
    requirement_id: 'REQ-EAP-BASE', university_id: '*', university_name: 'EAP baseline',
    program_id: 'EAP', intake: '*', gpa_min: null, gpa_scale: null,
    language_test: '*', language_min: null, korean_required: false, korean_min: null,
    backlogs_max: null, work_experience_required: false, work_years_min: null,
    portfolio_required: false, interview_required: false, research_required: false,
    deadline: '2027-01-15', tuition_usd: null, scholarship_available: false,
    extra_criteria_json: '[]', source: 'ENDOW-SEED-2026-11', active: true,
    effective_from: '2026-01-01', effective_to: '', notes: 'Language programme baseline; no GPA minimum.'
  },
  {
    requirement_id: 'REQ-KLP-BASE', university_id: '*', university_name: 'KLP baseline',
    program_id: 'KLP', intake: '*', gpa_min: null, gpa_scale: null,
    language_test: '*', language_min: null, korean_required: false, korean_min: null,
    backlogs_max: null, work_experience_required: false, work_years_min: null,
    portfolio_required: false, interview_required: false, research_required: false,
    deadline: '2027-07-15', tuition_usd: null, scholarship_available: false,
    extra_criteria_json: '[]', source: 'ENDOW-SEED-2026-11', active: true,
    effective_from: '2026-01-01', effective_to: '', notes: 'Beginners accepted; TOPIK not required at entry.'
  },
  {
    requirement_id: 'REQ-BACHELOR-BASE', university_id: '*', university_name: 'Bachelor baseline',
    program_id: 'BACHELOR', intake: '*', gpa_min: 2.5, gpa_scale: 4,
    language_test: 'IELTS', language_min: 5.5, korean_required: false, korean_min: null,
    backlogs_max: null, work_experience_required: false, work_years_min: null,
    portfolio_required: false, interview_required: false, research_required: false,
    deadline: '2027-01-15', tuition_usd: null, scholarship_available: true,
    extra_criteria_json: '[]', source: 'ENDOW-SEED-2026-11', active: true,
    effective_from: '2026-01-01', effective_to: '', notes: 'Programme baseline for undergraduate entry.'
  },
  {
    requirement_id: 'REQ-BACHELOR-SNU', university_id: 'SNU', university_name: 'Seoul National University',
    program_id: 'BACHELOR', intake: '2027-03', gpa_min: 3.5, gpa_scale: 4,
    language_test: 'IELTS', language_min: 6.5, korean_required: false, korean_min: null,
    backlogs_max: null, work_experience_required: false, work_years_min: null,
    portfolio_required: false, interview_required: false, research_required: false,
    deadline: '2027-01-15', tuition_usd: null, scholarship_available: true,
    extra_criteria_json: '[]', source: 'ENDOW-SEED-2026-11', active: true,
    effective_from: '2026-01-01', effective_to: '', notes: 'Competitive undergraduate row.'
  },
  {
    requirement_id: 'REQ-BACHELOR-KU', university_id: 'KU', university_name: 'Korea University',
    program_id: 'BACHELOR', intake: '2027-03', gpa_min: 3.0, gpa_scale: 4,
    language_test: 'IELTS', language_min: 6.0, korean_required: false, korean_min: null,
    backlogs_max: null, work_experience_required: false, work_years_min: null,
    portfolio_required: false, interview_required: false, research_required: false,
    deadline: '2027-01-31', tuition_usd: null, scholarship_available: true,
    extra_criteria_json: '[]', source: 'ENDOW-SEED-2026-11', active: true,
    effective_from: '2026-01-01', effective_to: '', notes: 'Mid-tier undergraduate row.'
  },
  {
    requirement_id: 'REQ-MASTER-BASE', university_id: '*', university_name: 'Master baseline',
    program_id: 'MASTER', intake: '*', gpa_min: 2.75, gpa_scale: 4,
    language_test: 'IELTS', language_min: 6.0, korean_required: false, korean_min: null,
    backlogs_max: null, work_experience_required: false, work_years_min: null,
    portfolio_required: false, interview_required: false, research_required: false,
    deadline: '2027-01-15', tuition_usd: null, scholarship_available: true,
    extra_criteria_json: '[]', source: 'ENDOW-SEED-2026-11', active: true,
    effective_from: '2026-01-01', effective_to: '', notes: 'Postgraduate baseline.'
  },
  {
    requirement_id: 'REQ-MASTER-SNU', university_id: 'SNU', university_name: 'Seoul National University',
    program_id: 'MASTER', intake: '2027-03', gpa_min: 3.3, gpa_scale: 4,
    language_test: 'IELTS', language_min: 6.5, korean_required: false, korean_min: null,
    backlogs_max: null, work_experience_required: false, work_years_min: null,
    portfolio_required: false, interview_required: false, research_required: false,
    deadline: '2027-01-15', tuition_usd: null, scholarship_available: true,
    extra_criteria_json: '[]', source: 'ENDOW-SEED-2026-11', active: true,
    effective_from: '2026-01-01', effective_to: '', notes: 'Competitive postgraduate row.'
  },
  {
    requirement_id: 'REQ-PHD-BASE', university_id: '*', university_name: 'PhD baseline',
    program_id: 'PHD', intake: '*', gpa_min: 3.0, gpa_scale: 4,
    language_test: 'IELTS', language_min: 6.5, korean_required: false, korean_min: null,
    backlogs_max: null, work_experience_required: false, work_years_min: null,
    portfolio_required: false, interview_required: false, research_required: true,
    deadline: '2027-01-15', tuition_usd: null, scholarship_available: true,
    extra_criteria_json: '[]', source: 'ENDOW-SEED-2026-11', active: true,
    effective_from: '2026-01-01', effective_to: '', notes: 'Doctoral baseline; research proposal needed.'
  }
];

const REQUIREMENTS_SAMPLE = [
  {
    requirement_id: 'SAMPLE-BASELINE-BACHELOR',
    university_id: '*', university_name: 'Programme baseline (sample)',
    program_id: 'BACHELOR', intake: '*',
    gpa_min: 2.5, gpa_scale: 4, language_test: 'IELTS', language_min: 5.5,
    korean_required: false, korean_min: null, backlogs_max: 5,
    work_experience_required: false, work_years_min: null,
    portfolio_required: false, interview_required: false, research_required: false,
    deadline: '', tuition_usd: null, scholarship_available: null,
    extra_criteria_json: '[]', source: 'SAMPLE — replace with official published criteria',
    active: false, effective_from: '', effective_to: '',
    notes: 'Inactive sample row. It exists only to show the import format. Do not activate without an official source.'
  },
  {
    requirement_id: 'SAMPLE-SNU-BACHELOR',
    university_id: 'SNU', university_name: 'Seoul National University (sample)',
    program_id: 'BACHELOR', intake: '2027-03',
    gpa_min: 3.5, gpa_scale: 4, language_test: 'IELTS', language_min: 6.5,
    korean_required: false, korean_min: null, backlogs_max: 1,
    work_experience_required: false, work_years_min: null,
    portfolio_required: false, interview_required: false, research_required: false,
    deadline: '2026-09-30', tuition_usd: null, scholarship_available: null,
    extra_criteria_json: '[]', source: 'SAMPLE — replace with official published criteria',
    active: false, effective_from: '', effective_to: '',
    notes: 'Inactive sample row. Do not present this as a real requirement.'
  }
];

function slotsOf(body) {
  const out = [];
  const re = /\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g;
  let m;
  while ((m = re.exec(body)) !== null) out.push(m[1]);
  return [...new Set(out)];
}

const now = new Date().toISOString();
const templateRows = [];
for (const category of Object.keys(TEMPLATES)) {
  const list = TEMPLATES[category];
  if (list.length < 10) throw new Error(`${category}: expected at least 10 variations, got ${list.length}`);
  list.forEach(([language, body], i) => {
    templateRows.push({
      template_id: `tpl_${category}_${language}_${String(i + 1).padStart(2, '0')}`,
      category,
      prompt_key: '',
      language,
      variation_no: i + 1,
      body,
      slots: JSON.stringify(slotsOf(body)),
      active: true,
      weight: 1,
      use_count: 0,
      last_used_ms: 0,
      notes: 'Seed template. Edit in the Data Table; re-running setup will not overwrite it.',
      updated_at: now
    });
  });
}

for (const field of Object.keys(FIELD_PROMPTS)) {
  for (const language of ['en', 'bn', 'banglish']) {
    templateRows.push({
      template_id: `fp_${field}_${language}`,
      category: 'field_prompt',
      prompt_key: field,
      language,
      variation_no: 1,
      body: FIELD_PROMPTS[field][language],
      slots: '[]',
      active: true,
      weight: 1,
      use_count: 0,
      last_used_ms: 0,
      notes: 'Field prompt. Edit the wording in the Data Table.',
      updated_at: now
    });
  }
}

for (const promptKey of Object.keys(PROMPT_TEMPLATES)) {
  for (const language of ['en', 'bn', 'banglish']) {
    const list = PROMPT_TEMPLATES[promptKey][language];
    if (list.length !== 5) throw new Error(`${promptKey}/${language}: expected 5 variations, got ${list.length}`);
    list.forEach((body, i) => {
      templateRows.push({
        template_id: `qp_${promptKey}_${language}_${String(i + 1).padStart(2, '0')}`,
        category: 'question_prompt',
        prompt_key: promptKey,
        language,
        variation_no: i + 1,
        body,
        slots: JSON.stringify(slotsOf(body)),
        active: true,
        weight: 1,
        use_count: 0,
        last_used_ms: 0,
        notes: 'Unified question prompt. Edit the wording in the Data Table.',
        updated_at: now
      });
    });
  }
}

for (const language of ['en', 'bn', 'banglish']) {
  AFFIRMATIONS[language].forEach((body, i) => {
    templateRows.push({
      template_id: `aff_${language}_${String(i + 1).padStart(2, '0')}`,
      category: 'affirmation',
      prompt_key: 'affirmation',
      language,
      variation_no: i + 1,
      body,
      slots: '[]',
      active: true,
      weight: 1,
      use_count: 0,
      last_used_ms: 0,
      notes: 'Affirmation bank. Rotation uses the last four; keep at least eight active.',
      updated_at: now
    });
  });
}

// Humanized copy review: template_id -> body. Applied after generation so the
// approved wording lives in one reviewable file and survives a rebuild.
const OVERRIDES_PATH = join(DATA, 'template-overrides.json');
const overrides = existsSync(OVERRIDES_PATH) ? JSON.parse(readFileSync(OVERRIDES_PATH, 'utf8')) : {};
for (const row of templateRows) {
  if (overrides[row.template_id] !== undefined) {
    row.body = overrides[row.template_id];
    row.slots = JSON.stringify(slotsOf(row.body));
  }
}

// Fields the bot no longer collects never get a field_prompt row.
const REMOVED_FIELDS = ['gender', 'nationality'];
for (let i = templateRows.length - 1; i >= 0; i -= 1) {
  const row = templateRows[i];
  if (row.category === 'field_prompt' && REMOVED_FIELDS.includes(row.prompt_key)) templateRows.splice(i, 1);
}

writeFileSync(join(DATA, 'templates.seed.json'), JSON.stringify(templateRows, null, 2) + '\n');
writeFileSync(join(DATA, 'programs.seed.json'), JSON.stringify(PROGRAMS, null, 2) + '\n');
// The live counsellor roster is maintained by the business and is larger than
// the sample set this generator knows about. Never overwrite it by default.
const counselorsPath = join(DATA, 'counselors.seed.json');
const resetCounselors = process.argv.includes('--reset-counselors');
let counselorCount = COUNSELORS.length;
let counselorsPreserved = false;
if (resetCounselors || !existsSync(counselorsPath)) {
  writeFileSync(counselorsPath, JSON.stringify(COUNSELORS, null, 2) + '\n');
} else {
  counselorCount = JSON.parse(readFileSync(counselorsPath, 'utf8')).length;
  counselorsPreserved = true;
}
writeFileSync(join(DATA, 'requirements.sample.json'), JSON.stringify(REQUIREMENTS_SAMPLE, null, 2) + '\n');
writeFileSync(join(DATA, 'requirements.seed.json'), JSON.stringify(REQUIREMENTS_SEED, null, 2) + '\n');

console.log(`templates.seed.json      ${templateRows.length} rows (message categories + extended follow-up + field prompts + question prompts x 5 + affirmations)`);
console.log(`programs.seed.json       ${PROGRAMS.length} rows`);
console.log(`counselors.seed.json     ${counselorCount} rows${counselorsPreserved ? ' (preserved roster)' : ''}`);
console.log(`requirements.sample.json ${REQUIREMENTS_SAMPLE.length} inactive rows`);
console.log(`requirements.seed.json   ${REQUIREMENTS_SEED.length} active rows`);
