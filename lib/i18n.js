// Every bot line, in Hindi (Devanagari, for better TTS), Bengali, Tamil and English.
// Messages to the counterparty are generated from structured deal fields, never by
// translating the initiator's transcript.

import { amountPhrase, amountWords, formatINR } from './numbers.js';
import { ymd, weekday } from './dates.js';

export const LANGS = ['hi', 'bn', 'ta', 'en'];
export const LANG_NAMES = { hi: 'हिंदी', bn: 'বাংলা', ta: 'தமிழ்', en: 'English' };
export const BCP47 = { hi: 'hi-IN', bn: 'bn-IN', ta: 'ta-IN', en: 'en-IN' };

const MONTH = {
  hi: ['जनवरी', 'फ़रवरी', 'मार्च', 'अप्रैल', 'मई', 'जून', 'जुलाई', 'अगस्त', 'सितंबर', 'अक्टूबर', 'नवंबर', 'दिसंबर'],
  bn: ['জানুয়ারি', 'ফেব্রুয়ারি', 'মার্চ', 'এপ্রিল', 'মে', 'জুন', 'জুলাই', 'আগস্ট', 'সেপ্টেম্বর', 'অক্টোবর', 'নভেম্বর', 'ডিসেম্বর'],
  ta: ['ஜனவரி', 'பிப்ரவரி', 'மார்ச்', 'ஏப்ரல்', 'மே', 'ஜூன்', 'ஜூலை', 'ஆகஸ்ட்', 'செப்டம்பர்', 'அக்டோபர்', 'நவம்பர்', 'டிசம்பர்'],
  en: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
};
const WEEKDAY = {
  hi: ['रविवार', 'सोमवार', 'मंगलवार', 'बुधवार', 'गुरुवार', 'शुक्रवार', 'शनिवार'],
  bn: ['রবিবার', 'সোমবার', 'মঙ্গলবার', 'বুধবার', 'বৃহস্পতিবার', 'শুক্রবার', 'শনিবার'],
  ta: ['ஞாயிற்றுக்கிழமை', 'திங்கட்கிழமை', 'செவ்வாய்க்கிழமை', 'புதன்கிழமை', 'வியாழக்கிழமை', 'வெள்ளிக்கிழமை', 'சனிக்கிழமை'],
  en: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
};

export function dateText(isoDate, lang, today) {
  if (!isoDate) return '';
  const { y, m, d } = ymd(isoDate);
  const showYear = !today || ymd(today).y !== y;
  const wd = WEEKDAY[lang][weekday(isoDate)];
  if (lang === 'en') return `${wd}, ${d} ${MONTH.en[m - 1]}${showYear ? ' ' + y : ''}`;
  return `${d} ${MONTH[lang][m - 1]}${showYear ? ' ' + y : ''}, ${wd}`;
}
export function shortDate(isoDate, lang) {
  const { d, m } = ymd(isoDate);
  return `${d} ${MONTH[lang][m - 1].slice(0, lang === 'en' ? 3 : 20)}`;
}

export const nameOf = (user, lang) => (user ? user.name[lang] || user.name.en : '?');

