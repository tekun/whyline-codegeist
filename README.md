# WhyLine: decision memory for Jira and Confluence

> "Why did we decide that?" answered in seconds, with the source and the history behind it.

WhyLine is an Atlassian Forge app built for **Codegeist 2026** (category: *Apps for Business Teams*).
It captures decisions automatically from Jira comments and Confluence pages, keeps them in a
linked decision log, and makes that log available to people (Jira and Confluence UI), to the
**Rovo agent "WhyLine"**, and to any external AI client through **Atlassian MCP (`rovo:mcp`)**.
It uses the **Teamwork Graph** to show who was involved in a decision.

## The problem

Business teams make dozens of decisions every week: pricing, vendors, launch dates, policy
exceptions. They are made in Jira comments, Confluence meeting notes and chats. Three months
later nobody remembers *why*, the decision is re-debated, or new work quietly contradicts it.

- Confluence's Decision report macro cannot see decisions taken in Jira issues
  ([Atlassian Community](https://community.atlassian.com/forums/Jira-questions/Do-decisions-in-Jira-snyc-to-Confluence-decision-reports/qaq-p/3106288)).
- Teams patch this with "Decision" sub-tasks and manual automation, which nobody keeps up to date.
- New joiners and AI assistants have no reliable way to learn *what has already been decided*.

## What WhyLine does

| Capability | How |
| --- | --- |
| **Automatic capture** | Product-event triggers on new Jira comments, new issues and Confluence page create/update. A heuristic extractor finds decision statements ("we decided / agreed / will go with ...", `Decision:` lines, Confluence native decision items, and casual wording such as "Going with Adyen.", "Done deal: ...", "We won't support IE11 anymore"), their **rationale** ("because ...", or an implicit reason like "..., usage is under 0.5%" / a short reason sentence right after) and **rejected alternatives** ("instead of / rather than / over ...", or the option blamed in the reason: "Stripe's EU fees killed the margin"). Open questions, hypotheticals ("I'd go with ...") and decisions that were later cancelled are ignored. No LLM cost. |
| **Human in the loop** | Every captured item is a *candidate* until someone clicks **Confirm decision** (or **Not a decision**) in the Jira issue panel, Confluence byline or the decision register. Re-scans never undo a human review. |
| **Ask why, get citations** | `why-decided` returns the current decision, rationale, alternatives, a markdown citation to the exact Jira comment / Confluence page, owner and date, plus the full history. |
| **Deja vu check** | When a work item is created, WhyLine compares it with existing decisions (BM25 ranking + reversal-language and rejected-alternative detection) and flags *conflict* / *possible conflict* in the issue panel and to the agent. |
| **Decision trails** | `supersede-decision` replaces a decision while keeping both linked, so answers show "15 Oct launch -> moved to 5 Nov because the SOC 2 report was late". |
| **Who to ask (in the conflict flow)** | Every *conflict* / *possible conflict* carries a **Who to ask** block: the decision maker and the person who confirmed it (from the decision record) plus people and teams from the **Teamwork Graph** (`AtlassianUser` page owners/contributors, the deciders' `AtlassianTeam`s and their members: a user -> team -> members traversal, curated queries, `asUser`). Shown live in the Jira issue panel and returned by `check-conflicts` to the Rovo agent and MCP clients (`whoToAsk`, `whoToAskSummary`). If the graph has no data, fails, or there is no signed-in user (triggers run as the app), WhyLine says so and shows only the people in the record; it never invents people. |
| **Same decision, both products** | When a candidate is captured and when it is **confirmed**, WhyLine looks for the same decision recorded elsewhere: BM25 picks candidates, a token-overlap similarity (>= 0.6) decides. Matches in WhyLine's own log are linked both ways; on Confirm it also searches the other product (Confluence CQL / Jira JQL, `asUser`) and extracts decisions from the hits. Cards, answers and citations then show **"Also recorded in ..."**, and a conflict is reported once with both sources. |
| **Agent and MCP ready** | The same eight actions power the Rovo agent, a Rovo skill (`decision-archaeologist`) and the `rovo:mcp` server, so Claude, Cursor or other agents can ask WhyLine before they propose a change. |

## Architecture

```
 Jira comment / issue created     Confluence page created/updated
            |                                  |
            v                                  v
   trigger: onJiraComment / onJiraIssueCreated / onConfluencePage   (asApp)
            |
            v
   src/lib/extract.js   ADF -> text, decision cues, rationale, alternatives, citation
            |
            v
   src/lib/service.js   upsert candidates (idempotent ids), review, supersede
            |
            v
   Forge KVS  (d:<id> decisions, m:conflicts:<issue>)
            ^
            |
   src/lib/reason.js    BM25 search, answerWhy, checkConflicts, decision trail,
                        same-decision linking (BM25 + token overlap), who-to-ask text
            ^
   +--------+------------------+-------------------------+
   |                           |                         |
 Rovo agent "WhyLine"      rovo:mcp "WhyLine           UI Kit: Jira issue panel,
 + skill decision-          decision memory"           Jira global page (register),
   archaeologist            (external AI clients)       Confluence byline item
   (actions, asUser)                                    (resolver, asUser)
            |
            v
   Teamwork Graph (requestTeamworkGraph, curated queries, asUser)
     confluencePageOwners / confluencePageContributors -> AtlassianUser
     atlassianUserInTeams -> AtlassianTeam -> atlassianTeamMembers -> AtlassianUser
   Cross-product search on Confirm: Confluence CQL text ~ / Jira JQL text ~ (asUser)
```

- **Runs on Atlassian**: no external servers, no egress, no paid LLM. Rovo provides the language model.
- **Permissions**: user-invoked paths (agent, MCP, UI) call Jira/Confluence `asUser`, so people only see
  sources they can already access; triggers use `asApp` to capture.
- **Pure core**: everything in `src/lib/` is plain JavaScript with injected storage and sources, covered by
  unit tests (`npm test`). Forge-specific code lives in `src/forge/adapters.js` and `src/index.js`.

### Modules (manifest.yml)

| Module | Key |
| --- | --- |
| `rovo:agent` | `whyline-agent` |
| `rovo:skill` | `decision-archaeologist` (`skills/decision-archaeologist/SKILL.md`) |
| `rovo:mcp` | `whyline-mcp` (7 tools) |
| `action` | `why-decided`, `search-decisions`, `get-decision-trail`, `check-conflicts`, `propose-decision`, `supersede-decision`, `scan-source`, `get-decision-context` |
| `trigger` | Jira commented/created issue, Confluence created/updated page |
| `jira:issuePanel`, `jira:globalPage`, `confluence:contentBylineItem` | UI Kit (native render) |

## Install (production, one click)

Install WhyLine on your Atlassian site (Jira required, Confluence optional) with this
installation link (production v2.0.0):

[Install WhyLine](https://developer.atlassian.com/console/install/abcee4f7-92dc-48e1-b715-fafa646b30ae?signature=AYABeMW9o1YS9ZpaOk%2FRmwBxF%2FcAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBa93wtjQe6H6uiOjcm3e1GwAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDFEiwjqnVtsWc15pNgIBEIA7Pii3gqtsikamIQvcjdyXZ74rMUEZjPG1ZD6TcV0Qo5MGEMq8bXmoT5bkl%2Fd0n61n6QfVySDMvlcZq%2FcAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgGo7XOXSGS2eiEzlZM88nH0AAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMTJOi29D0nrFUQOOHAgEQgDvfbZLiULzDG1qVvb4Ef5PRQxRatv8VP8cegh0UAHlopLZk2Ah34zNTT5GJ4ms48tR8y6QoHvBYrIiYdAAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEARYwfjfl4LxcXljzr5ABGJMAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAwwQ5aph5deU7akEgECARCAO1Th9wJPmL7k1VCJxXkUm56iGo%2Fx1NZTIYoT%2BU%2FJ8RWqZU1offIaFSw6VVQYncLlyfRWpIh5MNrNbb3oAgAAAAAMAAAQAAAAAAAAAAAAAAAAALeRPcYDLg9eth3T05kaD%2B3%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADJ9tUDh2QPDF2hkV2SHzeQNqKUZvqgKbTXMWFepeA1T6avevTlprGnjUZ3QZg%2F5zWJonnccAjv37m4l1xcx9qGCjWs%3D&product=jira&product=confluence)

Then follow [Try it](#try-it). To build and deploy it yourself, see below.

## Install (development)

Requirements: Node 22 or 24 LTS, Forge CLI 16+, an Atlassian Cloud developer site with Jira,
Confluence and Rovo.

```bash
npm install
npm test                      # 51 unit tests (incl. 20 messy real-world sentences), no Atlassian account needed
npm run demo                  # prints what the agent would answer for the sample launch project

forge login                   # or set FORGE_EMAIL and FORGE_API_TOKEN
forge register                # writes your own app.id into manifest.yml
forge lint
forge deploy -e development
forge install -e development --site <your-site>.atlassian.net --product jira
forge install -e development --site <your-site>.atlassian.net --product confluence
```

### Try it

1. In Jira, comment on any work item: *"We decided to go with per-seat pricing instead of usage-based
   pricing because finance needs predictable revenue."*
2. Open the **WhyLine decisions** panel on that work item and click **Confirm decision**.
3. In Rovo Chat pick the **WhyLine** agent and ask *"Why did we choose per-seat pricing?"*
4. Create a work item *"Switch billing to usage-based pricing"*: the panel and the agent flag the conflict.
5. Open **Apps > WhyLine decision register** to browse and review every decision.

### Connect an external AI client over MCP

1. An org admin enables the tools: **Atlassian Administration > Apps > Sites > (site) > Connected apps >
   WhyLine > Tools**.
2. Add the server, e.g. in Claude Code:
   `claude mcp add --transport http whyline https://mcp.atlassian.com/forge/<appId>`
3. Authenticate with OAuth when prompted. Optional: copy `mcp/skill.md` into your agent's skills so it
   asks WhyLine before proposing a change of direction.

### Teamwork Graph

The `read:graph:*` scopes need admin consent. If a scope is missing the graph returns empty data
and WhyLine still answers from its own log, with a note that the graph had nothing.

## Testing the extractor on messy prose

`test/extractor-messy.test.js` holds 20 realistic sentences: 10 real decisions written casually
("Going with Adyen. Stripe's EU fees killed the margin.", "ok so we're going with Postgres, Mongo was a
pain to operate", "Scratch that, we're NOT moving to usage-based pricing after all.") and 9 traps
(questions, hypotheticals, "we decided nothing", decisions that were later reversed or cancelled), plus
a long decision followed by unrelated chatter that must not be taken as its reason.
The first run failed 9 of 18; the rules in `src/lib/extract.js` were extended until all pass. A live
comment found during testing (a long casual decision with its reason in the next sentence and no
"because") was added as a regression case.

## Known limitations (honest)

- **Heuristic extraction.** Rules, not a language model. They cover the patterns above, but implicit
  decisions without any cue word ("Adyen it is") or long multi-paragraph reasoning can be missed or get
  a partial rationale. Every capture is a candidate until a human confirms it.
- **Cross-context install.** WhyLine is one app with Jira required and Confluence optional, so a
  site has one shared store and one agent entry in Rovo. Comments and pages created before the app
  was installed are not captured automatically: use **Scan issue for decisions** (or the byline scan).
- **Teamwork Graph is read-only, asUser only, and sometimes rejected.** "Who to ask" from the graph
  only appears in user contexts (issue panel, agent, MCP), not in trigger logs. In our tests roughly
  half of the graph calls made by the app were rejected by the server ("User is not permitted to query
  this organization") while the same query worked from the signed-in browser. WhyLine caches, retries
  once and otherwise falls back to the decision maker and confirmer from the record, saying so.
- **Verified on a live site:** capture from comments and pages, Confirm, conflict flag with Source and
  "Also recorded in", Rovo answers with citations, live "Who to ask" from the graph (when not rejected).
  External MCP clients have not been tested end to end yet.
- **No user interviews yet**; demand evidence comes from Atlassian Community threads.

## Project layout

```
manifest.yml                 Forge modules, scopes, runtime
src/index.js                 action handlers, triggers, UI resolver
src/lib/text.js              tokenizer, stemmer, ADF to text, decision items
src/lib/extract.js           decision extraction (Jira, Confluence, free text)
src/lib/reason.js            BM25 search, why-answers, conflicts, trails
src/lib/service.js           orchestration with injected store/sources/graph
src/forge/adapters.js        KVS store, REST sources, Teamwork Graph client
src/frontend/*.jsx           UI Kit: issue panel, register, Confluence byline
skills/decision-archaeologist/SKILL.md   Rovo skill
mcp/skill.md                 open skill for external MCP clients
test/                        unit tests, fixtures, offline demo
```

## Documentation, privacy and support

- Documentation: https://tekun.github.io/whyline-codegeist/
- Privacy policy: https://tekun.github.io/whyline-codegeist/privacy.html
- Terms of use: https://tekun.github.io/whyline-codegeist/terms.html
- Support: https://tekun.github.io/whyline-codegeist/support.html

## License

MIT
