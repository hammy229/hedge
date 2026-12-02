import React, { useState } from 'react';
import ForgeReconciler, {
  Button, Inline, Label, SectionMessage, Stack, Text, Textfield, useProductContext,
} from '@forge/react';
import { view } from '@forge/bridge';
import { GADGET_TEXT, gadgetConfig } from '../gadget.js';

// The gadget's settings: which project's queue it shows. Jira keeps the saved value with
// the gadget, per dashboard.
function Edit() {
  const context = useProductContext();
  const saved = context?.extension?.gadgetConfiguration?.projectKey ?? '';
  const [text, setText] = useState(null);
  const [error, setError] = useState(null);

  const save = () => {
    const projectKey = gadgetConfig({ projectKey: text ?? saved });
    if (!projectKey) {
      setError(GADGET_TEXT.badKey);
      return;
    }
    setError(null);
    view.submit({ projectKey }).catch((e) => setError(e?.message ?? 'The gadget could not be saved.'));
  };

  if (!context) return null;
  return (
    <Stack space="space.150">
      <Stack space="space.050">
        <Label labelFor="gadget-project">{GADGET_TEXT.keyLabel}</Label>
        {/* Uncontrolled: a controlled Textfield drops typed characters. */}
        <Textfield id="gadget-project" name="gadget-project" placeholder="DEMO" defaultValue={saved} onChange={(e) => setText(e.target.value)} />
        <Text size="small" color="color.text.subtlest">{GADGET_TEXT.keyHint}</Text>
      </Stack>
      <Inline>
        <Button appearance="primary" onClick={save}>{GADGET_TEXT.save}</Button>
      </Inline>
      {error ? <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage> : null}
    </Stack>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <Edit />
  </React.StrictMode>,
);