// {placeholders} are filled per language. A param may be a string or a function(lang).
const T = {
  understood: { hi: 'मैंने समझा: {clause} सही है?', bn: 'আমি বুঝেছি: {clause} ঠিক আছে?', ta: 'நான் புரிந்துகொண்டது: {clause} சரியா?', en: 'I understood: {clause} Is that right?' },

  cl_udhaar_cred: { hi: 'आपने {other} को {amount} उधार दिए। वो {date} तक लौटाएँगे।', bn: 'আপনি {other}-কে {amount} ধার দিয়েছেন। উনি {date}-এর মধ্যে ফেরত দেবেন।', ta: 'நீங்கள் {other}-க்கு {amount} கடன் கொடுத்தீர்கள். அவர் {date}-க்குள் திருப்பித் தருவார்.', en: 'you lent {other} {amount}. They will repay by {date}.' },
  cl_udhaar_debt: { hi: 'आपने {other} से {amount} उधार लिए, और {date} तक लौटाएँगे।', bn: 'আপনি {other}-এর কাছ থেকে {amount} ধার নিয়েছেন, আর {date}-এর মধ্যে ফেরত দেবেন।', ta: 'நீங்கள் {other}-இடம் {amount} கடன் வாங்கினீர்கள், {date}-க்குள் திருப்பித் தருவீர்கள்.', en: 'you borrowed {amount} from {other}, and will repay by {date}.' },
  cl_kaam_employer: { hi: 'आप काम के लिए {other} को हर महीने {amount} देंगे।{extra}', bn: 'আপনি কাজের জন্য {other}-কে প্রতি মাসে {amount} দেবেন।{extra}', ta: 'வேலைக்காக நீங்கள் {other}-க்கு மாதம் {amount} தருவீர்கள்.{extra}', en: 'you will pay {other} {amount} a month for work.{extra}' },
  cl_kaam_worker: { hi: '{other} काम के लिए आपको हर महीने {amount} देंगे।{extra}', bn: '{other} কাজের জন্য আপনাকে প্রতি মাসে {amount} দেবেন।{extra}', ta: 'வேலைக்காக {other} உங்களுக்கு மாதம் {amount} தருவார்.{extra}', en: '{other} will pay you {amount} a month for work.{extra}' },
  cl_sauda_customer: { hi: 'आप {other} को {amount} देंगे{due}।{extra}', bn: 'আপনি {other}-কে {amount} দেবেন{due}।{extra}', ta: 'நீங்கள் {other}-க்கு {amount} தருவீர்கள்{due}.{extra}', en: 'you will pay {other} {amount}{due}.{extra}' },
  cl_sauda_provider: { hi: '{other} आपको {amount} देंगे{due}।{extra}', bn: '{other} আপনাকে {amount} দেবেন{due}।{extra}', ta: '{other} உங்களுக்கு {amount} தருவார்{due}.{extra}', en: '{other} will pay you {amount}{due}.{extra}' },
  due_part: { hi: ', {date} तक', bn: ', {date}-এর মধ্যে', ta: ', {date}-க்குள்', en: ' by {date}' },
  leave_note: { hi: ' साथ में महीने में {n} पेड छुट्टी।', bn: ' সঙ্গে মাসে {n} দিন সবেতন ছুটি।', ta: ' மாதம் {n} நாள் சம்பளத்துடன் விடுப்பு.', en: ' Plus {n} paid leave days a month.' },

  what_wrong: { hi: 'क्या ग़लत है — नाम, पैसे, या तारीख़?', bn: 'কী ভুল — নাম, টাকা, না তারিখ?', ta: 'எது தவறு — பெயர், தொகை, அல்லது தேதி?', en: "What's wrong — the name, the amount, or the date?" },
  ask_name: { hi: 'किसके साथ का हिसाब है? सिर्फ़ नाम बोलिए।', bn: 'কার সঙ্গে হিসাব? শুধু নামটা বলুন।', ta: 'யாருடன் கணக்கு? பெயரை மட்டும் சொல்லுங்கள்.', en: 'Who is this with? Just say the name.' },
  ask_amount: { hi: 'कितने पैसे? सिर्फ़ रक़म बोलिए।', bn: 'কত টাকা? শুধু অঙ্কটা বলুন।', ta: 'எவ்வளவு பணம்? தொகையை மட்டும் சொல்லுங்கள்.', en: 'How much? Just say the amount.' },
  ask_date: { hi: 'कब तक लौटाएँगे? सिर्फ़ तारीख़ बोलिए।', bn: 'কবে ফেরত দেবেন? শুধু তারিখটা বলুন।', ta: 'எப்போது திருப்பித் தருவார்கள்? தேதியை மட்டும் சொல்லுங்கள்.', en: 'By when will it be repaid? Just say the date.' },
  unknown_contact: { hi: '"{name}" नाम का कोई contact नहीं मिला।', bn: '"{name}" নামে কোনো কন্ট্যাক্ট পাইনি।', ta: '"{name}" என்ற பெயரில் தொடர்பு இல்லை.', en: 'No contact named "{name}".' },
  which_contact: { hi: '{name} नाम के दो लोग हैं — कौन से?', bn: '{name} নামে দুজন আছেন — কোনজন?', ta: '{name} என்ற பெயரில் இருவர் இருக்கிறார்கள் — யார்?', en: 'There are two contacts named {name} — which one?' },

  sent_to_cp: { hi: 'ठीक है। {other} को भेज दिया, उनके जवाब का इंतज़ार है।', bn: 'ঠিক আছে। {other}-কে পাঠিয়েছি, ওঁর উত্তরের অপেক্ষা।', ta: 'சரி. {other}-க்கு அனுப்பிவிட்டேன், அவர் பதிலுக்காகக் காத்திருக்கிறோம்.', en: 'Done. Sent to {other}; waiting for their reply.' },
  consent: { hi: '{other} आपके साथ एक हिसाब सेव करना चाहते हैं। इसमें आप दोनों की आवाज़ रहेगी, और दोनों इसे कभी भी सुन सकते हैं।', bn: '{other} আপনার সঙ্গে একটা হিসাব সেভ করতে চান। এতে আপনাদের দুজনের গলা থাকবে, আর দুজনেই যেকোনো সময় শুনতে পারবেন।', ta: '{other} உங்களுடன் ஒரு கணக்கைச் சேமிக்க விரும்புகிறார். இதில் உங்கள் இருவரின் குரலும் இருக்கும், இருவரும் எப்போது வேண்டுமானாலும் கேட்கலாம்.', en: '{other} wants to save a record of a deal with you. It will keep both your voices, and both of you can listen to it any time.' },
  cp_ask: { hi: '{other} कह रहे हैं: {clause} क्या यह सही है? हाँ या ना बोलिए।', bn: '{other} বলছেন: {clause} এটা কি ঠিক? হ্যাঁ বা না বলুন।', ta: '{other} சொல்கிறார்: {clause} இது சரியா? ஆம் அல்லது இல்லை என்று சொல்லுங்கள்.', en: '{other} says {clause} Is that right? Say yes or no.' },
  counter_ask: { hi: '{other} कहते हैं कि शर्तें अलग थीं: {clause} क्या यह सही है?', bn: '{other} বলছেন শর্ত অন্যরকম ছিল: {clause} এটা কি ঠিক?', ta: '{other} சொல்கிறார், நிபந்தனைகள் வேறு: {clause} இது சரியா?', en: '{other} says the terms were different: {clause} Is that right?' },
  ask_counter: { hi: 'क्या अलग था? पैसे और तारीख़ बोलिए।', bn: 'কী আলাদা ছিল? টাকা আর তারিখ বলুন।', ta: 'என்ன வித்தியாசம்? தொகையையும் தேதியையும் சொல்லுங்கள்.', en: 'What was different? Say the amount and the date.' },
  rejected_to_init: { hi: '{other} ने यह हिसाब नहीं माना।', bn: '{other} এই হিসাবটা মানেননি।', ta: '{other} இந்தக் கணக்கை ஏற்கவில்லை.', en: '{other} did not agree to this record.' },
  rejected_to_cp: { hi: 'ठीक है, यह हिसाब सेव नहीं हुआ।', bn: 'ঠিক আছে, হিসাবটা সেভ হয়নি।', ta: 'சரி, இந்தக் கணக்கு சேமிக்கப்படவில்லை.', en: 'OK, this record was not saved.' },
  voice_deleted: { hi: ' आपकी आवाज़ नहीं रखी गई।', bn: ' আপনার গলা রাখা হয়নি।', ta: ' உங்கள் குரல் வைக்கப்படவில்லை.', en: ' Your voice was not kept.' },

  confirmed: { hi: 'हिसाब पक्का हुआ। दोनों की हामी रिकॉर्ड हो गई।', bn: 'হিসাব পাকা হলো। দুজনের সম্মতি রেকর্ড হয়েছে।', ta: 'கணக்கு உறுதியானது. இருவரின் சம்மதமும் பதிவானது.', en: 'The record is confirmed. Both agreements are saved.' },
  disclaimer: { hi: 'यह दोनों की सहमति का रिकॉर्ड है, क़ानूनी कॉन्ट्रैक्ट नहीं।', bn: 'এটা দুজনের সম্মতির রেকর্ড, আইনি চুক্তি নয়।', ta: 'இது இருவரின் சம்மதத்தின் பதிவு, சட்ட ஒப்பந்தம் அல்ல.', en: 'This is a record of what both agreed, not a legal contract.' },

  rem_before: { hi: 'नमस्ते {me} जी, याद दिला रहे हैं — {other} के {bal}, {date} तक। अगर कुछ दे दिया है, तो बता दीजिए।', bn: 'নমস্কার {me}, মনে করিয়ে দিচ্ছি — {other}-এর {bal}, {date}-এর মধ্যে। যদি কিছু দিয়ে থাকেন, জানিয়ে দিন।', ta: 'வணக்கம் {me}, நினைவூட்டுகிறோம் — {other}-இன் {bal}, {date}-க்குள். ஏதாவது கொடுத்திருந்தால் சொல்லுங்கள்.', en: "Hello {me}, just a reminder — {other}'s {bal} is due by {date}. If you've already paid some, let me know." },
  rem_due: { hi: 'नमस्ते {me} जी, आज {date} है — {other} के {bal} लौटाने का दिन। कुछ दिया हो तो बता दीजिए।', bn: 'নমস্কার {me}, আজ {date} — {other}-এর {bal} ফেরতের দিন। কিছু দিয়ে থাকলে জানিয়ে দিন।', ta: 'வணக்கம் {me}, இன்று {date} — {other}-இன் {bal} திருப்பித் தரும் நாள். ஏதாவது கொடுத்திருந்தால் சொல்லுங்கள்.', en: "Hello {me}, today, {date}, is the day for {other}'s {bal}. If you've paid some, let me know." },
  rem_after: { hi: 'नमस्ते {me} जी, {other} के {bal} अभी बाक़ी हैं। जब हो सके, बता दीजिए।', bn: 'নমস্কার {me}, {other}-এর {bal} এখনও বাকি। সুবিধামতো জানিয়ে দিন।', ta: 'வணக்கம் {me}, {other}-இன் {bal} இன்னும் மீதம் உள்ளது. முடியும்போது சொல்லுங்கள்.', en: "Hello {me}, {other}'s {bal} is still pending. Let me know when you can." },
  rem_notice: { hi: '{other} को विनम्रता से याद दिला दिया है।', bn: '{other}-কে ভদ্রভাবে মনে করিয়ে দিয়েছি।', ta: '{other}-க்கு மரியாதையாக நினைவூட்டிவிட்டேன்.', en: "I've politely reminded {other}." },
  rem_stopped: { hi: '{other} को 3 बार याद दिलाया जा चुका है। अब Zubaan और reminder नहीं भेजेगा।', bn: '{other}-কে ৩ বার মনে করানো হয়েছে। Zubaan আর রিমাইন্ডার পাঠাবে না।', ta: '{other}-க்கு 3 முறை நினைவூட்டப்பட்டது. Zubaan இனி நினைவூட்டல் அனுப்பாது.', en: "{other} has been reminded 3 times. Zubaan won't send more reminders." },

  pay_rb_self: { hi: 'मैंने समझा: आपने {other} को {amount} लौटाए। सही है?', bn: 'আমি বুঝেছি: আপনি {other}-কে {amount} ফেরত দিয়েছেন। ঠিক আছে?', ta: 'நான் புரிந்துகொண்டது: நீங்கள் {other}-க்கு {amount} திருப்பிக் கொடுத்தீர்கள். சரியா?', en: 'I understood: you paid {other} back {amount}. Is that right?' },
  pay_rb_other: { hi: 'मैंने समझा: {other} ने आपको {amount} लौटाए। सही है?', bn: 'আমি বুঝেছি: {other} আপনাকে {amount} ফেরত দিয়েছেন। ঠিক আছে?', ta: 'நான் புரிந்துகொண்டது: {other} உங்களுக்கு {amount} திருப்பிக் கொடுத்தார். சரியா?', en: 'I understood: {other} paid you back {amount}. Is that right?' },
  pay_ask_payer: { hi: '{other} कहते हैं कि आपने {amount} लौटाए। क्या यह सही है?', bn: '{other} বলছেন আপনি {amount} ফেরত দিয়েছেন। এটা কি ঠিক?', ta: 'நீங்கள் {amount} திருப்பிக் கொடுத்ததாக {other} சொல்கிறார். இது சரியா?', en: '{other} says you paid back {amount}. Is that right?' },
  pay_ask_receiver: { hi: '{other} कहते हैं कि उन्होंने आपको {amount} लौटाए। क्या आपको मिल गए?', bn: '{other} বলছেন উনি আপনাকে {amount} ফেরত দিয়েছেন। পেয়েছেন কি?', ta: 'உங்களுக்கு {amount} திருப்பிக் கொடுத்ததாக {other} சொல்கிறார். கிடைத்ததா?', en: '{other} says they paid you back {amount}. Did you receive it?' },
  pay_waiting: { hi: 'ठीक है, {other} से पक्का करवा रहे हैं।', bn: 'ঠিক আছে, {other}-এর কাছে মিলিয়ে নিচ্ছি।', ta: 'சரி, {other}-இடம் உறுதிப்படுத்துகிறோம்.', en: 'OK, checking with {other}.' },
  pay_done: { hi: '{amount} मिल गए। बाक़ी {bal}।', bn: '{amount} পাওয়া গেছে। বাকি {bal}।', ta: '{amount} கிடைத்தது. மீதம் {bal}.', en: '{amount} received. {bal} left.' },
  pay_logged: { hi: '{amount} का भुगतान दर्ज हो गया।', bn: '{amount} পেমেন্ট নথিভুক্ত হলো।', ta: '{amount} பணம் பதிவானது.', en: 'Payment of {amount} recorded.' },
  settled: { hi: 'हिसाब पूरा हुआ 🎉', bn: 'হিসাব মিটে গেল 🎉', ta: 'கணக்கு முடிந்தது 🎉', en: 'All settled 🎉' },
  pay_denied: { hi: '{other} ने यह भुगतान नहीं माना। बाक़ी रक़म नहीं बदली।', bn: '{other} এই পেমেন্টটা মানেননি। বাকি টাকা বদলায়নি।', ta: '{other} இந்தப் பணத்தை ஏற்கவில்லை. மீதம் மாறவில்லை.', en: "{other} did not confirm this payment. The balance hasn't changed." },
  not_recorded: { hi: 'ठीक है, दर्ज नहीं किया।', bn: 'ঠিক আছে, নথিভুক্ত করিনি।', ta: 'சரி, பதிவு செய்யவில்லை.', en: "OK, I haven't recorded it." },
  pay_too_much: { hi: 'बाक़ी सिर्फ़ {bal} हैं। रक़म फिर से बोलिए।', bn: 'বাকি শুধু {bal}। অঙ্কটা আবার বলুন।', ta: 'மீதம் {bal} மட்டுமே. தொகையை மீண்டும் சொல்லுங்கள்.', en: 'Only {bal} is left. Please say the amount again.' },
  pay_ask_amount: { hi: 'कितने लौटाए? सिर्फ़ रक़म बोलिए।', bn: 'কত ফেরত দিয়েছেন? শুধু অঙ্কটা বলুন।', ta: 'எவ்வளவு திருப்பிக் கொடுத்தார்கள்? தொகையை மட்டும் சொல்லுங்கள்.', en: 'How much was paid back? Just say the amount.' },

  summary: { hi: '{other} के साथ हिसाब: {clause} अब तक {paid} लौटे, बाक़ी {bal}। नीचे दोनों की असली आवाज़ें हैं।', bn: '{other}-এর সঙ্গে হিসাব: {clause} এ পর্যন্ত {paid} ফেরত, বাকি {bal}। নিচে দুজনের আসল গলা আছে।', ta: '{other} உடனான கணக்கு: {clause} இதுவரை {paid} திரும்பியது, மீதம் {bal}. கீழே இருவரின் உண்மையான குரல்களும் உள்ளன.', en: 'Your record with {other}: {clause} So far {paid} repaid, {bal} left. Both original recordings are below.' },
  summary_kaam: { hi: '{other} के साथ हिसाब: {clause} नीचे दोनों की असली आवाज़ें हैं।', bn: '{other}-এর সঙ্গে হিসাব: {clause} নিচে দুজনের আসল গলা আছে।', ta: '{other} உடனான கணக்கு: {clause} கீழே இருவரின் உண்மையான குரல்களும் உள்ளன.', en: 'Your record with {other}: {clause} Both original recordings are below.' },
  disputed: { hi: 'ठीक है, इसे विवादित मार्क कर दिया। दोनों की असली आवाज़ें नीचे हैं — आप दोनों सुनकर बात कर लीजिए।', bn: 'ঠিক আছে, এটা বিতর্কিত বলে চিহ্নিত করলাম। দুজনের আসল গলা নিচে আছে — দুজনে শুনে কথা বলে নিন।', ta: 'சரி, இதைச் சர்ச்சைக்குரியது என்று குறித்துவிட்டேன். இருவரின் உண்மையான குரல்களும் கீழே — இருவரும் கேட்டுப் பேசிக்கொள்ளுங்கள்.', en: "OK, I've marked this as disputed. Both original recordings are below — please listen and talk it over." },
  disputed_other: { hi: '{other} ने इस हिसाब पर सवाल उठाया है। दोनों की असली आवाज़ें नीचे हैं।', bn: '{other} এই হিসাব নিয়ে প্রশ্ন তুলেছেন। দুজনের আসল গলা নিচে আছে।', ta: '{other} இந்தக் கணக்கைப் பற்றிக் கேள்வி எழுப்பியுள்ளார். இருவரின் உண்மையான குரல்களும் கீழே.', en: '{other} has questioned this record. Both original recordings are below.' },
  no_deal: { hi: 'अभी कोई हिसाब नहीं मिला।', bn: 'এখনও কোনো হিসাব পাইনি।', ta: 'இன்னும் எந்தக் கணக்கும் இல்லை.', en: 'No record found yet.' },

  noisy: { hi: 'थोड़ा शोर है। फ़ोन पास लाके, धीरे बोलिए।', bn: 'একটু আওয়াজ হচ্ছে। ফোনটা কাছে এনে আস্তে বলুন।', ta: 'கொஞ்சம் சத்தம் இருக்கிறது. போனை அருகில் வைத்து மெதுவாகப் பேசுங்கள்.', en: "It's a bit noisy. Hold the phone closer and speak slowly." },
  noisy_fallback: { hi: 'आवाज़ साफ़ नहीं आ रही। नीचे बटन दबाइए या लिखकर भेजिए।', bn: 'গলা পরিষ্কার আসছে না। নিচের বোতাম টিপুন বা লিখে পাঠান।', ta: 'குரல் தெளிவாக இல்லை. கீழே உள்ள பொத்தானை அழுத்துங்கள் அல்லது எழுதி அனுப்புங்கள்.', en: "I can't hear clearly. Tap a button below or type instead." },
  too_short: { hi: 'आवाज़ नहीं आई, दोबारा बोलिए।', bn: 'গলা শোনা যায়নি, আবার বলুন।', ta: 'குரல் கேட்கவில்லை, மீண்டும் சொல்லுங்கள்.', en: "I couldn't hear you, please say it again." },
  yesno_retry: { hi: 'बस हाँ या ना बोलिए।', bn: 'শুধু হ্যাঁ বা না বলুন।', ta: 'ஆம் அல்லது இல்லை என்று மட்டும் சொல்லுங்கள்.', en: 'Just say yes or no.' },
  yesno_fallback: { hi: 'नीचे बटन दबा दीजिए, या लिखकर भेजिए।', bn: 'নিচের বোতামটা টিপুন, বা লিখে পাঠান।', ta: 'கீழே உள்ள பொத்தானை அழுத்துங்கள், அல்லது எழுதி அனுப்புங்கள்.', en: 'Please tap a button below, or type instead.' },
  field_retry: { hi: 'समझ नहीं आया।', bn: 'বুঝতে পারিনি।', ta: 'புரியவில்லை.', en: "I didn't catch that." },
  lang_changed: { hi: 'ठीक है, अब से हिंदी में बात करेंगे।', bn: 'ঠিক আছে, এখন থেকে বাংলায় কথা বলব।', ta: 'சரி, இனிமேல் தமிழில் பேசுவோம்.', en: "OK, I'll speak English from now on." },
  refuse_harsh: { hi: 'Zubaan सिर्फ़ विनम्र याद दिलाता है। ब्याज, जुर्माना या धमकी वाले मैसेज नहीं भेजता।', bn: 'Zubaan শুধু ভদ্রভাবে মনে করিয়ে দেয়। সুদ, জরিমানা বা হুমকির মেসেজ পাঠায় না।', ta: 'Zubaan மரியாதையாக நினைவூட்டல் மட்டுமே அனுப்பும். வட்டி, அபராதம் அல்லது மிரட்டல் செய்திகள் அனுப்பாது.', en: "Zubaan only sends polite reminders. It doesn't send interest, penalty or threatening messages." },
  didnt_understand: { hi: 'समझ नहीं आया। आप ऐसे बोल सकते हैं: "मैंने {example} को पाँच हज़ार उधार दिए, पंद्रह जनवरी तक लौटाएगा।"', bn: 'বুঝতে পারিনি। এভাবে বলতে পারেন: "আমি {example}-কে পাঁচ হাজার টাকা ধার দিয়েছি, পনেরো জানুয়ারির মধ্যে ফেরত দেবে।"', ta: 'புரியவில்லை. இப்படிச் சொல்லலாம்: "நான் {example}-க்கு ஐந்தாயிரம் கடன் கொடுத்தேன், ஜனவரி 15-க்குள் திருப்பித் தருவார்."', en: 'I didn\'t catch that. You can say: "I lent {example} five thousand, they\'ll repay by 15 January."' },
  cancelled: { hi: 'ठीक है, यह हिसाब रद्द कर दिया।', bn: 'ঠিক আছে, হিসাবটা বাতিল করলাম।', ta: 'சரி, இந்தக் கணக்கு ரத்து செய்யப்பட்டது.', en: 'OK, this record has been cancelled.' },
  nothing_pending: { hi: 'अभी कुछ पूछा नहीं गया है। नया हिसाब बोलिए, या पूछिए "क्या तय हुआ था?"', bn: 'এখন কিছু জিজ্ঞেস করা হয়নি। নতুন হিসাব বলুন, বা জিজ্ঞেস করুন "কী ঠিক হয়েছিল?"', ta: 'இப்போது எதுவும் கேட்கப்படவில்லை. புதிய கணக்கைச் சொல்லுங்கள், அல்லது "என்ன முடிவானது?" என்று கேளுங்கள்.', en: 'Nothing is waiting for an answer. Say a new deal, or ask "What did we agree?"' },
};

