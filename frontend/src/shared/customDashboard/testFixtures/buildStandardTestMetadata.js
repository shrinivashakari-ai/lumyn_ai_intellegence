/**
 * Shared Builder metadata fixture for visualization regression tests.
 */

export function buildStandardTestMetadata() {
  return {
    datasets: [
      {
        key: 'energy_usage',
        measures: [
          { key: 'consumption', aggregations: ['SUM', 'AVG'] },
          { key: 'savings', aggregations: ['SUM', 'AVG'] },
          { key: 'avg_power', aggregations: ['AVG'] },
          { key: 'peak_power', aggregations: ['MAX'] },
        ],
      },
      {
        key: 'space_utilization',
        measures: [
          { key: 'utilization_percentage', aggregations: ['SUM', 'AVG'] },
          { key: 'availability_percentage', aggregations: ['SUM', 'AVG'] },
          { key: 'occupied_hours', aggregations: ['SUM', 'AVG'] },
        ],
      },
    ],
  };
}
