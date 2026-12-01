import { buildCsv, downloadCsv } from './csvExport';

describe('buildCsv', () => {
  it('escapes CSV syntax, preserves missing values, adds UTF-8 BOM, and neutralizes formulas', async () => {
    const csv = await buildCsv([
      {
        floor: 'North, "Main"',
        name: 'Processor\nOne',
        ip: '=HYPERLINK("https://example.invalid")',
        mac: null,
      },
    ], [
      { header: 'Floor', key: 'floor' },
      { header: 'Name', key: 'name' },
      { header: 'IP', key: 'ip' },
      { header: 'MAC', key: 'mac' },
    ]);

    expect(csv).toBe(
      '\uFEFF"Floor","Name","IP","MAC"\r\n'
      + '"North, ""Main""","Processor\nOne","\'=HYPERLINK(""https://example.invalid"")",""\r\n',
    );
  });

  it('yields while serializing large datasets and includes every row', async () => {
    const rows = Array.from({ length: 1_200 }, (_, index) => ({ id: index + 1 }));
    const csv = await buildCsv(rows, [{ header: 'ID', key: 'id' }]);

    expect(csv.split('\r\n')).toHaveLength(1_202);
    expect(csv).toContain('"1"');
    expect(csv).toContain('"1200"');
  });

  it('creates a header-only UTF-8 CSV for an empty result set', async () => {
    await expect(buildCsv([], [{ header: 'Floor', key: 'floor' }]))
      .resolves.toBe('\uFEFF"Floor"\r\n');
  });
});

describe('downloadCsv', () => {
  it('creates a downloadable UTF-8 CSV using the requested filename', async () => {
    const createObjectUrl = jest.fn(() => 'blob:processor-inventory');
    const revokeObjectUrl = jest.fn();
    const originalCreateObjectUrl = URL.createObjectURL;
    const originalRevokeObjectUrl = URL.revokeObjectURL;
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      value: createObjectUrl,
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      value: revokeObjectUrl,
    });
    let downloadName;
    const click = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function mockClick() {
      downloadName = this.download;
    });

    try {
      await downloadCsv(
        [{ floor: 'North' }],
        [{ header: 'Floor', key: 'floor' }],
        'lumyn_processor_inventory_2026-11-30.csv',
      );
      expect(createObjectUrl).toHaveBeenCalledWith(expect.any(Blob));
      expect(click).toHaveBeenCalledTimes(1);
      expect(downloadName).toBe('lumyn_processor_inventory_2026-11-30.csv');
    } finally {
      click.mockRestore();
      Object.defineProperty(URL, 'createObjectURL', {
        configurable: true,
        value: originalCreateObjectUrl,
      });
      Object.defineProperty(URL, 'revokeObjectURL', {
        configurable: true,
        value: originalRevokeObjectUrl,
      });
    }
  });
});
