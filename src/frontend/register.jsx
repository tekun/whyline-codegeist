import React, { useEffect, useState } from 'react';
import ForgeReconciler, { Button, Heading, Inline, Select, Spinner, Stack, Text, Textfield } from '@forge/react';
import { invoke } from '@forge/bridge';
import { DecisionCard } from './common';

const STATUS_OPTIONS = [
  { label: 'All statuses', value: '' },
  { label: 'Confirmed', value: 'confirmed' },
  { label: 'Proposed (needs review)', value: 'proposed' },
  { label: 'Superseded', value: 'superseded' },
];

function Register() {
  const [items, setItems] = useState(null);
  const [status, setStatus] = useState('');
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState(null);

  const load = async (s = status) => setItems(await invoke('register', { status: s || null }));
  useEffect(() => { load(); }, []);

  const ask = async () => setAnswer(await invoke('ask', { question }));
  const review = async (id, next) => {
    await invoke('setStatus', { id, status: next });
    await load();
  };

  return (
    <Stack space="space.200">
      <Heading size="large">WhyLine decision register</Heading>
      <Text>Every decision captured from Jira and Confluence, with its rationale and source.</Text>

      <Inline space="space.100" alignBlock="end">
        <Textfield placeholder="Ask: why did we choose ...?" value={question} onChange={(e) => setQuestion(e.target.value)} />
        <Button appearance="primary" onClick={ask} isDisabled={!question.trim()}>Ask WhyLine</Button>
      </Inline>
      {answer ? (
        <Stack space="space.100">
          {answer.answer.split('\n').map((line, i) => <Text key={i}>{line}</Text>)}
        </Stack>
      ) : null}

      <Select
        options={STATUS_OPTIONS}
        defaultValue={STATUS_OPTIONS[0]}
        onChange={(opt) => { setStatus(opt.value); load(opt.value); }}
      />
      {!items ? <Spinner label="Loading" /> : null}
      {items && !items.length ? <Text>No decisions yet. Comment "We decided ... because ..." on any issue to start.</Text> : null}
      {(items || []).map((d) => <DecisionCard key={d.id} d={d} onStatus={review} />)}
    </Stack>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <Register />
  </React.StrictMode>
);
