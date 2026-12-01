export function resolveCustomizedSpaceGridColumns(visibleCardIds) {
  return Array.isArray(visibleCardIds) && visibleCardIds.length > 1 ? '1fr 1fr' : '1fr';
}

export function resolveCustomizedSpaceCardOrder(preferredOrder, visibleCardIds) {
  const preferred = Array.isArray(preferredOrder) ? preferredOrder : [];
  const visible = Array.isArray(visibleCardIds) ? visibleCardIds : [];
  const merged = [
    ...preferred.filter((id) => visible.includes(id)),
    ...visible.filter((id) => !preferred.includes(id)),
  ];

  const pairedCards = [
    'utilization_by_area_group',
    'peak_and_minimum_utilization',
    'utilization_by_area',
  ];
  const pairedIndexes = pairedCards.map((id) => merged.indexOf(id));
  if (pairedIndexes.some((index) => index < 0)) return merged;

  const [groupIndex, peakIndex, areaIndex] = pairedIndexes;
  if (!(groupIndex < peakIndex && peakIndex < areaIndex)) return merged;

  const firstPairedIndex = Math.min(...pairedIndexes);
  const normalized = merged.filter((id) => !pairedCards.includes(id));
  normalized.splice(firstPairedIndex, 0, 'utilization_by_area', 'utilization_by_area_group', 'peak_and_minimum_utilization');
  return normalized;
}

export function resolveCustomizedSpaceRowSpan(cardId, isWideLayout, peakAndMinimumVisible) {
  return cardId === 'utilization_by_area' && isWideLayout && peakAndMinimumVisible ? 2 : 1;
}
