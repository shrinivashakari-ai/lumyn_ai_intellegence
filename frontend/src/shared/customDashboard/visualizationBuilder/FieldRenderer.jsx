/**
 * Generic field renderers for Visualization Builder V2.
 * Builder shell only mounts <FieldRenderer field={...} />.
 */

import React from 'react';
import {
  Box,
  Checkbox,
  FormControl,
  FormControlLabel,
  MenuItem,
  Radio,
  RadioGroup,
  Select,
  Switch,
  TextField,
  Typography,
} from '@mui/material';
import DashboardDurationFilterBar from '../../../variants/basic/screens/dashboard/DashboardDurationFilterBar';
import CustomGraphScopeSection from '../../../variants/customized/screens/settings/widgets/CustomGraphScopeSection';
import CustomGraphScopedGroupPicker from '../../../variants/customized/screens/settings/widgets/CustomGraphScopedGroupPicker';
import {
  CATEGORY_METRIC_KEYS,
  findMeasure,
  getAggregationOptions,
  getDatasetForCategory,
} from '../visualization/builder/metadata';
import { BuilderFieldIds } from '../visualization/builder/fields/fieldIds';
import {
  PLAYBACK_INTERVAL_OPTIONS,
  PLAYBACK_SPEED_OPTIONS,
  PlaybackTypes,
} from '../floorPlan/playback/constants';
import { isDashboardArea } from '../visualization/filterSources';
import { getRankingSupport } from '../visualization/rankingCapabilities';
import { formatBuilderPeriodLabel, shiftBuilderTimePeriod } from '../timeRangeNavigation';
import { useDispatch, useSelector } from 'react-redux';
import { fetchFloors, selectFloors, selectFloorLoading } from '../../../variants/customized/redux/slice/floor/floorSlice';
import {
  BUILDER_INK,
  BUILDER_INK_MUTED,
  builderLabelSx,
} from '../builderDialogChrome';

function FieldLabel({ children }) {
  return <Typography sx={builderLabelSx}>{children}</Typography>;
}

function MetricSelector({ field, draft, metadata, onChange }) {
  const bubbleKeys = [
    BuilderFieldIds.BUBBLE_X,
    BuilderFieldIds.BUBBLE_Y,
    BuilderFieldIds.BUBBLE_SIZE,
  ];
  const isBubbleMetric = bubbleKeys.includes(field.id);
  const allowEmpty = field.id === BuilderFieldIds.BUBBLE_SIZE || field.props?.allowEmpty;
  const multiple = field.props?.multiple !== false && field.id === BuilderFieldIds.METRICS;
  const keys = CATEGORY_METRIC_KEYS[draft.category] || [];
  const selected = draft.selectedMetrics || [];
  const dataset = getDatasetForCategory(draft.category);
  const bubbleValue = isBubbleMetric ? draft.bubble?.[field.id] || '' : null;

  if (!multiple) {
    const value = isBubbleMetric ? bubbleValue || '' : selected[0] || '';
    return (
      <Box sx={{ mb: 2 }}>
        <FieldLabel>{field.label}</FieldLabel>
        <FormControl fullWidth size="small">
          <Select
            value={value}
            displayEmpty
            onChange={(e) => onChange(e.target.value || null)}
          >
            <MenuItem value="">
              <em>{allowEmpty ? 'None (optional)' : 'Select metric'}</em>
            </MenuItem>
            {keys.map((key) => {
              const measure = findMeasure(metadata, dataset, key);
              if (!measure) return null;
              return (
                <MenuItem key={key} value={key}>
                  {measure.name || key}
                  {measure.unit ? ` (${measure.unit})` : ''}
                </MenuItem>
              );
            })}
          </Select>
        </FormControl>
      </Box>
    );
  }

  return (
    <Box sx={{ mb: 2 }}>
      <FieldLabel>{field.label}</FieldLabel>
      <Typography sx={{ fontSize: 12, mb: 1, color: BUILDER_INK_MUTED }}>
        Choose one or more metrics.
      </Typography>
      {keys.map((key) => {
        const measure = findMeasure(metadata, dataset, key);
        if (!measure) return null;
        return (
          <FormControlLabel
            key={key}
            control={
              <Checkbox
                checked={selected.includes(key)}
                onChange={() => {
                  const set = new Set(selected);
                  if (set.has(key)) set.delete(key);
                  else set.add(key);
                  onChange([...set]);
                }}
              />
            }
            label={`${measure.name || key}${measure.unit ? ` (${measure.unit})` : ''}`}
          />
        );
      })}
    </Box>
  );
}

