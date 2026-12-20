# Hindi copy: draft, needs native review

`common.json` and `result.json` in this folder are the M6 Hindi draft of the English copy (`../en/`, the source of
truth). They were drafted by the developers with an AI coding assistant and **have not yet been reviewed by a native
Hindi speaker**. FRONTEND_SPECIFICATION 7 and 11 require that review before submission.

What the tests guarantee (tests/web/copy-hi.test.ts): the Hindi key set equals the English one, every
`{{placeholder}}` is kept, the six verdict titles are the FRONTEND 7 Hindi labels, and no string contains an
English or Hindi forbidden phrase (`tests/lint/forbidden.hi.json`).

For the reviewer, in order of importance:
1. The verdict titles and the standing sentences (`notice.*`, especially `notice.operatingStatus` and
   `notice.outOfDate`), which must say no more than the English.
2. Time wording (`order.start.*`, `order.end.*`): "after 09:30" (`AFTER`) must stay distinct from "at or after".
3. The assisted-correction text (`assisted.*`): it must not suggest that anyone reviews what the parent types.
4. Everything else.
