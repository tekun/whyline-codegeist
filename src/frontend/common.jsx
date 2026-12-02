import React from 'react';
import { Box, Button, Inline, Link, Lozenge, Stack, Text, xcss } from '@forge/react';

const STATUS_APPEARANCE = {
  confirmed: 'success',
  proposed: 'inprogress',
  superseded: 'removed',
  rejected: 'default',
};

const cardStyle = xcss({
  padding: 'space.150',
  borderColor: 'color.border',
  borderWidth: 'border.width',
  borderStyle: 'solid',
  borderRadius: 'border.radius',
});

export function DecisionCard({ d, onStatus }) {
  return (
    <Box xcss={cardStyle}>
      <Stack space="space.075">
        <Inline space="space.100" alignBlock="center">
          <Lozenge appearance={STATUS_APPEARANCE[d.status] || 'default'}>{d.status}</Lozenge>
          {d.confidence != null && d.status === 'proposed' ? <Text size="small">confidence {Math.round(d.confidence * 100)}%</Text> : null}
        </Inline>
        <Text weight="bold">{d.statement}</Text>
        {d.rationale ? <Text>Why: {d.rationale}</Text> : <Text color="color.text.subtlest">No rationale captured</Text>}
        {d.alternatives?.length ? <Text>Alternatives: {d.alternatives.join(', ')}</Text> : null}
        <Text size="small">
          {d.source?.url ? <Link href={d.source.url} openNewTab>{d.source.title || 'source'}</Link> : d.source?.title}
          {d.owner ? ` by ${d.owner}` : ''}
          {d.decidedAt ? ` on ${String(d.decidedAt).slice(0, 10)}` : ''}
        </Text>
        {d.alsoRecordedIn?.length ? (
          <Text size="small">
            Also recorded in:{' '}
            {d.alsoRecordedIn.map((l, i) => (
              <React.Fragment key={l.url || l.decisionId || i}>
                {i ? ', ' : ''}
                {l.url ? <Link href={l.url} openNewTab>{l.title}</Link> : l.title}
              </React.Fragment>
            ))}
          </Text>
        ) : null}
        {onStatus && d.status === 'proposed' ? (
          <Inline space="space.100">
            <Button appearance="primary" onClick={() => onStatus(d.id, 'confirmed')}>Confirm decision</Button>
            <Button appearance="subtle" onClick={() => onStatus(d.id, 'rejected')}>Not a decision</Button>
          </Inline>
        ) : null}
      </Stack>
    </Box>
  );
}

/** "Who to ask" for a flagged decision: decision record + Teamwork Graph, with an honest note. */
export function WhoToAsk({ w }) {
  if (!w) return null;
  const people = (w.people || []).map((p) => `${p.name}${p.role ? ` (${p.role})` : ''}`);
  return (
    <Stack space="space.025">
      <Text weight="bold">Who to ask</Text>
      {people.length ? <Text>{people.join('; ')}</Text> : <Text>Nobody is recorded for this decision.</Text>}
      {(w.teams || []).length ? (
        <Text>
          Teams:{' '}
          {w.teams.slice(0, 3).map((t, i) => (
            <React.Fragment key={t.id || i}>
              {i ? ', ' : ''}
              {t.url ? <Link href={t.url} openNewTab>{t.name}</Link> : t.name}
            </React.Fragment>
          ))}
          {w.teams.length > 3 ? ` and ${w.teams.length - 3} more` : ''}
        </Text>
      ) : null}
      {w.note ? <Text size="small" color="color.text.subtlest">{w.note}</Text> : null}
    </Stack>
  );
}
