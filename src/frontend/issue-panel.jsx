import React, { useEffect, useState } from 'react';
import ForgeReconciler, { Button, Heading, SectionMessage, Spinner, Stack, Text } from '@forge/react';
import { invoke } from '@forge/bridge';
import { DecisionCard, WhoToAsk } from './common';

function IssuePanel() {
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = async () => setData(await invoke('issuePanel'));
  useEffect(() => { load(); }, []);

  const scan = async () => {
    setBusy(true);
    try {
      await invoke('scan', { issueKey: data.issueKey });
      await load();
    } finally {
      setBusy(false);
    }
  };
  const setStatus = async (id, status) => {
    await invoke('setStatus', { id, status });
    await load();
  };

  if (!data) return <Spinner label="Loading decisions" />;
  const flagged = (data.conflicts?.results || []).filter((r) => r.severity !== 'related');
  const related = (data.conflicts?.results || []).filter((r) => r.severity === 'related');

  return (
    <Stack space="space.200">
      {flagged.length ? (
        <SectionMessage appearance="warning" title="This work may contradict an earlier decision">
          {flagged.map((r) => (
            <Stack key={r.decision.id} space="space.050">
              <Text>{r.decision.statement} ({r.reasons.join('; ')})</Text>
              <WhoToAsk w={r.whoToAsk} />
            </Stack>
          ))}
        </SectionMessage>
      ) : null}

      <Heading size="small">Decisions captured here</Heading>
      {data.decisions.length ? (
        data.decisions.map((d) => <DecisionCard key={d.id} d={d} onStatus={setStatus} />)
      ) : (
        <Text>No decisions captured on this issue yet.</Text>
      )}

      {related.length ? <Heading size="small">Related decisions elsewhere</Heading> : null}
      {related.map((r) => <DecisionCard key={r.decision.id} d={r.decision} />)}

      <Button onClick={scan} isLoading={busy}>Scan issue for decisions</Button>
    </Stack>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <IssuePanel />
  </React.StrictMode>
);
