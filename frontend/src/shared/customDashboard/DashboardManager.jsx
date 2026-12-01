import React, { useCallback, useEffect, useState } from 'react';
import {
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  List,
  ListItem,
  ListItemText,
  Tab,
  Tabs,
  TextField,
  Typography,
} from '@mui/material';
import {
  cloneTemplate,
  createDashboard,
  deleteDashboard,
  duplicateDashboard,
  getDashboard,
  getDashboardManager,
  saveDashboardAsTemplate,
} from './customDashboardPersistenceApi';
import { getBuilderDialogPaperProps, BuilderDialogThemeProvider } from './builderDialogChrome';

function DashboardListSection({ title, items, emptyText, actions }) {
  if (!items?.length) {
    return (
      <Box sx={{ py: 2 }}>
        <Typography variant="subtitle2" sx={{ mb: 1 }}>
          {title}
        </Typography>
        <Typography variant="body2" color="text.secondary">
          {emptyText}
        </Typography>
      </Box>
    );
  }

  return (
    <Box sx={{ py: 1 }}>
      <Typography variant="subtitle2" sx={{ mb: 1 }}>
        {title}
      </Typography>
      <List dense disablePadding>
        {items.map((item) => (
          <ListItem
            key={item.id}
            sx={{
              border: '1px solid',
              borderColor: 'divider',
              borderRadius: 1,
              mb: 1,
              alignItems: 'flex-start',
            }}
            secondaryAction={actions(item)}
          >
            <ListItemText
              primary={item.name}
              secondary={
                <>
                  {item.dashboard_type} · {item.widget_count || 0} widgets
                  {item.access_level ? (
                    <Chip size="small" label={item.access_level} sx={{ ml: 1 }} />
                  ) : null}
                </>
              }
            />
          </ListItem>
        ))}
      </List>
    </Box>
  );
}

