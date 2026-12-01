/**
 * Registry-driven visualization picker (UX Freeze Screen 2).
 */

import React, { useMemo, useState } from 'react';
import {
  Box,
  Card,
  CardActionArea,
  CardContent,
  Chip,
  Tab,
  Tabs,
  TextField,
  Typography,
} from '@mui/material';
import { listForPicker } from '../visualization';
import { BUILDER_BORDER, BUILDER_INK_MUTED, builderMutedTextSx } from '../builderDialogChrome';

export default function VisualizationPicker({ value, onChange }) {
  const groups = listForPicker();
  const [search, setSearch] = useState('');
  const [categoryTab, setCategoryTab] = useState(groups[0]?.groupId || 'charts');

  const query = String(search || '').trim().toLowerCase();

  const filteredGroups = useMemo(() => {
    return groups
      .map((group) => ({
        ...group,
        items: (group.items || []).filter((item) => {
          if (!query) return true;
          const hay = `${item.label || ''} ${item.description || ''} ${item.id || ''}`.toLowerCase();
          return hay.includes(query);
        }),
      }))
      .filter((group) => (group.items || []).length > 0);
  }, [groups, query]);

  const tabValue = filteredGroups.some((g) => g.groupId === categoryTab)
    ? categoryTab
    : filteredGroups[0]?.groupId || groups[0]?.groupId || 'charts';

  const activeGroup =
    filteredGroups.find((g) => g.groupId === tabValue) || filteredGroups[0] || null;

  return (
    <Box data-testid="cg-picker">
      <Typography sx={{ fontSize: 13, mb: 2, ...builderMutedTextSx }}>
        Choose how this widget should look. Coming Soon items are registered but not available yet.
      </Typography>
      <TextField
        fullWidth
        size="small"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        placeholder="Search visualizations…"
        sx={{ mb: 2 }}
        inputProps={{ 'data-testid': 'cg-picker-search' }}
      />
      <Tabs
        value={tabValue}
        onChange={(_, next) => setCategoryTab(next)}
        sx={{ mb: 2, minHeight: 36 }}
        data-testid="cg-picker-category-tabs"
      >
        {groups.map((group) => (
          <Tab
            key={group.groupId}
            value={group.groupId}
            label={group.label}
            data-testid={`cg-picker-category-${group.groupId}`}
            sx={{ minHeight: 36, textTransform: 'none' }}
          />
        ))}
      </Tabs>
      {activeGroup ? (
        <Box
          key={activeGroup.groupId}
          sx={{ mb: 1 }}
          data-testid={`cg-picker-group-${activeGroup.groupId}`}
        >
          <Box
            sx={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))',
              gap: 1.5,
            }}
          >
            {activeGroup.items.map((item) => {
              const selected = value === item.id;
              const disabled = !item.available;
              return (
                <Card
                  key={item.id}
                  variant="outlined"
                  data-testid={`cg-picker-${item.id}`}
                  data-graph-id={item.id}
                  data-selected={selected ? 'true' : 'false'}
                  data-available={disabled ? 'false' : 'true'}
                  sx={{
                    opacity: disabled ? 0.55 : 1,
                    // Selection border is owned by builderDialogChrome
                    // (`[data-selected=…]`) so Dialog paper styles cannot hide it.
                    borderColor: selected ? '#2563eb' : BUILDER_BORDER,
                    borderWidth: selected ? 2 : 1,
                    borderStyle: 'solid',
                  }}
                >
                  <CardActionArea
                    disabled={disabled}
                    onClick={() => onChange(item.id)}
                    sx={{ height: '100%', alignItems: 'stretch' }}
                  >
                    <CardContent>
                      <Typography sx={{ fontSize: 14, fontWeight: 600, mb: 0.5 }}>
                        {item.label}
                      </Typography>
                      <Typography sx={{ fontSize: 12, minHeight: 36, color: BUILDER_INK_MUTED }}>
                        {item.description}
                      </Typography>
                      {item.comingSoon ? (
                        <Chip size="small" label="Coming Soon" sx={{ mt: 1 }} />
                      ) : null}
                    </CardContent>
                  </CardActionArea>
                </Card>
              );
            })}
          </Box>
        </Box>
      ) : (
        <Typography sx={{ fontSize: 13, ...builderMutedTextSx }} data-testid="cg-picker-empty">
          No visualizations match your search.
        </Typography>
      )}
    </Box>
  );
}
