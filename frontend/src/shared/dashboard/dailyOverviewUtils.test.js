import {
  getDailyOverviewKind,
  getDailyOverviewStorageKey,
} from './dailyOverviewUtils'

describe('daily overview timing', () => {
  test.each([
    [5, null],
    [6, 'morning'],
    [11, 'morning'],
    [12, null],
    [17, null],
    [18, 'evening'],
    [23, 'evening'],
  ])('hour %i maps to %s', (hour, expected) => {
    expect(getDailyOverviewKind(new Date(2026, 10, 3, hour))).toBe(expected)
  })

  it('scopes dismissal to a user, local date, and greeting', () => {
    expect(getDailyOverviewStorageKey('Alex Smith', 'morning', new Date(2026, 10, 3)))
      .toBe('dashboard-daily-overview:Alex%20Smith:2026-11-03:morning')
  })
})
