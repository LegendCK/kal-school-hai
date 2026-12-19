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
export const PRE_PRIMARY_WORDS = [
  'pre-primary', 'pre primary', 'preprimary', 'nursery', 'पूर्व प्राथमिक', 'पूर्व-प्राथमिक', 'नर्सरी', 'बाल वाटिका', 'बालवाटिका',
  // Transliterated English, as written in real orders ("प्री-प्राइमरी से 12 तक की कक्षाओं").
  'प्री-प्राइमरी', 'प्री प्राइमरी', 'प्रीप्राइमरी', 'प्री-प्राईमरी', 'प्री प्राईमरी',
];

/** Plural/oblique forms of "class" that follow the level in real wording ("1 से 8 तक की कक्षाएं"). */
export const CLASS_PLURAL_WORDS = ['कक्षाओं', 'कक्षाएं', 'कक्षाएँ', 'कक्षायें', 'कक्षाये', 'कक्षाए'];

export const CATEGORY_WORDS: { words: string[]; category: 'ALL' | 'GOVERNMENT' | 'AIDED' | 'PRIVATE_RECOGNISED' }[] = [
  { category: 'ALL', words: ['all schools', 'all boards', 'सभी विद्यालय', 'समस्त विद्यालय', 'सभी बोर्ड', 'समस्त बोर्ड', 'सभी स्कूल'] },
  { category: 'AIDED', words: ['aided', 'सहायता प्राप्त', 'सहायताप्राप्त'] },
  { category: 'PRIVATE_RECOGNISED', words: ['recognised', 'recognized', 'private', 'मान्यता प्राप्त', 'मान्यताप्राप्त', 'निजी', 'प्राइवेट', 'गैर सरकारी', 'गैर-सरकारी', 'गैरसरकारी', 'non-government', 'non government'] },
  { category: 'GOVERNMENT', words: ['government', 'govt', 'council', 'parishadiya', 'परिषदीय', 'बेसिक', 'सरकारी', 'राजकीय'] },
];

export const AUTHORITY_WORDS: { words: string[]; authority: 'DM_LUCKNOW' | 'BSA_LUCKNOW' | 'DIOS_LUCKNOW' }[] = [
  { authority: 'BSA_LUCKNOW', words: ['बेसिक शिक्षा अधिकारी', 'basic education officer', 'basic shiksha adhikari'] },
  { authority: 'DIOS_LUCKNOW', words: ['जिला विद्यालय निरीक्षक', 'district inspector of schools'] },
  { authority: 'DM_LUCKNOW', words: ['जिलाधिकारी', 'district magistrate', 'जिला मजिस्ट्रेट'] },
];

export const LUCKNOW_WORDS = ['लखनऊ', 'lucknow'];
/** A division (मण्डल) is named after its headquarters city: "षष्ठ मण्डल, लखनऊ", "लखनऊ मण्डल", "Lucknow Division". */
export const DIVISION_WORDS = ['मण्डल', 'मंडल', 'division', 'mandal'];
export const OTHER_DISTRICT_WORDS = [
  'kanpur', 'कानपुर', 'lakhimpur', 'लखीमपुर', 'barabanki', 'बाराबंकी', 'unnao', 'उन्नाव', 'sitapur', 'सीतापुर',
  'raebareli', 'rae bareli', 'रायबरेली', 'hardoi', 'हरदोई', 'prayagraj', 'प्रयागराज', 'varanasi', 'वाराणसी',
  'gorakhpur', 'गोरखपुर', 'agra', 'आगरा', 'meerut', 'मेरठ', 'ghaziabad', 'गाजियाबाद', 'noida', 'नोएडा',
];
/**
 * District names, and the qualifiers that follow them ("कानपुर नगर", "कानपुर देहात"), that can follow an office's
 * title ("जिलाधिकारी, लखनऊ"). Any district, not only Lucknow: an office of another district can be addressed or sign.
 */
export const DISTRICT_SUFFIX_WORDS = [...LUCKNOW_WORDS, ...OTHER_DISTRICT_WORDS, 'नगर', 'nagar', 'देहात', 'dehat'];

