---
name: ask-whyline-before-changing-direction
description: Before proposing or implementing a change of tool, vendor, architecture, policy or process in a project that uses Jira and Confluence, ask the WhyLine MCP server whether the team already decided something about it, and cite that decision.
---

# Ask WhyLine before changing direction

WhyLine is a Forge app exposed through Atlassian's MCP gateway at
`https://mcp.atlassian.com/forge/<appId>`. It holds the team's decision log, captured
from Jira comments and Confluence pages.

## Use it when
- You are about to recommend replacing a library, database, vendor, pricing rule,
  policy or workflow.
- A ticket asks you to "switch", "migrate", "drop" or "revisit" something.
- You need the reasoning behind the current setup.

## How
1. `check-conflicts` with `text` = a one-paragraph summary of the change you plan.
   If any result has severity `conflict` or `possible-conflict`, stop and show the
   user the earlier decision and its citation before continuing, plus its `whoToAsk`
   block (decision maker, confirmer, Teamwork Graph people and teams, and its note
   when the graph had no data). If `alsoRecordedIn` is set, cite those sources too.
2. `why-decided` with a natural question ("Why do we use Postgres?").
3. If the team agrees to change course, record it with `supersede-decision`
   (old decision id, new statement, rationale) so the history stays linked.

## Rules
- Quote the citation link for every decision you rely on.
- Do not call `supersede-decision` or `propose-decision` without explicit user approval.
