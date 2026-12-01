/**
 * Area Overlay Engine — reusable SVG polygon layer (Phase 5).
 * Selection / hover / tooltip hooks. No playback. No HeatMap chrome.
 */

import React, { useCallback, useMemo, useState } from 'react';
import { buildOverlayItems } from './overlayModel';

/**
 * @param {object} props
 * @param {object[]} props.areas
 * @param {(area: object) => string} props.getFill
 * @param {number} [props.width]
 * @param {number} [props.height]
 * @param {(area: object, item: object) => void} [props.onSelect]
 * @param {(area: object|null, item: object|null) => void} [props.onHover]
 * @param {(area: object, item: object) => string} [props.getTooltip]
 * @param {string|number|null} [props.selectedId]
 * @param {boolean} [props.showLabels]
 */
export default function AreaOverlayEngine({
  areas = [],
  getFill,
  width = 794,
  height = 1123,
  onSelect,
  onHover,
  getTooltip,
  selectedId = null,
  showLabels = false,
  className,
  style,
}) {
  const [hoveredId, setHoveredId] = useState(null);
  const items = useMemo(() => buildOverlayItems(areas, getFill), [areas, getFill]);

  const handleEnter = useCallback(
    (item) => {
      setHoveredId(item.id);
      onHover?.(item.source, item);
    },
    [onHover]
  );

  const handleLeave = useCallback(() => {
    setHoveredId(null);
    onHover?.(null, null);
  }, [onHover]);

  const handleClick = useCallback(
    (item) => {
      onSelect?.(item.source, item);
    },
    [onSelect]
  );

  return (
    <svg
      className={className}
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      style={{ display: 'block', ...style }}
      data-testid="floor-area-overlay"
    >
      {items.map((item) => {
        const isSelected = selectedId != null && String(selectedId) === String(item.id);
        const isHovered = hoveredId != null && String(hoveredId) === String(item.id);
        const tip =
          typeof getTooltip === 'function' ? getTooltip(item.source, item) : item.name || '';
        return (
          <g key={item.key}>
            <polygon
              points={item.points}
              fill={item.fill}
              stroke={isSelected || isHovered ? '#1976d2' : '#000'}
              strokeWidth={isSelected ? 3 : 2}
              vectorEffect="non-scaling-stroke"
              style={{ cursor: onSelect ? 'pointer' : 'default' }}
              onClick={() => handleClick(item)}
              onMouseEnter={() => handleEnter(item)}
              onMouseLeave={handleLeave}
              data-area-id={item.id}
            >
              {tip ? <title>{tip}</title> : null}
            </polygon>
            {showLabels && item.centroid && item.name ? (
              <text
                x={item.centroid.x}
                y={item.centroid.y}
                textAnchor="middle"
                dominantBaseline="middle"
                fontSize={10}
                fill="#111"
                style={{ pointerEvents: 'none' }}
              >
                {item.name}
              </text>
            ) : null}
          </g>
        );
      })}
    </svg>
  );
}
