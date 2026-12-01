/**
 * Visualization Builder for creating and editing custom charts.
 *
 * Flow: Details → Select Visualization → Configure → Preview → Save
 * Validation / hydrate / persist / preview routing go through the registry.
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControl,
  MenuItem,
  Select,
  Step,
  StepLabel,
  Stepper,
  TextField,
  Typography,
} from '@mui/material';
import { useDispatch, useSelector } from 'react-redux';
import {
  fetchAreaGroups,
  selectAreaGroups,
} from '../../../variants/customized/redux/slice/settingsslice/heatmap/groupOccupancySlice';
import { getDashboardMetadata } from '../customDashboardApi';
import { executeGroupAwareDashboardQuery, groupSeriesChartExtras } from '../groupTimeSeries';
import { resolveDashboardTarget } from '../customDashboardPersistenceApi';
import { logBuilderRollout } from '../builderRolloutLog';
import { ENABLE_CUSTOM_DASHBOARD } from '../featureFlags';
import {
  createEmptyDraft,
  get,
  hydrate,
  persist,
  resolveFilterSources,
  validate,
} from '../visualization';
import { applyDraftToBuilderState } from '../visualization/builder/draftModel';
import {
  findMeasure,
  getDatasetForCategory,
  getPageForCategory,
} from '../visualization/builder/metadata';
import { buildChartConfigFromQuery } from '../queryWidgetModel';
import { buildQueryConfig } from '../widgetBuilderState';
import { buildPreviewApiParamsFromState } from '../widgetBuilderPreview';
import { isNavigatedPresetTime } from '../timeRangeNavigation';
import { buildV2PreviewPayload } from '../visualization/filterSourceMerge';
import { syncDraftFromBubble } from '../visualization/bubble/bubbleModel';
import { VisualizationTypes } from '../visualization/constants';
import DynamicConfigForm from './DynamicConfigForm';
import PreviewHost from './PreviewHost';
import VisualizationPicker from './VisualizationPicker';
import { applyVisualizationSelection } from './draftFieldUpdates';
import {
  builderLabelSx,
  builderMutedTextSx,
  getBuilderDialogPaperProps,
  BuilderDialogThemeProvider,
} from '../builderDialogChrome';

const STEP_LABELS = [
  'Widget Details',
  'Select Visualization',
  'Configure',
  'Preview',
  'Save',
];

const STEPS = {
  DETAILS: 0,
  PICKER: 1,
  CONFIG: 2,
  PREVIEW: 3,
  SAVE: 4,
};

function FieldLabel({ children }) {
  return <Typography sx={builderLabelSx}>{children}</Typography>;
}

function draftToPreviewState(draft) {
  return applyDraftToBuilderState(
    {
      name: draft.name,
      category: draft.category,
      visualization: draft.visualization,
      selectedMetrics: draft.selectedMetrics || [],
      calculations: draft.calculations || {},
      comparison: draft.comparison,
    },
    draft
  );
}

function getSaveReview(draft, metadata, dashboardApiParams) {
  const sources = resolveFilterSources(draft);
  const location = draft.comparison?.location || {};
  const floors =
    location.floor_ids?.length > 0
      ? location.floor_ids
      : location.type === 'floor'
        ? location.selectedIds || []
        : [];
  const areas =
    location.area_ids?.length > 0
      ? location.area_ids
      : location.type === 'area'
        ? location.selectedIds || []
        : [];
  const groups = location.scoped_group_ids || [];
  const locationSummary = [
    floors.length ? `${floors.length} floor${floors.length === 1 ? '' : 's'}` : '',
    areas.length ? `${areas.length} area${areas.length === 1 ? '' : 's'}` : '',
    groups.length ? `${groups.length} group${groups.length === 1 ? '' : 's'}` : '',
  ].filter(Boolean).join(', ');

  let timeSummary;
  if (sources.time === 'dashboard') {
    timeSummary = dashboardApiParams?.startDate && dashboardApiParams?.endDate
      ? `Dashboard date filter (${dashboardApiParams.startDate} to ${dashboardApiParams.endDate})`
      : 'Dashboard date filter; Settings preview uses This Month because no dashboard date range is available';
  } else if (draft.comparison?.type === 'period') {
    timeSummary = 'Current and previous calendar month';
  } else if (
    draft.comparison?.time?.range === 'custom' ||
    isNavigatedPresetTime(draft.comparison?.time)
  ) {
    const range = draft.comparison.time.customDateRange || {};
    timeSummary = `Chart-specific date range (${range.startDate || 'start not set'} to ${range.endDate || 'end not set'})`;
  } else {
    const labels = {
      'this-day': 'This Day',
      'this-week': 'This Week',
      'this-month': 'This Month',
      'this-year': 'This Year',
    };
    timeSummary = `Chart-specific date range (${labels[draft.comparison?.time?.range] || 'not selected'})`;
  }

  let areaSummary;
  if (sources.area === 'dashboard') {
    areaSummary = dashboardApiParams?.floorIds?.length || dashboardApiParams?.areaIds?.length
      ? 'Dashboard location filters'
      : 'Dashboard location filters; Settings preview includes all locations because no dashboard selection is available';
  } else {
    areaSummary = locationSummary
      ? `Chart-specific scope (${locationSummary})`
      : draft.comparison?.type === 'location'
        ? 'Chart-specific scope (no locations selected)'
        : 'Chart-specific scope (all locations)';
  }

  const dataset = getDatasetForCategory(draft.category);
  const metrics = (draft.selectedMetrics || []).map((key) => {
    const measure = findMeasure(metadata, dataset, key);
    const name = `${measure?.name || key}${measure?.unit ? ` (${measure.unit})` : ''}`;
    const aggregation = draft.calculations?.[key]?.aggregation;
    return aggregation ? `${name} — ${aggregation}` : name;
  });

  return {
    metrics,
    timeSummary,
    areaSummary,
    visualization: draft.visualization ? get(draft.visualization).label : '—',
  };
}

export default function VisualizationBuilderV2({
  open,
  onClose,
  onSave,
  saving = false,
  baseUrlClient,
  initialPage = 'energy',
  variantSlug = 'customized',
  mode = 'create',
  initialWidget = null,
  /** Live dashboard filters for Time/Area Source = Dashboard (optional in settings). */
  dashboardApiParams = null,
}) {
  const dispatch = useDispatch();
  const areaGroups = useSelector(selectAreaGroups) || {};
  const [step, setStep] = useState(STEPS.DETAILS);
  const [draft, setDraft] = useState(() =>
    createEmptyDraft(null, {
      category: initialPage === 'space' ? 'space' : 'energy',
    })
  );
  const [metadata, setMetadata] = useState({ datasets: [] });
  const [metadataLoading, setMetadataLoading] = useState(false);
  const [metadataError, setMetadataError] = useState('');
  const [stepErrors, setStepErrors] = useState([]);
  const [stepWarnings, setStepWarnings] = useState([]);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState('');
  const [previewResult, setPreviewResult] = useState(null);
  const [hydrateError, setHydrateError] = useState('');

  const resetForm = useCallback(() => {
    setDraft(
      createEmptyDraft(null, {
        category: initialPage === 'space' ? 'space' : 'energy',
      })
    );
    setStep(STEPS.DETAILS);
    setStepErrors([]);
    setStepWarnings([]);
    setPreviewLoading(false);
    setPreviewError('');
    setPreviewResult(null);
    setMetadataError('');
    setHydrateError('');
  }, [initialPage]);

  useEffect(() => {
    if (!open) return;
    logBuilderRollout('visualization_builder_opened', {
      mode,
      visualization: initialWidget?.visualization || null,
    });
    if (mode === 'create') {
      resetForm();
    }
  }, [open, mode, initialWidget]); // eslint-disable-line react-hooks/exhaustive-deps

  // Ensure Special/User group pickers have catalog without visiting Area Groups first.
  useEffect(() => {
    if (!open) return;
    dispatch(fetchAreaGroups());
  }, [open, dispatch]);

  useEffect(() => {
    if (!open || !baseUrlClient) return undefined;
    let cancelled = false;
    setMetadataLoading(true);
    setMetadataError('');
    getDashboardMetadata(baseUrlClient)
      .then((data) => {
        if (cancelled) return;
        const meta = data || { datasets: [] };
        setMetadata(meta);
        if (mode === 'edit' && initialWidget) {
          try {
            const hydrated = hydrate(initialWidget, meta);
            setDraft({
              ...createEmptyDraft(hydrated.visualization, hydrated),
              mode: 'edit',
              widgetId: initialWidget.id ?? null,
            });
            setHydrateError('');
            setStep(STEPS.DETAILS);
            logBuilderRollout('visualization_hydrated', {
              visualization: hydrated.visualization,
              widgetId: initialWidget.id ?? null,
            });
          } catch (err) {
            const message = err?.message || 'Failed to load widget for editing';
            setHydrateError(message);
            logBuilderRollout('registry_hydrate_failed', {
              widgetId: initialWidget.id ?? null,
              error: message,
            });
          }
        }
      })
      .catch((error) => {
        if (!cancelled) setMetadataError(error?.message || 'Failed to load metadata');
      })
      .finally(() => {
        if (!cancelled) setMetadataLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, baseUrlClient, mode, initialWidget]);

  const previewState = useMemo(() => {
    let d = draft;
    if (draft.visualization === VisualizationTypes.BUBBLE) {
      d = syncDraftFromBubble(draft, metadata);
    }
    return draftToPreviewState(d);
  }, [draft, metadata]);
  const saveReview = useMemo(
    () => getSaveReview(draft, metadata, dashboardApiParams),
    [draft, metadata, dashboardApiParams]
  );

  const chartConfig = useMemo(() => {
    if (!draft.visualization || !previewResult) return {};
    try {
      const qc = buildQueryConfig(previewState, metadata);
      const base = qc
        ? buildChartConfigFromQuery(qc, draft.visualization, { bubble: draft.bubble })
        : {};
      return {
        ...base,
        ...groupSeriesChartExtras(qc, previewResult?._groupSeriesMeta),
      };
    } catch {
      return {};
    }
  }, [draft.visualization, draft.bubble, previewResult, previewState, metadata]);

  const handleClose = () => {
    resetForm();
    onClose?.();
  };

  const validateDetails = () => {
    const errors = [];
    if (!String(draft.name || '').trim()) errors.push('Graph name is required');
    if (draft.category !== 'energy' && draft.category !== 'space') {
      errors.push('Select Energy or Space Utilization');
    }
    return errors;
  };

  const validatePicker = () => {
    const errors = [];
    if (!draft.visualization) {
      errors.push('Select a visualization');
      return errors;
    }
    try {
      const def = get(draft.visualization);
      if (def.capabilities?.placeholder) {
        errors.push(`${def.label} is Coming Soon`);
      }
    } catch {
      errors.push('Unknown visualization');
    }
    return errors;
  };

  const validateConfig = () => {
    if (!draft.visualization) return ['Select a visualization'];
    let d = draft;
    if (draft.visualization === VisualizationTypes.BUBBLE) {
      d = syncDraftFromBubble(draft, metadata);
    }
    const result = validate(d.visualization, d, metadata);
    setStepWarnings(result.warnings || []);
    return result.valid ? [] : result.errors;
  };

  const runPreview = async () => {
    if (!baseUrlClient || !draft.visualization) return;

    // Floor playback preview uses frames loader inside FloorPreviewHost — no semantic query.
    if (draft.visualization === VisualizationTypes.FLOOR_PLAN_PLAYBACK) {
      setPreviewLoading(false);
      setPreviewError('');
      setPreviewResult({ columns: [], rows: [], _floorPreview: true });
      return;
    }

    setPreviewLoading(true);
    setPreviewError('');
    try {
      let previewDraft = draft;
      if (draft.visualization === VisualizationTypes.BUBBLE) {
        previewDraft = syncDraftFromBubble(draft, metadata);
        setDraft(previewDraft);
      }
      const state = draftToPreviewState(previewDraft);
      const customApiParams = buildPreviewApiParamsFromState(state);
      const payload = buildV2PreviewPayload(
        previewDraft,
        dashboardApiParams,
        customApiParams,
        metadata,
        areaGroups
      );
      const loc = previewDraft?.comparison?.location || {};
      const result = await executeGroupAwareDashboardQuery(
        baseUrlClient,
        payload,
        {
          group_scope: loc.group_scope || '',
          scoped_group_ids: loc.scoped_group_ids || [],
        },
        areaGroups
      );
      setPreviewResult(result);
    } catch (error) {
      const detail = error?.response?.data?.detail;
      setPreviewError(
        typeof detail === 'string' ? detail : error?.message || 'Preview query failed'
      );
      setPreviewResult(null);
    } finally {
      setPreviewLoading(false);
    }
  };

  const handleNext = async () => {
    let errors = [];
    if (step === STEPS.DETAILS) errors = validateDetails();
    else if (step === STEPS.PICKER) errors = validatePicker();
    else if (step === STEPS.CONFIG) errors = validateConfig();
    else if (step === STEPS.PREVIEW) errors = validateConfig();

    if (errors.length) {
      setStepErrors(errors);
      return;
    }
    setStepErrors([]);

    if (step === STEPS.CONFIG) {
      await runPreview();
    }
    setStep((s) => Math.min(s + 1, STEPS.SAVE));
  };

  const handleBack = () => {
    setStepErrors([]);
    setStep((s) => Math.max(s - 1, STEPS.DETAILS));
  };

  const handleSave = async () => {
    const detailErrors = validateDetails();
    let saveDraft = draft;
    if (draft.visualization === VisualizationTypes.BUBBLE) {
      saveDraft = syncDraftFromBubble(draft, metadata);
    }
    const configErrors = (() => {
      if (!saveDraft.visualization) return ['Select a visualization'];
      const result = validate(saveDraft.visualization, saveDraft, metadata);
      setStepWarnings(result.warnings || []);
      return result.valid ? [] : result.errors;
    })();
    const errors = [...detailErrors, ...configErrors];
    if (errors.length) {
      setStepErrors(errors);
      return;
    }
    try {
      let payload = persist(saveDraft.visualization, saveDraft, metadata);
      if (payload?._persistError) {
        throw new Error(payload._persistError);
      }

      if (mode !== 'edit') {
        if (!baseUrlClient) throw new Error('API client required to save chart');
        const dashboard = await resolveDashboardTarget(
          baseUrlClient,
          saveDraft.category,
          variantSlug
        );
        payload = {
          ...payload,
          dashboard_id: Number(dashboard.id),
          page: getPageForCategory(saveDraft.category),
        };
      } else {
        const { dashboard_id: _omit, ...rest } = payload;
        payload = rest;
      }

      logBuilderRollout('visualization_created', {
        mode,
        visualization: saveDraft.visualization,
        family: saveDraft.visualization === VisualizationTypes.FLOOR_PLAN_PLAYBACK
          ? 'floor'
          : 'chart',
      });
      await onSave?.(payload);
      resetForm();
    } catch (error) {
      const message =
        typeof error === 'string' ? error : error?.message || 'Failed to save widget';
      logBuilderRollout('visualization_save_failed', {
        visualization: saveDraft.visualization,
        error: message,
      });
      setStepErrors([message]);
    }
  };

  const renderStep = () => {
    if (metadataLoading) {
      return (
        <Typography sx={{ py: 2 }} data-testid="cg-builder-metadata-loading">
          Loading chart options…
        </Typography>
      );
    }
    if (metadataError) {
      return (
        <Typography color="error" data-testid="cg-builder-metadata-error">
          {metadataError}
        </Typography>
      );
    }
    if (hydrateError) {
      return (
        <Typography color="error" data-testid="cg-builder-hydrate-error">
          {hydrateError}
        </Typography>
      );
    }

    switch (step) {
      case STEPS.DETAILS:
        return (
          <Box data-testid="cg-builder-step-0">
            <FieldLabel>Graph name</FieldLabel>
            <TextField
              fullWidth
              size="small"
              value={draft.name || ''}
              onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
              placeholder="Energy Consumption Trend"
              sx={{ mb: 2 }}
              inputProps={{ 'data-testid': 'cg-field-name' }}
            />
            <FieldLabel>Widget Category</FieldLabel>
            <FormControl fullWidth size="small" data-testid="cg-field-category">
              <Select
                value={draft.category || 'energy'}
                disabled={mode === 'edit'}
                onChange={(e) =>
                  setDraft((d) => ({
                    ...d,
                    category: e.target.value,
                    selectedMetrics: [],
                    calculations: {},
                  }))
                }
                inputProps={{ 'data-testid': 'cg-field-category-select' }}
              >
                <MenuItem value="energy">Energy</MenuItem>
                <MenuItem value="space">Space Utilization</MenuItem>
              </Select>
            </FormControl>
            {mode === 'edit' ? (
              <Typography sx={{ fontSize: 12, mt: 1, ...builderMutedTextSx }}>
                Widget Category is fixed when editing.
              </Typography>
            ) : (
              <Typography sx={{ fontSize: 12, mt: 1, ...builderMutedTextSx }}>
                {draft.category === 'space'
                  ? 'Creates charts using occupancy and utilization data.'
                  : 'Creates charts using energy consumption and savings data.'}
              </Typography>
            )}
          </Box>
        );

      case STEPS.PICKER:
        return (
          <Box data-testid="cg-builder-step-1">
            <VisualizationPicker
              value={draft.visualization}
              onChange={(id) => {
                setDraft((prev) => applyVisualizationSelection(prev, id, metadata));
                setStepErrors([]);
              }}
            />
          </Box>
        );

      case STEPS.CONFIG:
        return (
          <Box data-testid="cg-builder-step-2">
            <DynamicConfigForm
              draft={draft}
              metadata={metadata}
              onDraftChange={(next) => {
                setDraft(next);
                setStepErrors([]);
              }}
            />
          </Box>
        );

      case STEPS.PREVIEW:
        return (
          <Box data-testid="cg-builder-step-3">
            <Typography sx={{ mb: 1, fontSize: 13, ...builderMutedTextSx }}>
              {draft.visualization === VisualizationTypes.FLOOR_PLAN_PLAYBACK
                ? 'Preview uses the same floor runtime and frames loader as the dashboard widget.'
                : 'Preview uses the same query path as the live chart. Nothing is saved until you confirm.'}
            </Typography>
            {stepWarnings.length > 0
              ? stepWarnings.map((w) => (
                  <Typography key={w} sx={{ fontSize: 12, mb: 1, ...builderMutedTextSx }}>
                    {w}
                  </Typography>
                ))
              : null}
            <PreviewHost
              visualization={draft.visualization}
              columns={previewResult?.columns}
              rows={previewResult?.rows}
              chartConfig={chartConfig}
              loading={previewLoading}
              error={previewError}
              onRefresh={runPreview}
              draft={draft}
              client={baseUrlClient}
              dashboardApiParams={dashboardApiParams}
            />
          </Box>
        );

      case STEPS.SAVE:
      default:
        return (
          <Box data-testid="cg-builder-step-4">
            <Typography sx={{ fontSize: 14, fontWeight: 600, mb: 1 }}>Ready to save</Typography>
            <Typography sx={{ fontSize: 13, mb: 0.5 }}>
              Name: {draft.name || '—'}
            </Typography>
            <Typography sx={{ fontSize: 13, mb: 0.5 }}>
              Category: {draft.category}
            </Typography>
            <Typography sx={{ fontSize: 13, mb: 2 }}>
              Visualization: {saveReview.visualization}
            </Typography>
            <Typography sx={{ fontSize: 13, fontWeight: 600, mb: 0.5 }}>
              Review chart settings
            </Typography>
            <Typography sx={{ fontSize: 12, mb: 0.5 }}>
              Metrics: {saveReview.metrics.length ? saveReview.metrics.join(', ') : 'None selected'}
            </Typography>
            <Typography sx={{ fontSize: 12, mb: 0.5 }}>
              Time: {saveReview.timeSummary}
            </Typography>
            <Typography sx={{ fontSize: 12, mb: 1 }}>
              Locations: {saveReview.areaSummary}
            </Typography>
            <Typography sx={{ fontSize: 12, ...builderMutedTextSx }}>
              Check these selections and use Back to change them before saving.
            </Typography>
          </Box>
        );
    }
  };

  if (!ENABLE_CUSTOM_DASHBOARD) {
    return null;
  }

  return (
    <BuilderDialogThemeProvider>
    <Dialog
      open={open}
      onClose={handleClose}
      maxWidth="md"
      fullWidth
      PaperProps={{
        ...getBuilderDialogPaperProps(),
        'data-testid': 'cg-builder-dialog',
      }}
      data-testid="cg-builder-dialog-root"
    >
      <DialogTitle sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 2, pr: 2 }}>
        <span>{mode === 'edit' ? 'Edit Chart' : 'Build Chart'} (New Builder)</span>
      </DialogTitle>
      <DialogContent>
        <Stepper
          activeStep={step}
          alternativeLabel
          sx={{ mb: 3 }}
          data-testid="cg-builder-stepper"
        >
          {STEP_LABELS.map((label, index) => (
            <Step key={label} data-testid={`cg-builder-stepper-step-${index}`}>
              <StepLabel>{label}</StepLabel>
            </Step>
          ))}
        </Stepper>
        {stepErrors.length > 0 ? (
          <Box sx={{ mb: 2 }} data-testid="cg-builder-validation">
            {stepErrors.map((err) => (
              <Typography
                key={err}
                color="error"
                sx={{ fontSize: 13 }}
                data-testid="cg-builder-validation-message"
              >
                {err}
              </Typography>
            ))}
          </Box>
        ) : null}
        {renderStep()}
      </DialogContent>
      <DialogActions>
        <Button onClick={handleClose} data-testid="cg-builder-cancel">
          Cancel
        </Button>
        {step > STEPS.DETAILS ? (
          <Button onClick={handleBack} data-testid="cg-builder-back">
            Back
          </Button>
        ) : null}
        {step < STEPS.SAVE ? (
          <Button
            variant="contained"
            onClick={handleNext}
            disabled={metadataLoading}
            data-testid="cg-builder-next"
          >
            Next
          </Button>
        ) : (
          <Button
            variant="contained"
            onClick={handleSave}
            disabled={saving || !String(draft.name || '').trim()}
            data-testid="cg-builder-save"
          >
            {mode === 'edit' ? 'Update Widget' : 'Save Widget'}
          </Button>
        )}
      </DialogActions>
    </Dialog>
    </BuilderDialogThemeProvider>
  );
}
