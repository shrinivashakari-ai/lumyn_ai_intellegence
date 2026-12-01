import { BaseUrl } from '../variants/basic/BaseUrl';
import {
    createIntelligenceApi,
    deleteLocalDocument,
    listLocalDocuments,
    readIntelligenceError,
    resolveDriverError,
    searchLocalDocuments,
    uploadLocalDocument,
} from './intelligenceApi';

jest.mock('../variants/basic/BaseUrl', () => ({
  BaseUrl: { get: jest.fn(), post: jest.fn(), delete: jest.fn() },
}));

describe('readIntelligenceError', () => {
  it.each([
    [401, 'Your session has expired. Sign in again to continue.'],
    [403, 'You do not have permission to access this floor or data.'],
    [404, 'The selected floor or Intelligence endpoint was not found.'],
    [422, 'The request is invalid or too broad. Select a floor and try again.'],
    [429, 'Too many Intelligence requests. Wait briefly and try again.'],
    [500, 'The Lumyn server could not complete this request. Try again later.'],
  ])('returns a useful message for HTTP %s', (status, expected) => {
    expect(readIntelligenceError({ response: { status } })).toBe(expected);
  });

  describe('local document API', () => {
    beforeEach(() => jest.clearAllMocks());

    it('lists, searches, uploads, and deletes through the authenticated local API client', async () => {
      BaseUrl.get.mockResolvedValue({ data: { documents: [] } });
      BaseUrl.post.mockResolvedValue({ data: { id: 'a'.repeat(32) } });
      BaseUrl.delete.mockResolvedValue({ data: { deleted: true } });
      const file = new File(['Local policy'], 'policy.txt', { type: 'text/plain' });

      await listLocalDocuments();
      await searchLocalDocuments('local policy');
      await uploadLocalDocument(file);
      await deleteLocalDocument('a'.repeat(32));

      expect(BaseUrl.get).toHaveBeenNthCalledWith(1, '/intelligence/rag/documents', {
        timeout: 30_000,
      });
      expect(BaseUrl.get).toHaveBeenNthCalledWith(2, '/intelligence/rag/search', {
        params: { query: 'local policy', limit: 3 },
        timeout: 30_000,
      });
      expect(BaseUrl.post).toHaveBeenCalledWith(
        '/intelligence/rag/documents',
        expect.any(FormData),
        { timeout: 30_000 },
      );
      expect(BaseUrl.delete).toHaveBeenCalledWith(
        `/intelligence/rag/documents/${'a'.repeat(32)}`,
        { timeout: 30_000 },
      );
    });

    it('resolves a driver error through the authenticated local write API', async () => {
      BaseUrl.post.mockResolvedValue({ data: { resolved: true, driver_id: 9 } });

      await resolveDriverError(9);

      expect(BaseUrl.post).toHaveBeenCalledWith(
        '/intelligence/actions/resolve-driver',
        { driver_id: 9 },
        { timeout: 30_000 },
      );
    });
  });

  it('uses the API client provided by the active app variant', async () => {
    const variantClient = {
      get: jest.fn().mockResolvedValue({ data: { scope: { floors: [] } } }),
    };
    const intelligenceApi = createIntelligenceApi(variantClient);

    await intelligenceApi.getIntelligenceOverview();

    expect(variantClient.get).toHaveBeenCalledWith('/intelligence/overview', {
      params: undefined,
      timeout: 30_000,
    });
  });

  it('requests current occupancy from the live floor endpoint', async () => {
    const variantClient = {
      get: jest.fn().mockResolvedValue({
        data: { status: 'success', areas: [] },
      }),
    };
    const intelligenceApi = createIntelligenceApi(variantClient);

    await intelligenceApi.getLiveOccupancyByFloor(22);

    expect(variantClient.get).toHaveBeenCalledWith('/floor/occupancy_status', {
      params: { floor_id: 22, live: 1, include_coordinates: 0 },
      timeout: 30_000,
    });
  });

  it('gives live serial lookups more time without extending overview requests', async () => {
    const variantClient = {
      get: jest.fn().mockResolvedValue({ data: { scope: { floors: [] } } }),
      post: jest.fn().mockResolvedValue({ data: { answer: 'Device found.' } }),
    };
    const intelligenceApi = createIntelligenceApi(variantClient);

    await intelligenceApi.postIntelligenceQuestion({
      question: 'Which device has serial 08FB04A5?',
    });
    await intelligenceApi.getIntelligenceOverview();

    expect(variantClient.post).toHaveBeenCalledWith(
      '/intelligence/chat',
      { question: 'Which device has serial 08FB04A5?' },
      { timeout: 120_000 },
    );
    expect(variantClient.get).toHaveBeenCalledWith('/intelligence/overview', {
      params: undefined,
      timeout: 30_000,
    });
  });

  it('does not expose local conversation-history API methods', () => {
    const intelligenceApi = createIntelligenceApi({
      get: jest.fn(),
      post: jest.fn(),
      delete: jest.fn(),
    });

    expect(intelligenceApi).not.toHaveProperty('listLocalConversations');
    expect(intelligenceApi).not.toHaveProperty('getLocalConversation');
    expect(intelligenceApi).not.toHaveProperty('deleteLocalConversation');
  });

  it('uses the server validation detail when available', () => {
    expect(readIntelligenceError({
      response: { status: 422, data: { detail: 'Question must not be blank.' } },
    })).toBe('Question must not be blank.');
  });

  it('explains request timeouts', () => {
    expect(readIntelligenceError({ code: 'ECONNABORTED' }))
      .toBe('The request timed out. Try a narrower floor scope.');
  });
});
