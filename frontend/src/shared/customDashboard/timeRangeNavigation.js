/**
 * Builder duration navigation (‹ Previous / Next ›).
 *
 * Presets (This Day / Week / Month / Year) stay selected while navigating.
 * A navigated preset carries `navigationUnit` (= range) plus the fixed
 * `customDateRange` of the shown period; the current period is the rolling preset
 * with no fixed dates.
 */

const PRESET_RANGES = new Set(['this-day', 'this-week', 'this-month', 'this-year']);

function parseDate(value) {
  if (!value) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value));
  const date = match
    ? new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
    : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function formatDate(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(
    date.getDate()
  ).padStart(2, '0')}`;
}

function shiftDays(date, amount) {
  const next = new Date(date);
  next.setDate(next.getDate() + amount);
  return next;
}

function monthBounds(year, month) {
  return {
    start: new Date(year, month, 1),
    end: new Date(year, month + 1, 0),
  };
}

function startOfDay(now) {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

function emptyDateRange() {
  return { startDate: '', endDate: '' };
}

/**
 * Whether the time state is a preset that was moved off its current period.
 * @param {object|null|undefined} time
 */
export function isNavigatedPresetTime(time) {
  return Boolean(
    time &&
      PRESET_RANGES.has(time.range) &&
      time.navigationUnit === time.range &&
      parseDate(time.customDateRange?.startDate) &&
      parseDate(time.customDateRange?.endDate)
  );
}

/**
 * Fixed YYYY-MM-DD dates for Custom Period or a navigated preset; null for rolling presets.
 * @param {object|null|undefined} time
 * @returns {{ startDate: string, endDate: string }|null}
 */
export function getFixedDateRange(time) {
  if (!time) return null;
  if (time.range !== 'custom' && !isNavigatedPresetTime(time)) return null;
  const startDate = String(time.customDateRange?.startDate || '').slice(0, 10);
  const endDate = String(time.customDateRange?.endDate || '').slice(0, 10);
  return startDate && endDate ? { startDate, endDate } : null;
}

function resolveCurrentPresetPeriod(range, now) {
  const end = startOfDay(now);
  switch (range) {
    case 'this-day':
      return { start: end, end };
    case 'this-week':
      return { start: shiftDays(end, -6), end };
    case 'this-year':
      return { start: new Date(end.getFullYear(), 0, 1), end };
    case 'this-month':
    default:
      return { start: new Date(end.getFullYear(), end.getMonth(), 1), end };
  }
}

function resolvePeriod(time, now = new Date()) {
  const fixed = getFixedDateRange(time);
  if (fixed) {
    const start = parseDate(fixed.startDate);
    const end = parseDate(fixed.endDate);
    return start && end && start <= end ? { start, end } : null;
  }
  if (time?.range === 'custom') return null;
  return resolveCurrentPresetPeriod(time?.range, now);
}

function formatPeriodDate(date, includeYear = false) {
  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    ...(includeYear ? { year: 'numeric' } : {}),
  });
}

export function formatBuilderPeriodLabel(time, now = new Date()) {
  const period = resolvePeriod(time, now);
  if (!period) return '';
  const { start, end } = period;
  if (time?.range === 'this-month') {
    return start.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  }
  if (time?.range === 'this-year') return String(start.getFullYear());
  if (start.getTime() === end.getTime()) {
    return start.toLocaleDateString('en-US', {
      weekday: 'short',
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
  }
  if (start.getFullYear() === end.getFullYear() && start.getMonth() === end.getMonth()) {
    return `${formatPeriodDate(start)}-${end.getDate()}, ${end.getFullYear()}`;
  }
  return `${formatPeriodDate(start, true)} - ${formatPeriodDate(end, true)}`;
}

export function shiftBuilderTimePeriod(time, direction, now = new Date()) {
  const period = resolvePeriod(time, now);
  if (!period || (direction !== -1 && direction !== 1)) return time;

  const today = startOfDay(now);
  const isCustom = time.range === 'custom';
  let start;
  let end;

  switch (isCustom ? 'custom' : time.range) {
    case 'this-day':
      start = shiftDays(period.start, direction);
      end = start;
      break;
    case 'this-week':
      start = shiftDays(period.start, direction * 7);
      end = shiftDays(period.end, direction * 7);
      break;
    case 'this-month': {
      const bounds = monthBounds(
        period.start.getFullYear(),
        period.start.getMonth() + direction
      );
      start = bounds.start;
      end = bounds.end;
      break;
    }
    case 'this-year': {
      const year = period.start.getFullYear() + direction;
      start = new Date(year, 0, 1);
      end = new Date(year, 11, 31);
      break;
    }
    default: {
      const length = Math.round((period.end - period.start) / 86400000) + 1;
      start = shiftDays(period.start, direction * length);
      end = shiftDays(period.end, direction * length);
    }
  }

  if (direction > 0 && start > today) return time;

  if (!isCustom && end >= today) {
    // Reaching today returns to the rolling preset (e.g. This Day = today).
    return { ...time, navigationUnit: null, customDateRange: emptyDateRange() };
  }

  if (end > today) end = today;
  if (start > end) start = end;

  if (isCustom) {
    return {
      ...time,
      navigationUnit: null,
      customDateRange: { startDate: formatDate(start), endDate: formatDate(end) },
    };
  }

  return {
    ...time,
    navigationUnit: time.range,
    customDateRange: { startDate: formatDate(start), endDate: formatDate(end) },
  };
}

/**
 * Rebuild builder time state from a saved fixed `from`/`to` range.
 * Calendar-shaped ranges reopen as the matching preset (navigated); others as Custom Period.
 *
 * @param {string} from
 * @param {string} to
 * @returns {{ range: string, navigationUnit: string|null, customDateRange: { startDate: string, endDate: string } }}
 */
export function inferBuilderTimeFromDateRange(from, to) {
  const startDate = String(from || '').slice(0, 10);
  const endDate = String(to || '').slice(0, 10);
  const customDateRange = { startDate, endDate };
  const custom = { range: 'custom', navigationUnit: null, customDateRange };

  const start = parseDate(startDate);
  const end = parseDate(endDate);
  if (!start || !end || start > end) return custom;

  const navigated = (range) => ({ range, navigationUnit: range, customDateRange });
  const days = Math.round((end - start) / 86400000) + 1;

  if (days === 1) return navigated('this-day');
  if (days === 7) return navigated('this-week');
  const monthEnd = monthBounds(start.getFullYear(), start.getMonth()).end;
  if (start.getDate() === 1 && end.getTime() === monthEnd.getTime()) {
    return navigated('this-month');
  }
  if (
    start.getMonth() === 0 &&
    start.getDate() === 1 &&
    end.getFullYear() === start.getFullYear() &&
    end.getMonth() === 11 &&
    end.getDate() === 31
  ) {
    return navigated('this-year');
  }
  return custom;
}