const BUTTONS = {
  yes: { hi: '✅ हाँ', bn: '✅ হ্যাঁ', ta: '✅ ஆம்', en: '✅ Yes' },
  no: { hi: '❌ नहीं', bn: '❌ না', ta: '❌ இல்லை', en: '❌ No' },
  repeat: { hi: '🔁 दोबारा सुनाओ', bn: '🔁 আবার শোনাও', ta: '🔁 மீண்டும் கேள்', en: '🔁 Play again' },
  different: { hi: '✏️ कुछ अलग था', bn: '✏️ অন্যরকম ছিল', ta: '✏️ வேறு மாதிரி', en: '✏️ It was different' },
  'field:name': { hi: 'नाम', bn: 'নাম', ta: 'பெயர்', en: 'Name' },
  'field:amount': { hi: 'पैसे', bn: 'টাকা', ta: 'தொகை', en: 'Amount' },
  'field:date': { hi: 'तारीख़', bn: 'তারিখ', ta: 'தேதி', en: 'Date' },
  cancel: { hi: '🗑️ रद्द करो', bn: '🗑️ বাতিল', ta: '🗑️ ரத்து', en: '🗑️ Cancel' },
};

export const CARD_LABELS = {
  hi: { title: 'ज़ुबानी रसीद', owes: 'देनदार → लेनदार', amount: 'रक़म', due: 'तारीख़', voices: 'दोनों की आवाज़', status: 'स्थिति', verify: 'जाँचें', monthly: 'हर महीने', history: 'भुगतान' },
  bn: { title: 'মৌখিক রসিদ', owes: 'যিনি দেবেন → যিনি পাবেন', amount: 'টাকা', due: 'তারিখ', voices: 'দুজনের গলা', status: 'অবস্থা', verify: 'যাচাই', monthly: 'প্রতি মাসে', history: 'পেমেন্ট' },
  ta: { title: 'வாய்மொழி ரசீது', owes: 'கொடுப்பவர் → பெறுபவர்', amount: 'தொகை', due: 'தேதி', voices: 'இருவரின் குரல்', status: 'நிலை', verify: 'சரிபார்', monthly: 'மாதம்', history: 'பணம்' },
  en: { title: 'Zubaani receipt', owes: 'Owes → To', amount: 'Amount', due: 'Due', voices: 'Both voices', status: 'Status', verify: 'Verify', monthly: 'per month', history: 'Payments' },
};

