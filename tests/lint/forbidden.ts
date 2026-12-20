// Forbidden-claims phrase list (TESTING_STRATEGY 9), shared by the lint suite and the web copy tests.
/** Phrases no product string may contain (English). Hindi list follows native review (tests/lint/forbidden.hi.json, M6). */
export const FORBIDDEN = [
  /\bfake\b/i,
  /\bforged\b/i,
  /\bforgery\b/i,
  /\bfraud/i,
  /\bgenuine\b/i,
  /\bauthentic/i,
  /verified by the government/i,
  /official confirmation/i,
  /real-time/i,
  /school is open/i,
  /schools are open/i,
  /open today/i,
  /no closure/i,
  /safe to send/i,
];
