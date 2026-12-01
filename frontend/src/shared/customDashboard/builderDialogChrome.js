/**
 * Shared high-contrast chrome for custom chart / dashboard dialogs.
 * Variants (basic / advanced / customized) can theme page paper dark while
 * palette.text.primary stays black — MUI Typography then becomes invisible.
 * Force a light dialog surface + nested light text palette so all 3 variants stay readable.
 */

import React, { useMemo } from 'react';
import { createTheme, ThemeProvider, useTheme } from '@mui/material/styles';

export const BUILDER_INK = '#1c2330';
export const BUILDER_INK_MUTED = 'rgba(28, 35, 48, 0.68)';
export const BUILDER_INK_FAINT = 'rgba(28, 35, 48, 0.55)';
export const BUILDER_SURFACE = '#f7f5f0';
export const BUILDER_SURFACE_CARD = '#ffffff';
export const BUILDER_BORDER = 'rgba(28, 35, 48, 0.16)';

export const builderMutedTextSx = {
  color: BUILDER_INK_MUTED,
  opacity: 1,
};

export const builderLabelSx = {
  fontSize: 13,
  mb: 0.5,
  fontWeight: 500,
  color: BUILDER_INK,
};

export const builderDialogPaperSx = {
  bgcolor: BUILDER_SURFACE,
  color: BUILDER_INK,
  backgroundImage: 'none',
  borderRadius: '12px',
  border: `1px solid ${BUILDER_BORDER}`,
  boxShadow: '0 12px 32px rgba(0, 0, 0, 0.28)',
  '& .MuiDialogTitle-root': {
    color: BUILDER_INK,
    fontWeight: 600,
  },
  '& .MuiDialogContent-root': {
    color: BUILDER_INK,
  },
  '& .MuiDialogActions-root': {
    color: BUILDER_INK,
    borderTop: `1px solid ${BUILDER_BORDER}`,
    px: 2,
    py: 1.5,
  },
  '& .MuiStepLabel-label': {
    color: BUILDER_INK_MUTED,
  },
  '& .MuiStepLabel-label.Mui-active': {
    color: BUILDER_INK,
    fontWeight: 600,
  },
  '& .MuiStepLabel-label.Mui-completed': {
    color: 'rgba(28, 35, 48, 0.85)',
  },
  '& .MuiStepIcon-root': {
    color: 'rgba(28, 35, 48, 0.28)',
  },
  '& .MuiStepIcon-root.Mui-active, & .MuiStepIcon-root.Mui-completed': {
    color: '#2563eb',
  },
  '& .MuiOutlinedInput-notchedOutline': {
    borderColor: BUILDER_BORDER,
  },
  '& .MuiOutlinedInput-root:hover .MuiOutlinedInput-notchedOutline': {
    borderColor: 'rgba(28, 35, 48, 0.35)',
  },
  '& .MuiFilledInput-root': {
    backgroundColor: 'rgba(255, 255, 255, 0.9)',
  },
  '& .MuiFilledInput-root:hover': {
    backgroundColor: '#ffffff',
  },
  '& .MuiButton-outlined': {
    borderColor: BUILDER_BORDER,
  },
  '& .MuiCard-root': {
    bgcolor: BUILDER_SURFACE_CARD,
    color: BUILDER_INK,
    border: `1px solid ${BUILDER_BORDER}`,
    boxShadow: 'none',
  },
  // Picker selection chrome — must beat the generic border above (same
  // Dialog-paper descendant specificity + [data-selected]).
  '& .MuiCard-root[data-selected="true"]': {
    border: '2px solid #2563eb',
  },
  '& .MuiChip-root': {
    borderColor: BUILDER_BORDER,
  },
  '& .MuiDivider-root': {
    borderColor: BUILDER_BORDER,
  },
};

/** PaperProps for builder / manager Dialogs. */
export function getBuilderDialogPaperProps(extraSx = {}) {
  return {
    sx: {
      ...builderDialogPaperSx,
      ...extraSx,
    },
  };
}

/**
 * Nest a light text palette so Typography / Form labels stay readable
 * even when the outer variant theme uses dark paper + black text.primary.
 */
export function BuilderDialogThemeProvider({ children }) {
  const outer = useTheme();
  const theme = useMemo(
    () =>
      createTheme(outer, {
        palette: {
          mode: 'light',
          text: {
            primary: BUILDER_INK,
            secondary: BUILDER_INK_MUTED,
            disabled: BUILDER_INK_FAINT,
          },
          background: {
            paper: BUILDER_SURFACE,
            default: BUILDER_SURFACE,
          },
          divider: BUILDER_BORDER,
          action: {
            active: BUILDER_INK,
            hover: 'rgba(28, 35, 48, 0.06)',
            selected: 'rgba(37, 99, 235, 0.12)',
            disabled: BUILDER_INK_FAINT,
            disabledBackground: 'rgba(28, 35, 48, 0.08)',
          },
        },
      }),
    [outer]
  );
  return React.createElement(ThemeProvider, { theme }, children);
}
