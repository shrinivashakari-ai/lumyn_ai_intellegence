/**
 * Classic Widget Builder — LEGACY / ROLLBACK only (Phase 9).
 * Production default is VisualizationBuilder via CustomWidgetBuilderGateway.
 * Do not remove; use for emergency fallback only.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Box,
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControl,
  FormControlLabel,
  MenuItem,
  Radio,
  RadioGroup,
  Select,
  Step,
  StepLabel,
  Stepper,
  TextField,
  Typography,
} from '@mui/material';
import { useDispatch, useSelector } from 'react-redux';
import DashboardDurationFilterBar from '../../variants/basic/screens/dashboard/DashboardDurationFilterBar';
import CustomGraphScopeSection from '../../variants/customized/screens/settings/widgets/CustomGraphScopeSection';
import CustomGraphScopedGroupPicker from '../../variants/customized/screens/settings/widgets/CustomGraphScopedGroupPicker';
import {
  fetchAreaGroups,
  selectAreaGroups,
} from '../../variants/customized/redux/slice/settingsslice/heatmap/groupOccupancySlice';
import DynamicChartAdapter from './DynamicChartAdapter';
import { getDashboardMetadata } from './customDashboardApi';
import { executeGroupAwareDashboardQuery } from './groupTimeSeries';
import { resolveDashboardTarget } from './customDashboardPersistenceApi';
import { ENABLE_CUSTOM_DASHBOARD } from './featureFlags';
import { recommendChart } from './chartRecommendation';
import { VisualizationTypes } from './visualization/constants';
import { getBuilderDialogPaperProps, builderMutedTextSx, builderLabelSx, BuilderDialogThemeProvider } from './builderDialogChrome';
import {
  buildPreviewApiParamsFromState,
  buildPreviewPayload,
} from './widgetBuilderPreview';
import {
  BUILDER_STEPS,
  CATEGORY_METRIC_KEYS,
  createInitialBuilderState,
  ensureCalculationsForSelectedMetrics,
  findMeasure,
  getAggregationOptions,
  getDatasetForCategory,
  getPageForCategory,
  hydrateStateFromWidget,
  buildQueryConfig,
  buildSavePayload,
  validateBuilderStep,
  getMixedUnitWarning,
} from './widgetBuilderState';
import { buildChartConfigFromQuery } from './queryWidgetModel';
import { formatBuilderPeriodLabel, shiftBuilderTimePeriod } from './timeRangeNavigation';

const STEP_LABELS = [
  'Graph Details',
  'Select Data',
  'Compare By',
  'Calculation',
  'Recommended Chart',
  'Preview & Save',
];

const CHART_OPTIONS = [
  { value: VisualizationTypes.LINE, label: 'Line chart' },
  { value: VisualizationTypes.BAR, label: 'Bar chart' },
  { value: VisualizationTypes.PIE, label: 'Pie chart' },
  { value: VisualizationTypes.KPI, label: 'KPI' },
  { value: VisualizationTypes.TABLE, label: 'Table' },
];

function FieldLabel({ children }) {
  return <Typography sx={builderLabelSx}>{children}</Typography>;
}

function metricDisplayName(metadata, category, key) {
  const measure = findMeasure(metadata, getDatasetForCategory(category), key);
  return measure?.name || key;
}

export default function CustomWidgetBuilder({
  open,
  onClose,
  onSave,
  saving = false,
  baseUrlClient,
  initialPage = 'energy',
  variantSlug = 'customized',
  mode = 'create',
  initialWidget = null,
}) {
  const dispatch = useDispatch();
  const areaGroups = useSelector(selectAreaGroups) || {};

  const [state, setState] = useState(() =>
    createInitialBuilderState({
      category: initialPage === 'space' ? 'space' : 'energy',
    })
  );
  const [metadata, setMetadata] = useState({ datasets: [] });
  const [metadataLoading, setMetadataLoading] = useState(false);
  const [metadataError, setMetadataError] = useState('');
  const [stepErrors, setStepErrors] = useState([]);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState('');
  const [previewResult, setPreviewResult] = useState(null);

  const resetForm = useCallback(() => {
    setState(
      createInitialBuilderState({
        category: initialPage === 'space' ? 'space' : 'energy',
      })
    );
    setStepErrors([]);
    setPreviewLoading(false);
    setPreviewError('');
    setPreviewResult(null);
    setMetadataError('');
  }, [initialPage]);

  useEffect(() => {
    if (!open) return;
    if (mode === 'edit' && initialWidget) {
      setState(hydrateStateFromWidget(initialWidget, metadata.datasets?.length ? metadata : null));
    } else if (mode === 'create') {
      resetForm();
    }
  }, [open, mode, initialWidget]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (open) dispatch(fetchAreaGroups());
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
          setState(hydrateStateFromWidget(initialWidget, meta));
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

  const queryConfig = useMemo(
    () => buildQueryConfig(state, metadata),
    [state, metadata]
  );

  const chartConfig = useMemo(() => {
    if (!queryConfig) return {};
    return buildChartConfigFromQuery(queryConfig, state.visualization);
  }, [queryConfig, state.visualization]);

  const chartAdvice = useMemo(() => recommendChart(state), [state]);
  const mixedUnitWarning = useMemo(
    () => getMixedUnitWarning(state, metadata),
    [state, metadata]
  );

  const availableMetricKeys = CATEGORY_METRIC_KEYS[state.category] || [];

  const updateState = (patch) => {
    setState((prev) => ({ ...prev, ...patch }));
    setStepErrors([]);
  };

  const handleClose = () => {
    resetForm();
    onClose?.();
  };

  const canAdvance = () => {
    const result = validateBuilderStep(state, state.step, metadata);
    return result.valid;
  };

  const handleNext = async () => {
    const result = validateBuilderStep(state, state.step, metadata);
    if (!result.valid) {
      setStepErrors(result.errors);
      return;
    }
    setStepErrors([]);

    // Entering chart step: apply recommendation default if current viz disabled
    if (state.step === 3) {
      const advice = recommendChart(state);
      if (!advice.allowed.includes(state.visualization)) {
        updateState({ visualization: advice.defaultSelection });
      }
    }

    if (state.step === BUILDER_STEPS.length - 2) {
      await runPreview();
    }
    setState((prev) => ({
      ...prev,
      step: Math.min(prev.step + 1, BUILDER_STEPS.length - 1),
    }));
  };

  const handleBack = () => {
    setStepErrors([]);
    setState((prev) => ({ ...prev, step: Math.max(prev.step - 1, 0) }));
  };

  const runPreview = async () => {
    if (!baseUrlClient) return;
    setPreviewLoading(true);
    setPreviewError('');
    try {
      const apiParams = buildPreviewApiParamsFromState(state);
      const payload = buildPreviewPayload(state, apiParams, metadata, areaGroups);
      const loc = state.comparison?.location || {};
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

  const handleSave = async () => {
    const result = validateBuilderStep(state, 5, metadata);
    if (!result.valid) {
      setStepErrors(result.errors);
      return;
    }
    try {
      let payload = buildSavePayload(state, metadata);

      // Create: auto-resolve Energy/Space target. Edit: never change target dashboard.
      if (mode !== 'edit' && state.mode !== 'edit') {
        if (!baseUrlClient) {
          throw new Error('API client required to save chart');
        }
        const dashboard = await resolveDashboardTarget(
          baseUrlClient,
          state.category,
          variantSlug
        );
        payload = {
          ...payload,
          dashboard_id: Number(dashboard.id),
          page: getPageForCategory(state.category),
        };
      } else {
        const { dashboard_id: _omit, ...rest } = payload;
        payload = rest;
      }

      await onSave?.(payload);
      resetForm();
    } catch (error) {
      const message =
        typeof error === 'string'
          ? error
          : error?.message || 'Failed to save widget';
      setStepErrors([message]);
    }
  };

  const toggleMetric = (key) => {
    setState((prev) => {
      const selected = new Set(prev.selectedMetrics || []);
      if (selected.has(key)) selected.delete(key);
      else selected.add(key);
      const next = {
        ...prev,
        selectedMetrics: [...selected],
      };
      return ensureCalculationsForSelectedMetrics(next, metadata);
    });
  };

  const renderStep = () => {
    if (metadataLoading) {
      return <Typography sx={{ py: 2 }}>Loading chart options…</Typography>;
    }
    if (metadataError) {
      return <Typography color="error">{metadataError}</Typography>;
    }
    if (state.hydrateError) {
      return <Typography color="error">{state.hydrateError}</Typography>;
    }

    switch (state.step) {
      case 0:
        return (
          <Box>
            <FieldLabel>Graph name</FieldLabel>
            <TextField
              fullWidth
              size="small"
              value={state.name}
              onChange={(e) => updateState({ name: e.target.value })}
              placeholder="Energy Consumption Trend"
              sx={{ mb: 2 }}
            />
            <FieldLabel>Widget Category</FieldLabel>
            <FormControl fullWidth size="small">
              <Select
                value={state.category}
                disabled={mode === 'edit' || state.mode === 'edit'}
                onChange={(e) => {
                  const category = e.target.value;
                  setState((prev) =>
                    ensureCalculationsForSelectedMetrics(
                      {
                        ...prev,
                        category,
                        selectedMetrics: [],
                        calculations: {},
                        targetDashboardId: '',
                      },
                      metadata
                    )
                  );
                }}
              >
                <MenuItem value="energy">Energy</MenuItem>
                <MenuItem value="space">Space Utilization</MenuItem>
              </Select>
            </FormControl>
            {(mode === 'edit' || state.mode === 'edit') ? (
              <Typography sx={{ fontSize: 12, mt: 1, ...builderMutedTextSx }}>
                Widget Category is fixed when editing.
              </Typography>
            ) : (
              <Typography sx={{ fontSize: 12, mt: 1, ...builderMutedTextSx }}>
                {state.category === 'space'
                  ? 'Creates charts using occupancy and utilization data.'
                  : 'Creates charts using energy consumption and savings data.'}
              </Typography>
            )}
          </Box>
        );

      case 1:
        return (
          <Box>
            <FieldLabel>Select data</FieldLabel>
            <Typography sx={{ fontSize: 12, mb: 1, ...builderMutedTextSx }}>
              Choose one or more metrics.
            </Typography>
            {availableMetricKeys.map((key) => {
              const measure = findMeasure(
                metadata,
                getDatasetForCategory(state.category),
                key
              );
              if (!measure) return null;
              return (
                <FormControlLabel
                  key={key}
                  control={
                    <Checkbox
                      checked={(state.selectedMetrics || []).includes(key)}
                      onChange={() => toggleMetric(key)}
                    />
                  }
                  label={`${measure.name || key}${measure.unit ? ` (${measure.unit})` : ''}`}
                />
              );
            })}
          </Box>
        );

      case 2:
        return (
          <Box>
            <FieldLabel>Compare by</FieldLabel>
            <RadioGroup
              value={state.comparison.type}
              onChange={(e) =>
                setState((prev) => ({
                  ...prev,
                  comparison: {
                    ...prev.comparison,
                    type: e.target.value,
                    ...(e.target.value === 'period'
                      ? {
                          time: {
                            ...prev.comparison.time,
                            range: 'this-month',
                            customDateRange: { startDate: '', endDate: '' },
                          },
                        }
                      : {}),
                  },
                }))
              }
              sx={{ mb: 2 }}
            >
              <FormControlLabel value="time" control={<Radio />} label="Trend Over Time" />
              <FormControlLabel
                value="location"
                control={<Radio />}
                label="Compare Locations"
              />
              <FormControlLabel
                value="period"
                control={<Radio />}
                label="Month over Month"
              />
            </RadioGroup>

            {state.comparison.type === 'period' ? (
              <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>
                Shows current and previous calendar-month values side by side.
              </Typography>
            ) : state.comparison.type === 'time' ? (
              <Box>
                <FieldLabel>Time range</FieldLabel>
                <Box sx={{ mb: 2, maxWidth: 420 }}>
                  <DashboardDurationFilterBar
                    selectedDuration={state.comparison.time.range}
                    onDurationChange={(e) =>
                      setState((prev) => ({
                        ...prev,
                        comparison: {
                          ...prev.comparison,
                          time: {
                            ...prev.comparison.time,
                            range: e.target.value,
                            navigationUnit: null,
                            ...(e.target.value === 'custom'
                              ? {}
                              : { customDateRange: { startDate: '', endDate: '' } }),
                          },
                        },
                      }))
                    }
                    customDateRange={state.comparison.time.customDateRange}
                    onCustomStartDateChange={(value) =>
                      setState((prev) => ({
                        ...prev,
                        comparison: {
                          ...prev.comparison,
                          time: {
                            ...prev.comparison.time,
                            navigationUnit: null,
                            customDateRange: {
                              ...prev.comparison.time.customDateRange,
                              startDate: value,
                            },
                          },
                        },
                      }))
                    }
                    onCustomEndDateChange={(value) =>
                      setState((prev) => ({
                        ...prev,
                        comparison: {
                          ...prev.comparison,
                          time: {
                            ...prev.comparison.time,
                            navigationUnit: null,
                            customDateRange: {
                              ...prev.comparison.time.customDateRange,
                              endDate: value,
                            },
                          },
                        },
                      }))
                    }
                    periodLabel={formatBuilderPeriodLabel(state.comparison.time)}
                    onPrevious={() =>
                      setState((prev) => ({
                        ...prev,
                        comparison: {
                          ...prev.comparison,
                          time: shiftBuilderTimePeriod(prev.comparison.time, -1),
                        },
                      }))
                    }
                    onNext={() =>
                      setState((prev) => ({
                        ...prev,
                        comparison: {
                          ...prev.comparison,
                          time: shiftBuilderTimePeriod(prev.comparison.time, 1),
                        },
                      }))
                    }
                  />
                </Box>
              </Box>
            ) : (
              <Box>
                <FieldLabel>Location type</FieldLabel>
                <FormControl fullWidth size="small" sx={{ mb: 2 }}>
                  <Select
                    value={state.comparison.location.type}
                    onChange={(e) => {
                      const type = e.target.value;
                      const group_scope =
                        type === 'special_group'
                          ? 'special_only'
                          : type === 'user_group'
                            ? 'user_only'
                            : '';
                      setState((prev) =>
                        ensureCalculationsForSelectedMetrics(
                          {
                            ...prev,
                            comparison: {
                              ...prev.comparison,
                              location: {
                                ...prev.comparison.location,
                                type,
                                group_scope,
                                scoped_group_ids: [],
                              },
                            },
                          },
                          metadata
                        )
                      );
                    }}
                  >
                    <MenuItem value="floor">Floors</MenuItem>
                    <MenuItem value="area">Areas</MenuItem>
                    <MenuItem value="special_group">Special Groups</MenuItem>
                    <MenuItem value="user_group">User Groups</MenuItem>
                  </Select>
                </FormControl>

                {state.comparison.location.type === 'floor' ||
                state.comparison.location.type === 'area' ? (
                  <CustomGraphScopeSection
                    mode={state.comparison.location.scopeMode || 'custom'}
                    onModeChange={(m) =>
                      setState((prev) => ({
                        ...prev,
                        comparison: {
                          ...prev.comparison,
                          location: {
                            ...prev.comparison.location,
                            scopeMode: m,
                          },
                        },
                      }))
                    }
                    draft={{
                      floor_ids: state.comparison.location.floor_ids || [],
                      area_ids: state.comparison.location.area_ids || [],
                    }}
                    onDraftChange={(draft) =>
                      setState((prev) => ({
                        ...prev,
                        comparison: {
                          ...prev.comparison,
                          location: {
                            ...prev.comparison.location,
                            floor_ids: draft.floor_ids || [],
                            area_ids: draft.area_ids || [],
                            selectedIds:
                              prev.comparison.location.type === 'area'
                                ? draft.area_ids || []
                                : draft.floor_ids || [],
                            scopeMode: 'custom',
                          },
                        },
                      }))
                    }
                  />
                ) : (
                  <CustomGraphScopedGroupPicker
                    groupScope={state.comparison.location.group_scope}
                    value={state.comparison.location.scoped_group_ids || []}
                    onChange={(ids) =>
                      setState((prev) => ({
                        ...prev,
                        comparison: {
                          ...prev.comparison,
                          location: {
                            ...prev.comparison.location,
                            scoped_group_ids: ids,
                            selectedIds: ids,
                            scopeMode: 'custom',
                          },
                        },
                      }))
                    }
                  />
                )}
              </Box>
            )}
          </Box>
        );

      case 3:
        return (
          <Box>
            <FieldLabel>Calculation</FieldLabel>
            <Typography sx={{ fontSize: 12, mb: 2, ...builderMutedTextSx }}>
              Choose how each metric is calculated.
            </Typography>
            {(state.selectedMetrics || []).map((key) => {
              const options = getAggregationOptions(
                metadata,
                getDatasetForCategory(state.category),
                key,
                metricDisplayName(metadata, state.category, key),
                { draft: state }
              );
              const current = state.calculations?.[key]?.aggregation || options[0]?.value || '';
              return (
                <Box key={key} sx={{ mb: 2 }}>
                  <Typography sx={{ fontSize: 13, fontWeight: 600, mb: 0.5 }}>
                    {metricDisplayName(metadata, state.category, key)}
                  </Typography>
                  <RadioGroup
                    value={current}
                    onChange={(e) =>
                      setState((prev) => ({
                        ...prev,
                        calculations: {
                          ...prev.calculations,
                          [key]: { aggregation: e.target.value },
                        },
                      }))
                    }
                  >
                    {options.map((opt) => (
                      <FormControlLabel
                        key={opt.value}
                        value={opt.value}
                        control={<Radio disabled={opt.locked && options.length === 1} />}
                        label={opt.label}
                      />
                    ))}
                  </RadioGroup>
                </Box>
              );
            })}
          </Box>
        );

      case 4:
        return (
          <Box>
            <FieldLabel>Chart Type</FieldLabel>
            <Typography sx={{ fontSize: 12, mb: 1, ...builderMutedTextSx }}>
              Suggested: {chartAdvice.defaultSelection}
            </Typography>
            {mixedUnitWarning ? (
              <Typography
                sx={{
                  fontSize: 12,
                  mb: 1.5,
                  p: 1.25,
                  borderRadius: 1,
                  bgcolor: 'rgba(255, 152, 0, 0.12)',
                  border: '1px solid rgba(255, 152, 0, 0.35)',
                  color: 'text.primary',
                }}
              >
                {mixedUnitWarning}
              </Typography>
            ) : null}
            <FormControl fullWidth size="small" sx={{ mb: 2 }}>
              <Select
                value={state.visualization}
                onChange={(e) => updateState({ visualization: e.target.value })}
              >
                {CHART_OPTIONS.map((option) => {
                  const disabled = !chartAdvice.allowed.includes(option.value);
                  const reason = chartAdvice.disabled.find((d) => d.id === option.value)?.reason;
                  return (
                    <MenuItem key={option.value} value={option.value} disabled={disabled}>
                      {option.label}
                      {disabled && reason ? ` — ${reason}` : ''}
                    </MenuItem>
                  );
                })}
              </Select>
            </FormControl>
            {chartAdvice.disabled.length > 0 ? (
              <Box sx={{ mt: 1 }}>
                {chartAdvice.disabled.map((d) => (
                  <Typography key={d.id} sx={{ fontSize: 12, ...builderMutedTextSx }}>
                    {d.id}: {d.reason}
                  </Typography>
                ))}
              </Box>
            ) : null}
          </Box>
        );

      case 5:
      default:
        return (
          <Box>
            <Typography sx={{ mb: 1, fontSize: 13, ...builderMutedTextSx }}>
              Preview uses the same query path as the live chart. Nothing is saved until you confirm.
            </Typography>
            {queryConfig ? (
              <Box
                component="pre"
                sx={{
                  fontSize: 11,
                  p: 1,
                  mb: 2,
                  bgcolor: 'rgba(0,0,0,0.04)',
                  borderRadius: 1,
                  overflow: 'auto',
                  maxHeight: 120,
                }}
              >
                {JSON.stringify(queryConfig, null, 2)}
              </Box>
            ) : null}
            {previewLoading ? <Typography sx={{ py: 2 }}>Running preview query…</Typography> : null}
            {previewError ? (
              <Typography color="error" sx={{ py: 1 }}>
                {previewError}
              </Typography>
            ) : null}
            {previewResult ? (
              <DynamicChartAdapter
                visualization={state.visualization}
                columns={previewResult.columns}
                rows={previewResult.rows}
                chartConfig={chartConfig}
                height={320}
                chartSurface="light"
              />
            ) : null}
            <Button size="small" sx={{ mt: 1 }} onClick={runPreview} disabled={previewLoading}>
              Refresh preview
            </Button>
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
      PaperProps={getBuilderDialogPaperProps()}
    >
      <DialogTitle>
        {mode === 'edit' ? 'Edit Chart' : 'Build Chart'}
      </DialogTitle>
      <DialogContent>
        <Stepper activeStep={state.step} alternativeLabel sx={{ mb: 3 }}>
          {STEP_LABELS.map((label) => (
            <Step key={label}>
              <StepLabel>{label}</StepLabel>
            </Step>
          ))}
        </Stepper>
        {stepErrors.length > 0 ? (
          <Box sx={{ mb: 2 }}>
            {stepErrors.map((err) => (
              <Typography key={err} color="error" sx={{ fontSize: 13 }}>
                {err}
              </Typography>
            ))}
          </Box>
        ) : null}
        {renderStep()}
      </DialogContent>
      <DialogActions>
        <Button onClick={handleClose}>Cancel</Button>
        {state.step > 0 ? <Button onClick={handleBack}>Back</Button> : null}
        {state.step < BUILDER_STEPS.length - 1 ? (
          <Button variant="contained" onClick={handleNext} disabled={metadataLoading}>
            Next
          </Button>
        ) : (
          <Button
            variant="contained"
            onClick={handleSave}
            disabled={saving || !state.name.trim() || !queryConfig}
          >
            {mode === 'edit' ? 'Update Widget' : 'Save Widget'}
          </Button>
        )}
      </DialogActions>
    </Dialog>
    </BuilderDialogThemeProvider>
  );
}
