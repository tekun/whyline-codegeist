// Stress test for the heuristic extractor on messy, realistic team prose:
// casual wording, negation, decisions that were later cancelled and chatter
// that only sounds like a decision. Each case states what a careful human
// reviewer would expect.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractFromText } from '../src/lib/extract.js';

const SRC = { type: 'jira-comment', id: 'MSG-1#1', title: 'MSG-1', url: 'https://example.invalid/browse/MSG-1' };

// Real decisions written the way people actually write them.
const DECISIONS = [
  {
    // Live WLD-4 comment: long casual decision, reason in the next sentence without "because".
    text: "ok so we're going with weekly LinkedIn carousel posts for the Aurora launch... Newsletter sponsorships were 3x the cost per lead.",
    statement: /LinkedIn carousel/, rationale: /3x the cost per lead/, alternative: /Newsletter/,
  },
  {
    // A long decision followed by unrelated chatter must not borrow it as a reason.
    text: "We decided to move the Aurora webinar to the 15 October slot for the EMEA audience. Thanks everyone for joining today.",
    statement: /15 October/, rationale: /^$/,
  },
  {
    text: "Going with Adyen. Stripe's EU fees killed the margin.",
    statement: /Adyen/, rationale: /EU fees/, alternative: /Stripe/,
  },
  {
    text: "ok so we're going with Postgres, Mongo was a pain to operate",
    statement: /Postgres/, alternative: /Mongo/,
  },
  { text: 'Final answer: no free tier for launch.', statement: /no free tier/i },
  {
    text: "We won't support IE11 anymore, usage is under 0.5%.",
    statement: /IE11/, rationale: /0\.5%/,
  },
  {
    text: 'Agreed with legal to drop the 30-day trial; churn from trial users was terrible.',
    statement: /30-day trial/, rationale: /churn/,
  },
  {
    text: 'Approved by Maya: moving the launch to Q2 since SOC2 slipped.',
    statement: /launch to Q2/, rationale: /SOC2/,
  },
  {
    text: 'We have decided not to use Kafka for now because the team lacks experience.',
    statement: /not to use Kafka/, rationale: /lacks experience/,
  },
  {
    text: "Scratch that, we're NOT moving to usage-based pricing after all.",
    statement: /NOT moving to usage-based/i,
  },
  {
    text: 'Done deal: LinkedIn over Google Ads for the launch budget, cheaper leads last quarter.',
    statement: /LinkedIn/, alternative: /Google Ads/, rationale: /cheaper leads/,
  },
];

// Things that look like decisions but are not (or are no longer) decisions.
const NOT_DECISIONS = [
  'We should probably go with Adyen, thoughts?',
  "Can't decide between Adyen and Stripe yet.",
  'Did we ever decide on the launch date',
  "I'd go with LinkedIn if it were up to me.",
  "Let's discuss pricing on Thursday.",
  'Nobody agreed to the Q3 date.',
  'lol we decided nothing in that meeting',
  'We had agreed on the 15 Oct date, but that decision was reversed, date is TBD again.',
  'The earlier decision to use Zendesk was cancelled by leadership.',
];

for (const c of DECISIONS) {
  test(`messy decision is captured: ${c.text}`, () => {
    const out = extractFromText(c.text, SRC);
    assert.equal(out.length, 1, `expected exactly one decision, got ${JSON.stringify(out.map((d) => d.statement))}`);
    const [d] = out;
    assert.match(d.statement, c.statement);
    if (c.rationale) assert.match(d.rationale, c.rationale, `rationale was "${d.rationale}"`);
    if (c.alternative) assert.ok(d.alternatives.some((a) => c.alternative.test(a)), `alternatives were ${JSON.stringify(d.alternatives)}`);
    assert.ok(d.confidence >= 0.5 && d.confidence <= 1);
  });
}

for (const text of NOT_DECISIONS) {
  test(`non-decision / cancelled decision is ignored: ${text}`, () => {
    const out = extractFromText(text, SRC);
    assert.equal(out.length, 0, `wrongly captured ${JSON.stringify(out.map((d) => d.statement))}`);
  });
}
