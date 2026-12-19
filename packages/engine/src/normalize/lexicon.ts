/**
 * Keyword and month tables used by normalisation (BACKEND 5.2). Best-effort, tuned against
 * the golden documents; not claimed complete. Hindi operator words need native-speaker review (UA-8).
 */

export const ENGLISH_MONTHS: Record<string, number> = {
  january: 1, jan: 1, february: 2, feb: 2, march: 3, mar: 3, april: 4, apr: 4, may: 5, june: 6, jun: 6,
  july: 7, jul: 7, august: 8, aug: 8, september: 9, sept: 9, sep: 9, october: 10, oct: 10,
  november: 11, nov: 11, december: 12, dec: 12,
};

export const HINDI_MONTHS: Record<string, number> = {
  'जनवरी': 1,
  'फरवरी': 2, 'फ़रवरी': 2,
  'मार्च': 3,
  'अप्रैल': 4, 'अप्रेल': 4,
  'मई': 5,
  'जून': 6,
  'जुलाई': 7,
  'अगस्त': 8,
  'सितंबर': 9, 'सितम्बर': 9,
  'अक्टूबर': 10, 'अक्तूबर': 10,
  'नवंबर': 11, 'नवम्बर': 11,
  'दिसंबर': 12, 'दिसम्बर': 12,
};

/** Words that mark the level-0 (pre-primary) group. */
export const PRE_PRIMARY_WORDS = ['pre-primary', 'pre primary', 'preprimary', 'nursery', 'पूर्व प्राथमिक', 'पूर्व-प्राथमिक', 'नर्सरी', 'बाल वाटिका', 'बालवाटिका'];

export const CATEGORY_WORDS: { words: string[]; category: 'ALL' | 'GOVERNMENT' | 'AIDED' | 'PRIVATE_RECOGNISED' }[] = [
  { category: 'ALL', words: ['all schools', 'all boards', 'सभी विद्यालय', 'समस्त विद्यालय', 'सभी बोर्ड', 'समस्त बोर्ड', 'सभी स्कूल'] },
  { category: 'AIDED', words: ['aided', 'सहायता प्राप्त', 'सहायताप्राप्त'] },
  { category: 'PRIVATE_RECOGNISED', words: ['recognised', 'recognized', 'private', 'मान्यता प्राप्त', 'मान्यताप्राप्त', 'निजी'] },
  { category: 'GOVERNMENT', words: ['government', 'govt', 'council', 'परिषदीय', 'बेसिक', 'सरकारी', 'राजकीय'] },
];

export const AUTHORITY_WORDS: { words: string[]; authority: 'DM_LUCKNOW' | 'BSA_LUCKNOW' | 'DIOS_LUCKNOW' }[] = [
  { authority: 'BSA_LUCKNOW', words: ['बेसिक शिक्षा अधिकारी', 'basic education officer', 'basic shiksha adhikari'] },
  { authority: 'DIOS_LUCKNOW', words: ['जिला विद्यालय निरीक्षक', 'district inspector of schools'] },
  { authority: 'DM_LUCKNOW', words: ['जिलाधिकारी', 'district magistrate', 'जिला मजिस्ट्रेट'] },
];

export const LUCKNOW_WORDS = ['लखनऊ', 'lucknow'];
export const OTHER_DISTRICT_WORDS = [
  'kanpur', 'कानपुर', 'lakhimpur', 'लखीमपुर', 'barabanki', 'बाराबंकी', 'unnao', 'उन्नाव', 'sitapur', 'सीतापुर',
  'raebareli', 'rae bareli', 'रायबरेली', 'hardoi', 'हरदोई', 'prayagraj', 'प्रयागराज', 'varanasi', 'वाराणसी',
  'gorakhpur', 'गोरखपुर', 'agra', 'आगरा', 'meerut', 'मेरठ', 'ghaziabad', 'गाजियाबाद', 'noida', 'नोएडा',
];

export const INSTRUCTION_KEYWORDS: { type: 'CLOSED' | 'REVISED_TIMING' | 'ONLINE_PERMITTED'; words: string[] }[] = [
  { type: 'ONLINE_PERMITTED', words: ['ऑनलाइन', 'online'] },
  { type: 'CLOSED', words: ['अवकाश', 'बंद', 'closed', 'holiday', 'shut'] },
  { type: 'REVISED_TIMING', words: ['समय', 'timing', 'time', 'के बाद', 'संचालित', 'begin', 'start', 'commence'] },
];

/** Time-operator phrases (N-9). English phrases precede the time; Hindi postpositions follow it. Longest first. */
export const EN_OPERATOR_BEFORE_TIME: { phrase: string; op: 'AFTER' | 'AT_OR_AFTER' | 'AT' | 'BEFORE' | 'AT_OR_BEFORE' }[] = [
  { phrase: 'not later than', op: 'AT_OR_BEFORE' },
  { phrase: 'no later than', op: 'AT_OR_BEFORE' },
  { phrase: 'not earlier than', op: 'AT_OR_AFTER' },
  { phrase: 'at or after', op: 'AT_OR_AFTER' },
  { phrase: 'not before', op: 'AT_OR_AFTER' },
  { phrase: 'after', op: 'AFTER' },
  { phrase: 'before', op: 'BEFORE' },
  { phrase: 'from', op: 'AT' },
  { phrase: 'at', op: 'AT' },
];

export const HI_OPERATOR_AFTER_TIME: { phrase: string; op: 'AFTER' | 'AT_OR_AFTER' | 'AT' | 'BEFORE' | 'AT_OR_BEFORE' }[] = [
  { phrase: 'से पहले नहीं', op: 'AT_OR_AFTER' },
  { phrase: 'से पूर्व नहीं', op: 'AT_OR_AFTER' },
  { phrase: 'के बाद', op: 'AFTER' },
  { phrase: 'के पश्चात', op: 'AFTER' },
  { phrase: 'उपरांत', op: 'AFTER' },
  { phrase: 'से पहले', op: 'BEFORE' },
  { phrase: 'से पूर्व', op: 'BEFORE' },
  { phrase: 'से', op: 'AT' },
];

export const MORNING_WORDS = ['प्रातः', 'प्रात:', 'सुबह', 'पूर्वाह्न'];
export const AFTERNOON_WORDS = ['अपराह्न', 'दोपहर', 'सायं', 'शाम'];

export const ISSUE_DATE_LABELS = ['दिनांक', 'दिनाँक', 'दि०', 'dated', 'date'];
export const ORDER_NUMBER_LABELS = ['पत्रांक', 'पत्र संख्या', 'आदेश संख्या', 'संख्या', 'letter no', 'order no', 'ref no', 'no'];
export const REFERENCE_WORDS = ['संदर्भ', 'सन्दर्भ', 'reference', 'ref.', 'के क्रम में', 'with reference'];
export const SUPERSESSION_WORDS = ['निरस्त', 'अतिक्रमित', 'supersede', 'cancelled', 'revoked', 'in partial modification', 'आंशिक संशोधन'];
