---
name: decision-archaeologist
description: Use when someone asks why the team made a decision, who decided something, what was agreed about a topic, or whether planned work contradicts an earlier decision. Searches the WhyLine decision log built from Jira comments and Confluence pages, follows supersede trails and answers with citations.
---

# Decision archaeologist

## When to use
- "Why did we choose / drop / switch ...?"
- "Who decided ...?", "When did we agree ...?"
- "Has this been decided before?", "Does this ticket contradict anything?"

## Steps
1. Call `why-decided` with the user's question verbatim.
2. If `found` is false, call `search-decisions` with 2-4 key nouns from the question
   (product names, vendors, policies) and `includeSuperseded: true`.
3. If the best decision has `supersedes` or `supersededBy`, call `get-decision-trail`
   and tell the story oldest to newest.
4. If the user asks who to talk to, call `get-decision-context` and list the people,
   teams and linked pull requests.

## Answer format
- **Decision:** one sentence, with status (confirmed / proposed / superseded).
- **Why:** the recorded rationale, quoted. Never invent one.
- **Alternatives considered:** if recorded.
- **Source:** the `citation` markdown link and date.
- **History:** numbered trail when there is more than one entry.

## Guardrails
- Only use facts returned by the tools.
- Say clearly when a decision is only a proposed candidate.
- If nothing is found, say so and offer to log the decision with `propose-decision`.
