import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  IconButton,
  Switch,
  Typography,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import { useDispatch, useSelector } from 'react-redux';
import CustomWidgetBuilderGateway from '../../customDashboard/CustomWidgetBuilderGateway';
import { ENABLE_CUSTOM_DASHBOARD } from '../../customDashboard/featureFlags';
import {
  CUSTOM_GRAPH_VARIANTS,
  CUSTOM_GRAPH_VISIBILITY_UPDATED_EVENT,
} from '../../dashboard/customGraphs/customGraphConstants';
import {
  deleteCustomGraphVisibility,
  enableCustomGraphOnCreate,
  isCustomGraphVisible,
  setCustomGraphVisible,
} from '../../dashboard/customGraphs/customGraphVisibility';
import { buildCustomGraphWidgetKey } from '../../dashboard/customGraphs/customGraphStorage';

/**
 * Settings panel: semantic graph creation and existing graph visibility controls.
 */
export default function CustomGraphSettingsPanel({
  variant,
  fetchCustomGraphs,
  createCustomGraph,
  deleteCustomGraph,
  selectCustomGraphs,
  selectCustomGraphsLoading,
  selectCustomGraphsError,
  baseUrlClient,
}) {
  const dispatch = useDispatch();
  const customGraphs = useSelector(selectCustomGraphs);
  const customGraphsLoading = useSelector(selectCustomGraphsLoading);
  const customGraphsError = useSelector(selectCustomGraphsError);

  const [semanticOpen, setSemanticOpen] = useState(false);
  const [deleteId, setDeleteId] = useState('');
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [snackbar, setSnackbar] = useState(false);
  const [visibilityTick, setVisibilityTick] = useState(0);

  useEffect(() => {
    dispatch(fetchCustomGraphs());
  }, [dispatch, fetchCustomGraphs]);

  useEffect(() => {
    const refresh = () => setVisibilityTick((t) => t + 1);
    window.addEventListener(CUSTOM_GRAPH_VISIBILITY_UPDATED_EVENT, refresh);
    return () => window.removeEventListener(CUSTOM_GRAPH_VISIBILITY_UPDATED_EVENT, refresh);
  }, []);

  const energyGraphs = useMemo(
    () =>
      (Array.isArray(customGraphs) ? customGraphs : []).filter(
        (g) => String(g?.page || '').toLowerCase() === 'energy'
      ),
    [customGraphs]
  );

  const spaceGraphs = useMemo(
    () =>
      (Array.isArray(customGraphs) ? customGraphs : []).filter(
        (g) => String(g?.page || '').toLowerCase() === 'space'
      ),
    [customGraphs]
  );

  const isGraphVisible = useCallback(
    (page, graphId) => {
      void visibilityTick;
      return isCustomGraphVisible(variant, page, graphId, true);
    },
    [variant, visibilityTick]
  );

  const handleToggle = (page, graphId, visible) => {
    setCustomGraphVisible(variant, page, graphId, visible);
  };

  const handleSaveSemanticGraph = async (payload) => {
    const created = await dispatch(createCustomGraph(payload)).unwrap();
    await dispatch(fetchCustomGraphs()).unwrap();
    enableCustomGraphOnCreate(variant, payload.page, created?.id);
    setSnackbar(true);
  };

  const handleConfirmDelete = async () => {
    if (!deleteId) return;
    try {
      await dispatch(deleteCustomGraph(deleteId)).unwrap();
      deleteCustomGraphVisibility(variant, deleteId);
      await dispatch(fetchCustomGraphs()).unwrap();
      setDeleteOpen(false);
      setDeleteId('');
    } catch {
      /* ignore */
    }
  };

  const renderGraphRow = (g, page) => {
    const id = String(g?.id ?? '');
    const widgetKey = buildCustomGraphWidgetKey(id);
    return (
      <Box
        key={widgetKey}
        sx={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          py: 0.5,
          borderBottom: '1px solid rgba(0,0,0,0.06)',
        }}
      >
        <FormControlLabel
          sx={{ ml: 0, flex: 1, minWidth: 0 }}
          control={
            <Switch
              checked={isGraphVisible(page, id)}
              onChange={(e) => handleToggle(page, id, e.target.checked)}
              color="primary"
            />
          }
          label={g?.name || 'Custom graph'}
        />
        <IconButton
          size="small"
          aria-label="Delete graph"
          onClick={() => {
            setDeleteId(id);
            setDeleteOpen(true);
          }}
        >
          <DeleteOutlineIcon fontSize="small" />
        </IconButton>
      </Box>
    );
  };

  return (
    <Box sx={{ mt: 3, pt: 2.5, borderTop: '1px solid #e5e7eb' }}>
      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 1 }}>
        <Typography sx={{ fontWeight: 600, fontSize: 14 }}>Custom Energy &amp; Space graphs</Typography>
        <Box sx={{ display: 'flex', gap: 1 }}>
        {ENABLE_CUSTOM_DASHBOARD && baseUrlClient ? (
          <Button
            variant="contained"
            size="small"
            startIcon={<AddIcon />}
            data-testid="cg-build-semantic-chart"
            onClick={() => {
            setSemanticOpen(true);
            }}
            sx={{ textTransform: 'none' }}
          >
            Build Semantic Chart
          </Button>
        ) : null}
        </Box>
      </Box>
      <Typography sx={{ color: 'rgba(0,0,0,0.7)', fontSize: 13, mb: 2, lineHeight: 1.45 }}>
        Build semantic charts for the Energy and Space Utilization dashboards. Existing
        graph visibility and deletion controls remain available.
      </Typography>
      {customGraphsError ? (
        <Typography sx={{ color: '#b91c1c', fontSize: 12, mb: 1 }}>
          {typeof customGraphsError === 'string' ? customGraphsError : 'Failed to load custom graphs'}
        </Typography>
      ) : null}
      {energyGraphs.length > 0 ? (
        <Typography sx={{ fontWeight: 600, fontSize: 13, mb: 0.5 }}>Energy</Typography>
      ) : null}
      {energyGraphs.map((g) => renderGraphRow(g, 'energy'))}
      {spaceGraphs.length > 0 ? (
        <Typography sx={{ fontWeight: 600, fontSize: 13, mb: 0.5, mt: 1.5 }}>Space Utilization</Typography>
      ) : null}
      {spaceGraphs.map((g) => renderGraphRow(g, 'space'))}
      {energyGraphs.length === 0 && spaceGraphs.length === 0 ? (
        <Typography sx={{ color: 'rgba(0,0,0,0.54)', fontSize: 13 }}>No custom graphs yet.</Typography>
      ) : null}

      {baseUrlClient ? (
        <CustomWidgetBuilderGateway
          open={semanticOpen}
          mode="create"
          initialWidget={null}
          onClose={() => setSemanticOpen(false)}
          onSave={async (payload) => {
            await handleSaveSemanticGraph({ ...payload, name: String(payload?.name ?? '').trim() });
            setSemanticOpen(false);
          }}
          saving={customGraphsLoading}
          baseUrlClient={baseUrlClient}
        />
      ) : null}

      <Dialog
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        maxWidth="xs"
        fullWidth
        PaperProps={
          variant === 'advanced' ? { className: 'users-modal-shell' } : undefined
        }
      >
        <DialogTitle>Delete graph</DialogTitle>
        <DialogContent dividers>
          <Typography sx={{ fontSize: 14 }}>Delete this custom graph?</Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDeleteOpen(false)} sx={{ textTransform: 'none' }}>
            Cancel
          </Button>
          <Button
            variant="contained"
            color="error"
            onClick={handleConfirmDelete}
            sx={{ textTransform: 'none' }}
          >
            Delete
          </Button>
        </DialogActions>
      </Dialog>

      {snackbar ? (
        <Typography sx={{ color: '#15803d', fontSize: 12, mt: 1 }}>
          Graph added successfully.
        </Typography>
      ) : null}
    </Box>
  );
}

export { CUSTOM_GRAPH_VARIANTS };
