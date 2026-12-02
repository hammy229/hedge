import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Box, EmptyState, Heading, Inline, Link, SectionMessage, Spinner, Stack, Text, useProductContext, xcss,
} from '@forge/react';
import { invoke } from '@forge/bridge';
import { GADGET_TEXT, gadgetView } from '../gadget.js';
import { TONE, panelFailure } from '../view.js';

const banner = (tone) =>
  xcss({
    borderRadius: 'border.radius.200',
    borderWidth: 'border.width',
    borderStyle: 'solid',
    borderColor: tone.border,
  });

function Gadget() {
  const context = useProductContext();
  const config = context?.extension?.gadgetConfiguration;
  const [out, setOut] = useState(null);
  const [error, setError] = useState(null);

  // Read once the context is in, and again when the saved project changes. A late answer
  // for a project no longer saved is dropped.
  const ready = Boolean(context);
  const projectKey = config?.projectKey ?? null;
  useEffect(() => {
    if (!ready) return undefined;
    let live = true;
    setOut(null);
    setError(null);
    invoke('gadget', { projectKey }).then(
      (r) => live && setOut(r),
      (e) => live && setError(panelFailure(e?.message).text),
    );
    return () => {
      live = false;
    };
  }, [ready, projectKey]);

  if (error) {
    return (
      <SectionMessage appearance="error" title={GADGET_TEXT.failed}>
        <Text>{error}</Text>
      </SectionMessage>
    );
  }
  if (!out) return <Spinner label="Reading the queue" />;
  if (!out.configured) return <Text>{GADGET_TEXT.unconfigured}</Text>;

  const v = gadgetView(out);
  const tone = TONE[v.state.tone];
  return (
    <Stack space="space.200">
      <Box xcss={banner(tone)} backgroundColor={tone.background} padding="space.150">
        <Text color={tone.text}>{v.state.text}</Text>
      </Box>
      <Heading size="small">{v.headline}</Heading>
      {v.empty ? (
        <EmptyState header="The queue is empty" description="Every ticket Hedge asked about has an answer." />
      ) : (
        <Stack space="space.100">
          {v.rows.map((r) => (
            <Inline key={r.key} space="space.100" alignBlock="center" shouldWrap>
              <Link href={r.href}>{r.key}</Link>
              <Text>{r.title}</Text>
              {r.waited ? <Text size="small" color="color.text.subtlest">{r.waited}</Text> : null}
            </Inline>
          ))}
          {v.moreNote ? <Text size="small" color="color.text.subtle">{v.moreNote}</Text> : null}
        </Stack>
      )}
      {v.allHref ? <Link href={v.allHref}>{GADGET_TEXT.all}</Link> : null}
    </Stack>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <Gadget />
  </React.StrictMode>,
);
