// Shared by the CSV imports. Parse with { header: true, skipEmptyLines: false } and take the rows from
// numberedCsvRows, so that a row number in an error is the row the author sees in the file.

const isBlankRow = (row) => Object.values(row).flat().every((value) => !String(value).trim());

/** Cuts the blank lines above the header, and says which row of the file the header is on. */
export const cutLeadingBlankLines = (text) => {
    const [lead] = text.match(/^(?:[ \t,]*(?:\r\n|\r|\n))*/);
    return { text: text.slice(lead.length), headerRow: lead.split(/\r\n|\r|\n/).length };
};

export const numberedCsvRows = (data, headerRow = 1) => data
    .map((row, index) => ({ row, number: headerRow + 1 + index }))
    .filter(({ row }) => !isBlankRow(row));

// A row with the wrong number of cells, or a broken quote, puts text under the wrong column, so nothing is
// imported. A row may leave off the end columns that `optionalColumn` matches, as that moves no other cell.
export const checkCsvShape = ({ data, errors, meta }, optionalColumn, headerRow = 1) => {
    const quoteError = errors.find((e) => e.type === 'Quotes');
    if (quoteError) {
        // Papa counts the header line for quote errors, but not for field count errors
        throw new Error(`Row ${headerRow + (quoteError.row ?? 0)}: a double quote is unclosed or misplaced`);
    }

    for (const { type, code, row } of errors) {
        if (type !== 'FieldMismatch' || isBlankRow(data[row])) continue;
        const number = headerRow + 1 + row;
        if (code === 'TooFewFields') {
            const missing = meta.fields.slice(Object.keys(data[row]).length);
            if (missing.every((field) => optionalColumn.test(field))) continue;
            throw new Error(`Row ${number}: fewer cells than the header`);
        }
        throw new Error(`Row ${number}: more cells than the header. Put text that contains commas in double quotes`);
    }
};
