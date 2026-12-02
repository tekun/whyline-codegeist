# WhyLine demo video plan (target 4:30, hard limit < 5:00)

Setting: a fictional company launching a product called "Aurora". Data: project LAUNCH in Jira,
space MKT in Confluence (same content as `test/fixtures/sample-data.js`). Record in Chrome only,
production deploy, no tunnel (keeps the 4 GB VPS stable). Voice-over in English, no copyrighted music.

| Time | Scene | On screen | Voice-over (summary) |
| --- | --- | --- | --- |
| 0:00-0:25 | Problem | Jira comment thread, then a new ticket "Switch billing to usage-based pricing" | "Three months after a decision nobody remembers why. Teams re-debate it, or new work quietly contradicts it. Decisions live in Jira comments and Confluence notes, and nothing connects them." |
| 0:25-0:45 | Intro | Title card: WhyLine, decision memory for Jira and Confluence | "WhyLine captures decisions where they happen, keeps the why, and warns you before you contradict them." |
| 0:45-1:25 | Automatic capture | Maya comments on LAUNCH-12 "We decided to go with per-seat pricing instead of usage-based pricing because ..." then opens the WhyLine panel: candidate with rationale, alternative, confidence; click Confirm | "No forms. WhyLine reads the comment, extracts the decision, the reason and the rejected alternative. A human confirms with one click." |
| 1:25-1:50 | Confluence | Aurora launch plan page with native decision items, byline "Decisions" shows captured items | "Native Confluence decisions and plain-language agreements in meeting notes are captured the same way." |
| 1:50-2:40 | Rovo agent | Rovo Chat, WhyLine agent: "Why did we choose per-seat pricing?" Answer with citation link, owner, date. Click the citation and land on the exact comment | "Every answer is cited. Click and you land on the exact comment where the decision was made." |
| 2:40-3:20 | Deja vu | Create LAUNCH-99 "Switch Aurora billing to usage-based pricing". Panel shows warning "may contradict an earlier decision". Ask agent "Does this work item contradict anything?" | "Before work starts, WhyLine flags the conflict and quotes the original decision." |
| 3:20-3:50 | Supersede + trail | Agent: "We are moving launch to 5 November because SOC 2 is late, log it". Then "When do we launch?" shows history with the struck-through old decision | "Decisions can change. WhyLine keeps the trail so the next person sees what changed and why." |
| 3:50-4:15 | MCP + Teamwork Graph | Claude Code terminal: `check-conflicts` via the WhyLine MCP server; then `get-decision-context` showing people/teams from the Teamwork Graph | "The same memory is available to any AI agent over Atlassian MCP, and the Teamwork Graph tells you who to ask." |
| 4:15-4:30 | Architecture + close | Architecture diagram from README; register page | "Runs on Atlassian, no external servers, no paid LLM, permission-aware. WhyLine: stop re-deciding, start building on what you already know." |

## Checklist before recording
- [ ] Production deploy, installation link tested on a second clean site.
- [ ] Sample data loaded (3 Jira work items, 1 Confluence page), all decisions reviewed except one candidate.
- [ ] MCP tools enabled in admin (Connected apps > WhyLine > Tools).
- [ ] Browser zoom 110%, notifications off, 1920x1080.
- [ ] Upload to YouTube as Public; add link to Devpost.