export default function DashboardManager({
  open,
  onClose,
  baseUrlClient,
  variantSlug = 'customized',
  isAdmin = false,
  onChanged,
}) {
  const [tab, setTab] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [manager, setManager] = useState({
    my_dashboards: [],
    templates: [],
    shared_with_me: [],
  });
  const [createOpen, setCreateOpen] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewData, setPreviewData] = useState(null);
  const [newName, setNewName] = useState('');
  const [newType, setNewType] = useState('energy');

  const refresh = useCallback(async () => {
    if (!baseUrlClient) return;
    setLoading(true);
    setError('');
    try {
      const data = await getDashboardManager(baseUrlClient, variantSlug);
      setManager(data || { my_dashboards: [], templates: [], shared_with_me: [] });
    } catch (e) {
      setError(e?.response?.data?.detail || e?.message || 'Failed to load dashboards');
    } finally {
      setLoading(false);
    }
  }, [baseUrlClient, variantSlug]);

  useEffect(() => {
    if (open) {
      refresh();
    }
  }, [open, refresh]);

  const notifyChanged = () => {
    if (onChanged) onChanged();
    refresh();
  };

  const handleCreate = async () => {
    if (!newName.trim()) return;
    try {
      await createDashboard(baseUrlClient, {
        name: newName.trim(),
        dashboard_type: newType,
        variant_slug: variantSlug,
        allow_duplicate: true,
        slug: newName.trim().toLowerCase().replace(/\s+/g, '-'),
      });
      setCreateOpen(false);
      setNewName('');
      notifyChanged();
    } catch (e) {
      setError(e?.response?.data?.detail || e?.message || 'Failed to create dashboard');
    }
  };

  const handleDuplicate = async (dashboardId) => {
    try {
      await duplicateDashboard(baseUrlClient, dashboardId);
      notifyChanged();
    } catch (e) {
      setError(e?.response?.data?.detail || e?.message || 'Failed to duplicate dashboard');
    }
  };

  const handleDelete = async (dashboardId) => {
    try {
      await deleteDashboard(baseUrlClient, dashboardId);
      notifyChanged();
    } catch (e) {
      setError(e?.response?.data?.detail || e?.message || 'Failed to delete dashboard');
    }
  };

  const handleSaveTemplate = async (dashboardId) => {
    try {
      await saveDashboardAsTemplate(baseUrlClient, dashboardId, {
        is_default_template: false,
      });
      notifyChanged();
    } catch (e) {
      setError(e?.response?.data?.detail || e?.message || 'Failed to save template');
    }
  };

  const handleCloneTemplate = async (templateId) => {
    try {
      await cloneTemplate(baseUrlClient, templateId, {
        variant_slug: variantSlug,
      });
      notifyChanged();
    } catch (e) {
      setError(e?.response?.data?.detail || e?.message || 'Failed to clone template');
    }
  };

  const handlePreviewTemplate = async (templateId) => {
    try {
      const detail = await getDashboard(baseUrlClient, templateId);
      setPreviewData(detail);
      setPreviewOpen(true);
    } catch (e) {
      setError(e?.response?.data?.detail || e?.message || 'Failed to preview template');
    }
  };

  return (
    <BuilderDialogThemeProvider>
    <>
      <Dialog open={open} onClose={onClose} maxWidth="md" fullWidth PaperProps={getBuilderDialogPaperProps()}>
        <DialogTitle>Dashboard Manager</DialogTitle>
        <DialogContent dividers>
          <Tabs value={tab} onChange={(_, value) => setTab(value)} sx={{ mb: 2 }}>
            <Tab label="My Dashboards" />
            <Tab label="Templates" />
            <Tab label="Shared With Me" />
          </Tabs>

          {error ? (
            <Typography color="error" sx={{ mb: 2 }}>
              {typeof error === 'string' ? error : 'Request failed'}
            </Typography>
          ) : null}

          {loading ? (
            <Typography variant="body2">Loading...</Typography>
          ) : null}

          {tab === 0 ? (
            <DashboardListSection
              title="Personal dashboards"
              items={manager.my_dashboards}
              emptyText="No personal dashboards yet."
              actions={(item) => (
                <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
                  <Button size="small" onClick={() => handleDuplicate(item.id)}>
                    Duplicate
                  </Button>
                  {isAdmin ? (
                    <Button size="small" onClick={() => handleSaveTemplate(item.id)}>
                      Save as template
                    </Button>
                  ) : null}
                  <Button size="small" color="error" onClick={() => handleDelete(item.id)}>
                    Delete
                  </Button>
                </Box>
              )}
            />
          ) : null}

          {tab === 1 ? (
            <>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
                Templates are read-only. Preview or clone to create your own editable copy.
              </Typography>
              <DashboardListSection
                title="Available templates"
                items={manager.templates}
                emptyText="No templates available."
                actions={(item) => (
                  <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
                    <Button size="small" onClick={() => handlePreviewTemplate(item.id)}>
                      Preview
                    </Button>
                    <Button size="small" variant="contained" onClick={() => handleCloneTemplate(item.id)}>
                      Clone
                    </Button>
                  </Box>
                )}
              />
            </>
          ) : null}

          {tab === 2 ? (
            <>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
                View-only shared dashboards cannot add, delete, or resize widgets.
              </Typography>
              <DashboardListSection
                title="Shared dashboards"
                items={manager.shared_with_me}
                emptyText="No dashboards shared with you."
                actions={(item) => (
                  <Chip
                    size="small"
                    label={item.access_level === 'edit' ? 'Can edit widgets' : 'View only'}
                  />
                )}
              />
            </>
          ) : null}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setCreateOpen(true)} disabled={!baseUrlClient}>
            Create dashboard
          </Button>
          <Button onClick={onClose}>Close</Button>
        </DialogActions>
      </Dialog>

      <Dialog open={previewOpen} onClose={() => setPreviewOpen(false)} maxWidth="sm" fullWidth PaperProps={getBuilderDialogPaperProps()}>
        <DialogTitle>{previewData?.name || 'Template preview'}</DialogTitle>
        <DialogContent dividers>
          <Typography variant="body2" sx={{ mb: 2 }}>
            Read-only preview. Clone this template to customize widgets.
          </Typography>
          <List dense>
            {(previewData?.widgets || []).map((widget) => (
              <ListItem key={widget.id}>
                <ListItemText
                  primary={widget.title}
                  secondary={`${widget.widget_type} · ${widget.visualization || 'chart'}`}
                />
              </ListItem>
            ))}
          </List>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setPreviewOpen(false)}>Close</Button>
          {previewData?.id ? (
            <Button
              variant="contained"
              onClick={() => {
                handleCloneTemplate(previewData.id);
                setPreviewOpen(false);
              }}
            >
              Clone template
            </Button>
          ) : null}
        </DialogActions>
      </Dialog>

      <Dialog open={createOpen} onClose={() => setCreateOpen(false)} maxWidth="xs" fullWidth PaperProps={getBuilderDialogPaperProps()}>
        <DialogTitle>Create dashboard</DialogTitle>
        <DialogContent dividers>
          <TextField
            fullWidth
            size="small"
            label="Name"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            sx={{ mb: 2 }}
          />
          <TextField
            fullWidth
            size="small"
            label="Type (energy, space, custom)"
            value={newType}
            onChange={(e) => setNewType(e.target.value)}
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setCreateOpen(false)}>Cancel</Button>
          <Button variant="contained" onClick={handleCreate}>
            Create
          </Button>
        </DialogActions>
      </Dialog>
    </>
    </BuilderDialogThemeProvider>
  );
}
