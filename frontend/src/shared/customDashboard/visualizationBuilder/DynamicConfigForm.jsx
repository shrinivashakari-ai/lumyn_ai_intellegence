/**
 * Dynamic configuration form — schema → FieldRenderer (Phase 3).
 */

import React from 'react';
import { Box, Typography } from '@mui/material';
import { getVisibleFields } from '../visualization';
import FieldRenderer from './FieldRenderer';
import { applyFieldChange } from './draftFieldUpdates';
import { builderMutedTextSx } from '../builderDialogChrome';

export default function DynamicConfigForm({ draft, metadata, onDraftChange }) {
  const visualization = draft?.visualization;
  if (!visualization) {
    return (
      <Typography sx={{ py: 2, ...builderMutedTextSx }} data-testid="cg-config-empty">
        Select a visualization first.
      </Typography>
    );
  }

  const fields = getVisibleFields(visualization, draft, metadata);

  return (
    <Box data-testid="cg-config-form">
      <Typography sx={{ fontSize: 12, mb: 2, ...builderMutedTextSx }}>
        Configure this visualization. Fields come from the registry schema.
      </Typography>
      {fields.map((field) => (
        <Box
          key={field.id}
          data-testid={`cg-field-${field.id}`}
          data-field-id={field.id}
          data-required={field.required ? 'true' : 'false'}
        >
          <FieldRenderer
            field={field}
            draft={draft}
            metadata={metadata}
            onChange={(fieldId, value) => {
              onDraftChange(applyFieldChange(draft, fieldId, value, metadata));
            }}
          />
        </Box>
      ))}
      {fields.length === 0 ? (
        <Typography sx={builderMutedTextSx} data-testid="cg-config-no-fields">
          No configuration fields for this visualization.
        </Typography>
      ) : null}
    </Box>
  );
}
