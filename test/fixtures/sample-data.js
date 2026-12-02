// Realistic sample data for a cross-functional product launch ("Aurora"),
// shaped like the real Jira REST v3 and Confluence REST v2 responses.

const p = (text) => ({ type: 'paragraph', content: [{ type: 'text', text }] });
const doc = (...content) => ({ type: 'doc', version: 1, content });

export const SITE = 'https://honeyloft-dev.atlassian.net';

export const pricingIssue = {
  id: '10012',
  key: 'LAUNCH-12',
  fields: {
    summary: 'Decide pricing model for Aurora',
    created: '2026-08-04T09:12:00.000+0000',
    reporter: { accountId: 'acc-maya', displayName: 'Maya Chen' },
    description: doc(p('We need to pick a pricing model before the beta. Should we charge per seat or per usage?')),
    comment: {
      comments: [
        {
          id: '20001',
          author: { accountId: 'acc-raj', displayName: 'Raj Patel' },
          created: '2026-08-10T14:03:00.000+0000',
          body: doc(p('Usage-based looks attractive but finance cannot forecast it yet. What do others think?')),
        },
        {
          id: '20002',
          author: { accountId: 'acc-maya', displayName: 'Maya Chen' },
          created: '2026-08-12T16:40:00.000+0000',
          body: doc(
            p('Thanks all for the input in the pricing workshop.'),
            p('We decided to go with per-seat pricing instead of usage-based pricing because finance needs predictable revenue for the first year and sales can quote it without a calculator.')
          ),
        },
      ],
    },
  },
};

export const paymentsComment = {
  issue: { id: '10020', key: 'LAUNCH-20', fields: { summary: 'Payment provider for EU launch' } },
  comment: {
    id: '20050',
    author: { accountId: 'acc-lena', displayName: 'Lena Novak' },
    created: '2026-08-20T10:00:00.000+0000',
    body: doc(
      p('Legal reviewed both contracts.'),
      p('Decision: we will use Adyen rather than Stripe since Adyen supports local EU payment methods and our data residency requirement.')
    ),
  },
};

export const launchPlanPage = {
  id: '98765',
  title: 'Aurora launch plan',
  spaceId: '555',
  authorId: 'acc-sofia',
  version: { createdAt: '2026-09-01T08:00:00.000Z' },
  _links: { webui: '/spaces/MKT/pages/98765/Aurora+launch+plan' },
  body: {
    atlas_doc_format: {
      representation: 'atlas_doc_format',
      value: JSON.stringify(
        doc(
          { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Decisions' }] },
          {
            type: 'decisionList',
            attrs: { localId: 'dl1' },
            content: [
              { type: 'decisionItem', attrs: { localId: 'd1', state: 'DECIDED' }, content: [{ type: 'text', text: 'Launch Aurora publicly on 15 October with a webinar, not a press event, because the budget is limited.' }] },
              { type: 'decisionItem', attrs: { localId: 'd2', state: 'DECIDED' }, content: [{ type: 'text', text: 'LinkedIn is the primary paid channel for launch.' }] },
              { type: 'decisionItem', attrs: { localId: 'd3', state: 'UNDECIDED' }, content: [{ type: 'text', text: 'Whether to offer a free tier' }] },
            ],
          },
          p('Open question: should we localise the landing page for Germany?'),
          p('After the review with sales, we agreed to keep the beta waitlist open until launch day since it is our best lead source.')
        )
      ),
    },
  },
};

// Planned work that re-introduces a rejected alternative.
export const conflictingIssueText = 'Switch Aurora billing to usage-based pricing for the enterprise tier';
export const unrelatedText = 'Update the office plant watering schedule';

// Negative examples: must NOT be captured as decisions.
export const nonDecisions = [
  'Should we decide on the vendor next week?',
  'The vendor has not been decided yet.',
  'Proposal: move the standup to 10am',
  'I like the new logo.',
  'What if we used Stripe instead?',
];
