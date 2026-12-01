const CSV_BOM = '\uFEFF';
const CSV_CHUNK_SIZE = 500;

function encodeCell(value) {
  const raw = value === null || value === undefined ? '' : String(value);
  const formulaPrefix = /^[\t\r\n ]*[=+\-@]/.test(raw);
  const controlPrefix = /^[\t\r\n]/.test(raw);
  const safe = formulaPrefix || controlPrefix ? `'${raw}` : raw;
  return `"${safe.replaceAll('"', '""')}"`;
}

export async function buildCsv(rows, columns) {
  if (!Array.isArray(rows) || !Array.isArray(columns) || columns.length === 0) {
    throw new TypeError('CSV export requires rows and at least one column.');
  }
  if (columns.some((column) => (
    !column
    || typeof column.header !== 'string'
    || typeof column.key !== 'string'
  ))) {
    throw new TypeError('CSV columns must define a text header and row key.');
  }

  const lines = [columns.map((column) => encodeCell(column.header)).join(',')];
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index];
    if (!row || typeof row !== 'object' || Array.isArray(row)) {
      throw new TypeError(`CSV row ${index + 1} is not a record.`);
    }
    lines.push(columns.map((column) => encodeCell(row[column.key])).join(','));
    if ((index + 1) % CSV_CHUNK_SIZE === 0 && index + 1 < rows.length) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }
  return `${CSV_BOM}${lines.join('\r\n')}\r\n`;
}

export async function downloadCsv(rows, columns, fileName) {
  if (typeof fileName !== 'string' || !fileName.trim()) {
    throw new TypeError('CSV export requires a file name.');
  }

  const csv = await buildCsv(rows, columns);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = fileName;
  anchor.hidden = true;

  try {
    document.body.appendChild(anchor);
    anchor.click();
  } finally {
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
  }
}