export const INSTRUCTION_KEYWORDS: { type: 'CLOSED' | 'REVISED_TIMING' | 'ONLINE_PERMITTED'; words: string[] }[] = [
  { type: 'ONLINE_PERMITTED', words: ['ऑनलाइन', 'online'] },
  { type: 'CLOSED', words: ['अवकाश', 'बंद', 'closed', 'holiday', 'shut'] },
  // "संचालित" (run, conduct) is not listed: it describes a timing change only with a stated time, which adds the type
  // anyway ("विद्यालय संचालित करने" is about running a school, not its hours).
  { type: 'REVISED_TIMING', words: ['समय', 'timing', 'time', 'के बाद', 'begin', 'start', 'commence'] },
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
export const AFTERNOON_WORDS = ['अपराह्न', 'अपराहन', 'दोपहर', 'सायं', 'शाम'];

/** "o'clock". 'वजे' is how OCR commonly reads 'बजे' (ब/व confusion); it is not a Hindi word on its own. */
export const BAJE_WORDS = ['बजे', 'वजे'];

/** A closure word followed or preceded by one of these is negated ("अवकाश नहीं रहेगा", "will not be closed"). */
export const NEGATION_AFTER = ['नहीं', 'नही'];
export const NEGATION_BEFORE = ['not', 'never', 'no'];

export const ISSUE_DATE_LABELS = ['दिनांक', 'दिनाँक', 'दि०', 'dated', 'date'];
export const ORDER_NUMBER_LABELS = ['पत्रांक', 'पत्र संख्या', 'आदेश संख्या', 'संख्या', 'letter no', 'order no', 'ref no', 'no'];
export const REFERENCE_WORDS = ['संदर्भ', 'सन्दर्भ', 'reference', 'ref.', 'के क्रम में', 'with reference'];
export const SUPERSESSION_WORDS = ['निरस्त', 'अतिक्रमित', 'supersede', 'cancelled', 'revoked', 'in partial modification', 'आंशिक संशोधन'];

/** A date next to these is a publication or upload date (portal, website), never the order's issue date. */
export const PUBLICATION_WORDS = ['वेबसाइट', 'वेब साइट', 'website', 'पोर्टल', 'portal'];
export const PUBLICATION_AFTER_WORDS = ['प्रकाशित', 'अपलोड', 'published', 'uploaded'];

/** A line that opens the distribution (copy) list. Offices named after it are recipients, not the issuer. */
export const DISTRIBUTION_MARKERS = ['प्रतिलिपि', 'प्रतिलिपी', 'पृष्ठांकन', 'copy to', 'copy forwarded', 'copies to'];

/** After an office's name, these mean the office is addressed ("... लखनऊ को अनुपालनार्थ", "... for information"). */
export const ADDRESSED_WORDS = ['को', 'for', 'with a request'];

/** Title lines that end the letterhead. */
export const TITLE_WORDS = ['आदेश', 'कार्यालय आदेश', 'कार्यालय-आदेश', 'परिपत्र', 'सूचना', 'order', 'office order', 'circular', 'notice'];

/** Permission or exemption for one named school: an exception, not a general instruction. */
export const NAMED_SCHOOL_HOLDERS = ['प्राचार्य', 'प्रधानाचार्य', 'प्रधानाध्यापक', 'प्रबन्धक', 'प्रबंधक', 'principal', 'headmaster', 'head master', 'manager'];
export const PERMISSION_WORDS = ['अनुमति', 'छूट', 'permitted', 'permission', 'exempt'];
/** Where the printed name of an excepted school ends: the addressing word, or the verb that follows it. */
export const HOLDER_END_WORDS = ['को', 'for', 'is', 'are', 'has been', 'have been', ...PERMISSION_WORDS];
/** A category of schools that keeps its existing arrangement ("परिषदीय विद्यालयों में अवकाश यथावत रहेगा"). */
export const UNCHANGED_WORDS = ['यथावत', 'पूर्ववत', 'remain unchanged', 'remains unchanged', 'shall remain as before', 'will remain as before'];
/** Schools the order does not apply to. */
export const NOT_COVERED_WORDS = ['लागू नहीं होगा', 'लागू नहीं होंगे', 'लागू नहीं होगी', 'लागू नहीं है', 'shall not apply', 'will not apply', 'does not apply', 'not applicable to'];
/** Wording that leaves the set of excepted schools open. */
export const OPEN_SCOPE_WORDS = ['अन्य', 'आदि', 'इत्यादि', 'etc', 'other schools', 'similar schools', 'such schools'];
