import React, { useEffect, useState } from 'react';
import ForgeReconciler, { Button, Spinner, Stack, Text } from '@forge/react';
import { invoke } from '@forge/bridge';
import { DecisionCard } from './common';

function PageDecisions() {
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);
  const load = async () => setData(await invoke('pagePanel'));
  useEffect(() => { load(); }, []);

  const scan = async () => {
    setBusy(true);
    try {
      await invoke('scan', { pageId: data.pageId });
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
  return (
    <Stack space="space.150">
      {data.decisions.length ? data.decisions.map((d) => <DecisionCard key={d.id} d={d} onStatus={setStatus} />) : <Text>No decisions captured on this page yet.</Text>}
      <Button onClick={scan} isLoading={busy}>Scan page for decisions</Button>
    </Stack>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <PageDecisions />
  </React.StrictMode>
);
