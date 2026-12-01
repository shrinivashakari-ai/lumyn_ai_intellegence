jest.mock('../auth/authToken', () => ({
  getToken: () => 'test-token',
}));

jest.mock('../../utils/uiVariant', () => ({
  getUiVariant: () => 'basic',
}));

import {
  dispatchFetchCustomGraphsOnce,
  resetBootstrapFetchGuards,
} from './bootstrapFetchGuards';

function createFetchThunk(typePrefix) {
  const thunk = jest.fn(() => ({ type: `${typePrefix}/pending` }));
  thunk.typePrefix = typePrefix;
  return thunk;
}

describe('dispatchFetchCustomGraphsOnce', () => {
  beforeEach(() => {
    resetBootstrapFetchGuards();
  });

  it('guards duplicate requests separately for each UI variant', async () => {
    const dispatch = jest.fn((action) => Promise.resolve(action));
    const basicFetch = createFetchThunk('customGraphs/basic/fetch');
    const advancedFetch = createFetchThunk('customGraphs/advanced/fetch');

    await dispatchFetchCustomGraphsOnce(dispatch, basicFetch);
    await dispatchFetchCustomGraphsOnce(dispatch, basicFetch);
    await dispatchFetchCustomGraphsOnce(dispatch, advancedFetch);

    expect(dispatch).toHaveBeenCalledTimes(2);
    expect(basicFetch).toHaveBeenCalledTimes(1);
    expect(advancedFetch).toHaveBeenCalledTimes(1);
  });
});
