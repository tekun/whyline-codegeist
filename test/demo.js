// Offline demo: runs the WhyLine pipeline on the sample launch data and prints
// what the Rovo agent / MCP tools would return. Usage: npm run demo
import { createService, createMemoryStore } from '../src/lib/service.js';
import { SITE, pricingIssue, paymentsComment, launchPlanPage, conflictingIssueText } from './fixtures/sample-data.js';

const sources = {
  siteUrl: SITE,
  getJiraIssue: async () => pricingIssue,
  getJiraComment: async () => paymentsComment,
  getConfluencePage: async () => launchPlanPage,
};
const svc = createService({ store: createMemoryStore(), sources });

const captured = [
  ...(await svc.ingestJiraIssue('LAUNCH-12')),
  ...(await svc.ingestJiraComment('LAUNCH-20', '20050')),
  ...(await svc.ingestConfluencePage('98765')),
];
console.log(`Captured ${captured.length} decision candidates:`);
captured.forEach((d) => console.log(` - [${d.confidence}] ${d.statement}`));

console.log('\nQ: Why did we choose per-seat pricing?\n');
console.log((await svc.why('Why did we choose per-seat pricing?')).answer);

console.log(`\nCheck: "${conflictingIssueText}"`);
const c = await svc.conflicts(conflictingIssueText);
console.log(c.summary);
c.results.forEach((r) => console.log(` - ${r.severity}: ${r.decision.statement} (${r.reasons.join('; ')})`));

const [launch] = await svc.search('launch webinar');
await svc.supersedeDecision({
  oldDecisionId: launch.id,
  statement: 'Launch Aurora publicly on 5 November with a webinar.',
  rationale: 'The SOC 2 report is only ready end of October and enterprise buyers require it.',
});
console.log('\nQ: When do we launch Aurora publicly?\n');
console.log((await svc.why('When do we launch Aurora publicly?')).answer);
