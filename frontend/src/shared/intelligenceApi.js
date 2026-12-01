import { BaseUrl as BasicBaseUrl } from '../variants/basic/BaseUrl';

const REQUEST_TIMEOUT_MS = 30_000;
const CHAT_REQUEST_TIMEOUT_MS = 120_000;

export function createIntelligenceApi(baseUrl) {
  return {
    async getIntelligenceOverview(floorId) {
      const response = await baseUrl.get('/intelligence/overview', {
        params: floorId ? { floor_id: floorId } : undefined,
        timeout: REQUEST_TIMEOUT_MS,
      });
      return response.data;
    },
    async getLiveOccupancyByFloor(floorId) {
      const response = await baseUrl.get('/floor/occupancy_status', {
        params: { floor_id: floorId, live: 1, include_coordinates: 0 },
        timeout: REQUEST_TIMEOUT_MS,
      });
      return response.data;
    },
    async postIntelligenceQuestion(payload) {
      const response = await baseUrl.post('/intelligence/chat', payload, {
        timeout: CHAT_REQUEST_TIMEOUT_MS,
      });
      return response.data;
    },
    async listLocalDocuments() {
      const response = await baseUrl.get('/intelligence/rag/documents', {
        timeout: REQUEST_TIMEOUT_MS,
      });
      return response.data;
    },
    async uploadLocalDocument(file) {
      const form = new FormData();
      form.append('file', file);
      const response = await baseUrl.post('/intelligence/rag/documents', form, {
        timeout: REQUEST_TIMEOUT_MS,
      });
      return response.data;
    },
    async searchLocalDocuments(query, limit = 3) {
      const response = await baseUrl.get('/intelligence/rag/search', {
        params: { query, limit },
        timeout: REQUEST_TIMEOUT_MS,
      });
      return response.data;
    },
    async resolveDriverError(driverId) {
      const response = await baseUrl.post('/intelligence/actions/resolve-driver', {
        driver_id: driverId,
      }, {
        timeout: REQUEST_TIMEOUT_MS,
      });
      return response.data;
    },
    async deleteLocalDocument(documentId) {
      const response = await baseUrl.delete(
        `/intelligence/rag/documents/${encodeURIComponent(documentId)}`,
        { timeout: REQUEST_TIMEOUT_MS },
      );
      return response.data;
    },
    async submitIntelligenceFeedback(payload) {
      const response = await baseUrl.post('/intelligence/feedback', payload, {
        timeout: REQUEST_TIMEOUT_MS,
      });
      return response.data;
    },
    async listIntelligenceFeedback(params = {}) {
      const response = await baseUrl.get('/intelligence/feedback', {
        params,
        timeout: REQUEST_TIMEOUT_MS,
      });
      return response.data;
    },
    async reviewIntelligenceFeedback(feedbackId, payload) {
      const response = await baseUrl.post(
        `/intelligence/feedback/${encodeURIComponent(feedbackId)}/review`,
        payload,
        { timeout: REQUEST_TIMEOUT_MS },
      );
      return response.data;
    },
    async verifyIntelligenceFeedback(feedbackId, payload) {
      const response = await baseUrl.post(
        `/intelligence/feedback/${encodeURIComponent(feedbackId)}/verify`,
        payload,
        { timeout: REQUEST_TIMEOUT_MS },
      );
      return response.data;
    },
    readIntelligenceError,
  };
}

const defaultIntelligenceApi = createIntelligenceApi(BasicBaseUrl);
export const {
  getIntelligenceOverview,
  getLiveOccupancyByFloor,
  postIntelligenceQuestion,
  listLocalDocuments,
  uploadLocalDocument,
  searchLocalDocuments,
  resolveDriverError,
  deleteLocalDocument,
  submitIntelligenceFeedback,
  listIntelligenceFeedback,
  reviewIntelligenceFeedback,
  verifyIntelligenceFeedback,
} = defaultIntelligenceApi;

export function readIntelligenceError(error) {
  const status = error?.response?.status;
  const detail = error?.response?.data?.detail;
  const serverMessage = typeof detail === 'string' ? detail : null;
  if (status === 401) return 'Your session has expired. Sign in again to continue.';
  if (status === 403) return serverMessage || 'You do not have permission to access this floor or data.';
  if (status === 404) return serverMessage || 'The selected floor or Intelligence endpoint was not found.';
  if (status === 422) return serverMessage || 'The request is invalid or too broad. Select a floor and try again.';
  if (status === 429) return 'Too many Intelligence requests. Wait briefly and try again.';
  if (status >= 500) {
    return serverMessage || 'The Lumyn server could not complete this request. Try again later.';
  }
  if (error?.code === 'ECONNABORTED') return 'The request timed out. Try a narrower floor scope.';
  if (error?.message === 'Network Error') {
    return (
      'Could not reach the Lumyn API at the configured local address. '
      + 'Confirm the backend is running on port 8000, CORS allows this page origin, and you are signed in.'
    );
  }
  return serverMessage || error?.message || 'The Intelligence request failed.';
}
