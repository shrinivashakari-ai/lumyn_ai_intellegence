import { createAsyncThunk } from '@reduxjs/toolkit';
import {
  createWidget as persistCustomWidget,
  deleteWidget as removeCustomWidget,
  getWidgets as readCustomWidgets,
} from './customWidgetStorage';

function normalizeRenameError(err) {
  if (typeof err === 'string') return err;
  if (err?.message) return err.message;
  return 'Request failed';
}

export function createVariantCustomGraphThunks(variant) {
  const variantKey = String(variant || '').toLowerCase();

  const fetchCustomGraphs = createAsyncThunk(
    `customGraphs/${variantKey}/fetch`,
    async (_, { rejectWithValue }) => {
      try {
        return await readCustomWidgets(variantKey);
      } catch (err) {
        return rejectWithValue(normalizeRenameError(err));
      }
    }
  );

  const createCustomGraph = createAsyncThunk(
    `customGraphs/${variantKey}/create`,
    async (payload, { rejectWithValue }) => {
      try {
        const name = String(payload?.name ?? '').trim();
        if (!name) return rejectWithValue('Widget name is required');
        return await persistCustomWidget(variantKey, { ...payload, name });
      } catch (err) {
        return rejectWithValue(normalizeRenameError(err));
      }
    }
  );

  const deleteCustomGraph = createAsyncThunk(
    `customGraphs/${variantKey}/delete`,
    async (graphId, { rejectWithValue }) => {
      try {
        const id = String(graphId ?? '').trim();
        if (!id) return rejectWithValue('Graph id is required');
        await removeCustomWidget(variantKey, id);
        return id;
      } catch (err) {
        return rejectWithValue(normalizeRenameError(err));
      }
    }
  );

  return { fetchCustomGraphs, createCustomGraph, deleteCustomGraph };
}