function fill(tpl, params, lang) {
  return tpl.replace(/\{(\w+)\}/g, (_, k) => {
    const v = params[k];
    if (v === undefined || v === null) return '';
    return typeof v === 'function' ? v(lang) : String(v);
  });
}

// t(key, lang, params) -> {text, en}
export function t(key, lang, params = {}) {
  const e = T[key];
  if (!e) throw new Error('missing i18n key ' + key);
  return { text: fill(e[lang] || e.en, params, lang), en: fill(e.en, params, 'en') };
}
export function join(parts) {
  const ps = parts.filter(Boolean);
  return { text: ps.map(p => p.text).join(' '), en: ps.map(p => p.en).join(' ') };
}
export function buttonLabel(action, lang) {
  return BUTTONS[action]?.[lang] || BUTTONS[action]?.en || action;
}

// A deal clause from one party's point of view, as a function(lang) so it can be
// used inside t() params and render both the user's language and English.
// terms: {type, creditor_id, debtor_id, amount_inr, due_date, terms:{leave_days, note}}
export function clause(terms, viewerId, users, today) {
  return lang => {
    const isCred = terms.creditor_id === viewerId;
    const otherId = isCred ? terms.debtor_id : terms.creditor_id;
    const other = nameOf(users.find(u => u.id === otherId), lang);
    const amount = amountPhrase(terms.amount_inr || 0, lang);
    const date = dateText(terms.due_date, lang, today);
    let extra = '';
    if (terms.terms?.leave_days) extra = fill(T.leave_note[lang], { n: terms.terms.leave_days }, lang);
    else if (terms.terms?.note && lang === (terms.terms.note_lang || 'en')) extra = ' ' + terms.terms.note;
    const due = terms.due_date ? fill(T.due_part[lang], { date }, lang) : '';
    const key = terms.type === 'KAAM' ? (isCred ? 'cl_kaam_worker' : 'cl_kaam_employer')
      : terms.type === 'SAUDA' ? (isCred ? 'cl_sauda_provider' : 'cl_sauda_customer')
        : (isCred ? 'cl_udhaar_cred' : 'cl_udhaar_debt');
    return fill(T[key][lang], { other, amount, date, extra, due }, lang);
  };
}

export const money = n => lang => `₹${formatINR(n)}`;
export const moneyWords = n => lang => amountPhrase(n, lang);
export { amountWords };