function AggregationSelector({ field, draft, metadata, onChange }) {
  const dataset = getDatasetForCategory(draft.category);
  const metrics = draft.selectedMetrics || [];
  const aggOpts = { draft };

  return (
    <Box sx={{ mb: 2 }}>
      <FieldLabel>{field.label}</FieldLabel>
      <Typography sx={{ fontSize: 12, mb: 1, color: BUILDER_INK_MUTED }}>
        Choose how each metric is calculated.
      </Typography>
      {metrics.map((key) => {
        const measure = findMeasure(metadata, dataset, key);
        const displayName = measure?.name || key;
        const options = getAggregationOptions(
          metadata,
          dataset,
          key,
          displayName,
          aggOpts
        );
        const current = draft.calculations?.[key]?.aggregation || options[0]?.value || '';
        return (
          <Box key={key} sx={{ mb: 2 }}>
            <Typography sx={{ fontSize: 13, fontWeight: 600, mb: 0.5 }}>{displayName}</Typography>
            <RadioGroup
              value={current}
              onChange={(e) =>
                onChange({
                  ...(draft.calculations || {}),
                  [key]: { aggregation: e.target.value },
                })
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
}

function TimeSelector({ field, draft, onChange }) {
  if (draft.comparison?.type === 'period') {
    return (
      <Box sx={{ mb: 2 }}>
        <FieldLabel>{field.label}</FieldLabel>
        <Typography sx={{ fontSize: 12, color: BUILDER_INK_MUTED }}>
          Compares the current calendar month with the previous month.
        </Typography>
      </Box>
    );
  }
  const time = draft.comparison?.time || {
    range: 'this-month',
    customDateRange: { startDate: '', endDate: '' },
  };
  const updateTime = (patch) => onChange({ ...time, ...patch });
  return (
    <Box sx={{ mb: 2 }}>
      <FieldLabel>{field.label}</FieldLabel>
      <Box sx={{ maxWidth: 420 }}>
        <DashboardDurationFilterBar
          selectedDuration={time.range}
          onDurationChange={(e) => {
            const range = e.target.value;
            updateTime({
              range,
              navigationUnit: null,
              ...(range === 'custom'
                ? {}
                : { customDateRange: { startDate: '', endDate: '' } }),
            });
          }}
          customDateRange={time.customDateRange || { startDate: '', endDate: '' }}
          onCustomStartDateChange={(value) =>
            updateTime({
              navigationUnit: null,
              customDateRange: {
                ...(time.customDateRange || {}),
                startDate: value,
              },
            })
          }
          onCustomEndDateChange={(value) =>
            updateTime({
              navigationUnit: null,
              customDateRange: {
                ...(time.customDateRange || {}),
                endDate: value,
              },
            })
          }
          periodLabel={formatBuilderPeriodLabel(time)}
          onPrevious={() => updateTime(shiftBuilderTimePeriod(time, -1))}
          onNext={() => updateTime(shiftBuilderTimePeriod(time, 1))}
        />
      </Box>
    </Box>
  );
}

function XAxisSelector({ field, draft, onChange }) {
  const locked = isDashboardArea(draft);
  return (
    <Box sx={{ mb: 2 }}>
      <FieldLabel>{field.label}</FieldLabel>
      <RadioGroup
        value={draft.comparison?.type || 'time'}
        onChange={(e) => onChange(e.target.value)}
      >
        <FormControlLabel
          value="time"
          control={<Radio />}
          label="Trend Over Time"
          disabled={locked}
        />
        <FormControlLabel
          value="location"
          control={<Radio />}
          label="Compare Locations"
          disabled={locked}
        />
        <FormControlLabel
          value="period"
          control={<Radio />}
          label="Month over Month"
          disabled={locked}
        />
      </RadioGroup>
      {draft.comparison?.type === 'period' ? (
        <Typography sx={{ fontSize: 12, mt: 0.5, color: BUILDER_INK_MUTED }}>
          Shows current and previous calendar-month values side by side.
        </Typography>
      ) : null}
      {locked ? (
        <Typography sx={{ fontSize: 12, mt: 0.5, color: BUILDER_INK_MUTED }}>
          Compare along is locked while Area Source uses the dashboard filter.
        </Typography>
      ) : null}
    </Box>
  );
}

function SliceBySelector({ field, draft, onChange }) {
  const type = draft.comparison?.location?.type || 'floor';
  return (
    <Box sx={{ mb: 2 }}>
      <FieldLabel>{field.label}</FieldLabel>
      <FormControl fullWidth size="small">
        <Select value={type} onChange={(e) => onChange(e.target.value)}>
          <MenuItem value="floor">Floors</MenuItem>
          <MenuItem value="area">Areas</MenuItem>
          <MenuItem value="special_group">Special Groups</MenuItem>
          <MenuItem value="user_group">User Groups</MenuItem>
        </Select>
      </FormControl>
    </Box>
  );
}

function BubbleCategorySelector({ field, draft, onChange }) {
  const value = draft.bubble?.[BuilderFieldIds.BUBBLE_CATEGORY] || 'floor';
  return (
    <Box sx={{ mb: 2 }}>
      <FieldLabel>{field.label || 'Category (Color By)'}</FieldLabel>
      <FormControl fullWidth size="small">
        <Select value={value} onChange={(e) => onChange(e.target.value)}>
          <MenuItem value="floor">Floor</MenuItem>
          <MenuItem value="area">Area</MenuItem>
          <MenuItem value="time">Time</MenuItem>
        </Select>
      </FormControl>
    </Box>
  );
}

function FloorSelector({ field, draft, onChange }) {
  const loc = draft.comparison?.location || {};
  const required = draft.comparison?.type === 'location';
  const hasScope =
    (loc.floor_ids || []).length > 0 ||
    (loc.area_ids || []).length > 0 ||
    (loc.selectedIds || []).length > 0;
  const mode = required || hasScope || loc.scopeMode === 'custom' ? 'custom' : 'inherit';
  return (
    <Box sx={{ mb: 2 }}>
      <FieldLabel>{field.label}</FieldLabel>
      <CustomGraphScopeSection
        mode={mode}
        showModeToggle={!required}
        modeToggleLabel="Limit this chart to selected floors (optional)"
        selectionPrompt={required ? 'Choose one or more floors to compare.' : null}
        emptySelectionText={
          required
            ? 'No floors selected yet. Choose at least one to compare.'
            : 'No floors selected; all floors are included. Dashboard filters are not used.'
        }
        inheritDescription="No floor restriction is set, so all floors are included. Dashboard floor filters are not applied to this chart-specific selection."
        onModeChange={(m) =>
          onChange({
            floor_ids: loc.floor_ids || [],
            area_ids: loc.area_ids || [],
            scopeMode: m,
          })
        }
        draft={{
          floor_ids: loc.floor_ids || [],
          area_ids: [],
        }}
        onDraftChange={(next) =>
          onChange({
            floor_ids: next.floor_ids || [],
            area_ids: loc.area_ids || [],
            scopeMode: 'custom',
          })
        }
      />
    </Box>
  );
}

function AreaSelector({ field, draft, onChange }) {
  const loc = draft.comparison?.location || {};
  const required = draft.comparison?.type === 'location';
  const hasScope =
    (loc.floor_ids || []).length > 0 ||
    (loc.area_ids || []).length > 0 ||
    (loc.selectedIds || []).length > 0;
  const mode = required || hasScope || loc.scopeMode === 'custom' ? 'custom' : 'inherit';
  return (
    <Box sx={{ mb: 2 }}>
      <FieldLabel>{field.label}</FieldLabel>
      <CustomGraphScopeSection
        mode={mode}
        showModeToggle={!required}
        modeToggleLabel="Limit this chart to selected floors or areas (optional)"
        selectionPrompt={required ? 'Choose one or more floors or areas to compare.' : null}
        emptySelectionText={
          required
            ? 'No locations selected yet. Choose at least one to compare.'
            : 'No locations selected; all locations are included. Dashboard filters are not used.'
        }
        inheritDescription="No location restriction is set, so all locations are included. Dashboard area filters are not applied to this chart-specific selection."
        onModeChange={(m) =>
          onChange({
            floor_ids: loc.floor_ids || [],
            area_ids: loc.area_ids || [],
            scopeMode: m,
          })
        }
        draft={{
          floor_ids: [],
          area_ids: loc.area_ids || [],
        }}
        onDraftChange={(next) =>
          onChange({
            floor_ids: loc.floor_ids || [],
            area_ids: next.area_ids || [],
            scopeMode: 'custom',
          })
        }
      />
    </Box>
  );
}

function GroupSelector({ field, draft, onChange }) {
  const loc = draft.comparison?.location || {};
  return (
    <Box sx={{ mb: 2 }}>
      <FieldLabel>{field.label}</FieldLabel>
      <CustomGraphScopedGroupPicker
        groupScope={loc.group_scope}
        value={loc.scoped_group_ids || []}
        onChange={(ids) =>
          onChange({
            type: loc.type,
            group_scope: loc.group_scope,
            scoped_group_ids: ids,
            scopeMode: 'custom',
          })
        }
      />
    </Box>
  );
}

function DimensionSelector(props) {
  if (props.field?.id === BuilderFieldIds.BUBBLE_CATEGORY) {
    return <BubbleCategorySelector {...props} />;
  }
  return <SliceBySelector {...props} />;
}

function YAxisSelector({ field, draft, metadata, onChange }) {
  return (
    <MetricSelector
      field={{ ...field, id: BuilderFieldIds.METRICS, props: { multiple: true } }}
      draft={draft}
      metadata={metadata}
      onChange={onChange}
    />
  );
}

function FilterSourceSelector({ field, draft, onChange }) {
  const sourceKey = field.props?.sourceKey === 'area' ? 'area' : 'time';
  const sources = draft.filterSources || {
    time: draft.timeSource || 'custom',
    area: draft.areaSource || 'custom',
  };
  const value = sources[sourceKey] || 'custom';
  const label = sourceKey === 'area' ? 'Area Source' : 'Time Source';
  const locationType = draft.comparison?.location?.type;
  const customDescription =
    sourceKey === 'time'
      ? draft.comparison?.type === 'period'
        ? 'Uses the current and previous calendar months.'
        : 'Uses the date range selected in this chart.'
      : draft.comparison?.type === 'location'
        ? `Uses the chart-specific ${locationType === 'area' ? 'area' : locationType === 'floor' ? 'floor' : 'group'} selection below. Select at least one to compare; dashboard area filters are not used.`
        : 'Uses the optional location scope below. With no scope selected, all locations are included; dashboard area filters are not used.';
  const dashboardDescription =
    sourceKey === 'time'
      ? 'Follows the live dashboard date range. In Settings preview, This Month is used because no dashboard date range is available.'
      : 'Follows the live dashboard location filters. In Settings preview, all locations are included because no dashboard selection is available.';

  return (
    <Box sx={{ mb: 2 }}>
      <FieldLabel>{field.label || label}</FieldLabel>
      <RadioGroup value={value} onChange={(e) => onChange(e.target.value)}>
        <FormControlLabel value="dashboard" control={<Radio />} label="Follow dashboard filters" />
        <FormControlLabel value="custom" control={<Radio />} label="Use chart-specific settings" />
      </RadioGroup>
      <Typography
        sx={{
          fontSize: 12,
          mt: 0.5,
          p: 1,
          borderRadius: 1,
          bgcolor: 'rgba(28,35,48,0.06)',
          color: BUILDER_INK,
        }}
      >
        {value === 'dashboard' ? dashboardDescription : customDescription}
      </Typography>
    </Box>
  );
}

function RankingEnabledToggle({ field, draft, onChange }) {
  const enabled = Boolean(draft.ranking?.enabled);
  return (
    <Box sx={{ mb: 2 }}>
      <FormControlLabel
        control={
          <Switch
            checked={enabled}
            onChange={(e) => onChange(e.target.checked)}
            color="primary"
          />
        }
        label={
          <Typography sx={builderLabelSx} component="span">
            {field.label || 'Ranking Enabled'}
          </Typography>
        }
      />
      {field.description ? (
        <Typography sx={{ fontSize: 12, color: BUILDER_INK_MUTED, ml: 6 }}>
          {field.description}
        </Typography>
      ) : null}
    </Box>
  );
}

function RankingDirectionSelector({ field, draft, onChange }) {
  const value = draft.ranking?.direction === 'asc' ? 'asc' : 'desc';
  const topNOnly = getRankingSupport(draft.visualization).rankingModes.includes('top_n_only');
  return (
    <Box sx={{ mb: 2 }}>
      <FieldLabel>{field.label || 'Ranking Direction'}</FieldLabel>
      <FormControl fullWidth size="small">
        <Select value={value} onChange={(e) => onChange(e.target.value)}>
          <MenuItem value="desc">Highest First</MenuItem>
          {!topNOnly ? <MenuItem value="asc">Lowest First</MenuItem> : null}
        </Select>
      </FormControl>
    </Box>
  );
}

function RankingLimitInput({ field, draft, onChange }) {
  const limit = draft.ranking?.limit;
  const display = limit == null ? '' : String(limit);
  return (
    <Box sx={{ mb: 2 }}>
      <FieldLabel>{field.label || 'Ranking Limit'}</FieldLabel>
      <TextField
        fullWidth
        size="small"
        type="number"
        inputProps={{ min: 1, step: 1 }}
        value={display}
        placeholder="All"
        onChange={(e) => onChange(e.target.value)}
        helperText={field.description || 'Empty = All'}
      />
    </Box>
  );
}

function RankingMetricSelector({ field, draft, metadata, onChange }) {
  const keys = draft.selectedMetrics || [];
  const dataset = getDatasetForCategory(draft.category);
  const value = draft.ranking?.metric_key || '';
  return (
    <Box sx={{ mb: 2 }}>
      <FieldLabel>{field.label || 'Ranking Metric'}</FieldLabel>
      <FormControl fullWidth size="small">
        <Select
          value={value}
          displayEmpty
          onChange={(e) => onChange(e.target.value || null)}
        >
          <MenuItem value="">
            <em>Select metric</em>
          </MenuItem>
          {keys.map((key) => {
            const measure = findMeasure(metadata, dataset, key);
            return (
              <MenuItem key={key} value={key}>
                {measure?.name || key}
                {measure?.unit ? ` (${measure.unit})` : ''}
              </MenuItem>
            );
          })}
        </Select>
      </FormControl>
    </Box>
  );
}

function PlaybackFloorSelector({ field, draft, onChange }) {
  const dispatch = useDispatch();
  const floors = useSelector(selectFloors) || [];
  const floorsLoadStatus = useSelector(selectFloorLoading);
  const value = draft.playback?.floorId ?? draft.floorId ?? '';

  React.useEffect(() => {
    dispatch(fetchFloors());
  }, [dispatch]);

  return (
    <Box sx={{ mb: 2 }}>
      <FieldLabel>{field.label || 'Floor'}</FieldLabel>
      <FormControl fullWidth size="small">
        <Select
          value={value === null || value === undefined ? '' : value}
          displayEmpty
          disabled={floorsLoadStatus === 'loading'}
          onChange={(e) => {
            const next = e.target.value === '' ? null : Number(e.target.value);
            onChange(next);
          }}
        >
          <MenuItem value="">
            <em>Select floor</em>
          </MenuItem>
          {floors.map((floor) => (
            <MenuItem key={floor.id} value={floor.id}>
              {floor.floor_name || floor.name || `Floor ${floor.id}`}
            </MenuItem>
          ))}
        </Select>
      </FormControl>
    </Box>
  );
}

function PlaybackTypeSelector({ field, draft, onChange }) {
  const value =
    draft.playback?.playbackType ||
    (draft.category === 'space' ? PlaybackTypes.OCCUPANCY : PlaybackTypes.ENERGY);

  return (
    <Box sx={{ mb: 2 }}>
      <FieldLabel>{field.label || 'Playback Type'}</FieldLabel>
      <RadioGroup value={value} onChange={(e) => onChange(e.target.value)}>
        <FormControlLabel value={PlaybackTypes.ENERGY} control={<Radio />} label="Energy" />
        <FormControlLabel
          value={PlaybackTypes.OCCUPANCY}
          control={<Radio />}
          label="Occupancy"
        />
      </RadioGroup>
    </Box>
  );
}

function PlaybackIntervalSelector({ field, draft, onChange }) {
  const value = draft.playback?.interval || draft.interval || '15min';
  return (
    <Box sx={{ mb: 2 }}>
      <FieldLabel>{field.label || 'Interval'}</FieldLabel>
      <FormControl fullWidth size="small">
        <Select value={value} onChange={(e) => onChange(e.target.value)}>
          {PLAYBACK_INTERVAL_OPTIONS.map((opt) => (
            <MenuItem key={opt.value} value={opt.value}>
              {opt.label}
            </MenuItem>
          ))}
        </Select>
      </FormControl>
    </Box>
  );
}

function PlaybackSettings({ field, draft, onChange }) {
  const playback = draft.playback || {};
  const speed = playback.speed ?? 1;

  return (
    <Box sx={{ mb: 2 }}>
      <FieldLabel>{field.label || 'Playback Speed'}</FieldLabel>
      <FormControl fullWidth size="small">
        <Select value={speed} onChange={(e) => onChange({ speed: Number(e.target.value) })}>
          {PLAYBACK_SPEED_OPTIONS.map((opt) => (
            <MenuItem key={opt.value} value={opt.value}>
              {opt.label}
            </MenuItem>
          ))}
        </Select>
      </FormControl>
    </Box>
  );
}

function PlaceholderField({ field }) {
  return (
    <Box sx={{ mb: 2, p: 1.5, bgcolor: 'rgba(28,35,48,0.06)', color: BUILDER_INK, borderRadius: 1 }}>
      <Typography sx={{ fontSize: 13, fontWeight: 500 }}>{field.label}</Typography>
      <Typography sx={{ fontSize: 12, color: BUILDER_INK_MUTED }}>Coming soon</Typography>
    </Box>
  );
}

const COMPONENT_MAP = {
  MetricSelector,
  AggregationSelector,
  TimeSelector,
  DurationSelector: TimeSelector,
  GranularitySelector: TimeSelector,
  AreaSelector,
  FloorSelector,
  GroupSelector,
  DimensionSelector,
  XAxisSelector,
  YAxisSelector,
  SliceBySelector,
  BubbleSizeSelector: MetricSelector,
  BubbleCategorySelector,
  PlaybackFloorSelector,
  PlaybackTypeSelector,
  PlaybackIntervalSelector,
  PlaybackSettings,
  FilterSourceSelector,
  RankingEnabledToggle,
  RankingDirectionSelector,
  RankingLimitInput,
  RankingMetricSelector,
  CategorySelector: null,
  TextInput: null,
};

export default function FieldRenderer({ field, draft, metadata, onChange }) {
  if (!field) return null;
  const Comp = COMPONENT_MAP[field.component];
  if (!Comp) {
    return (
      <Box sx={{ mb: 2 }}>
        <Typography sx={{ fontSize: 12, color: BUILDER_INK_MUTED }}>
          Unsupported field: {field.id} ({field.component})
        </Typography>
      </Box>
    );
  }
  return (
    <Comp
      field={field}
      draft={draft}
      metadata={metadata}
      onChange={(value) => onChange(field.id, value)}
    />
  );
}
