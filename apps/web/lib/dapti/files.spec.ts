import { describe, expect, it } from 'vitest';
import { daptiFileBytes, daptiFileMimeType, safeDaptiFileName } from './files';
import { CSV_FILE_BASE64 } from './fixtures';

describe('daptiFileBytes', () => {
  it('decodes the base64 of a file to its bytes', () => {
    const bytes = daptiFileBytes(CSV_FILE_BASE64);
    expect(bytes).not.toBeNull();
    expect(new TextDecoder().decode(bytes!)).toBe('name,score\nA,10\nB,8\n');
  });

  it('accepts the URL-safe alphabet, missing padding and line breaks', () => {
    // "hi?>" in base64 is "aGk/Pg==", URL-safe "aGk_Pg".
    expect(new TextDecoder().decode(daptiFileBytes('aGk_Pg')!)).toBe('hi?>');
    expect(new TextDecoder().decode(daptiFileBytes('aGk/\nPg==')!)).toBe('hi?>');
  });

  it('gives null for something that is not base64, or for nothing', () => {
    expect(daptiFileBytes('')).toBeNull();
    expect(daptiFileBytes('not base64 at all!')).toBeNull();
    expect(daptiFileBytes('a')).toBeNull();
  });
});

describe('daptiFileMimeType', () => {
  it('names the type of the files Dapti makes, by extension', () => {
    expect(daptiFileMimeType('leads.csv')).toBe('text/csv;charset=utf-8');
    expect(daptiFileMimeType('LEADS.CSV')).toBe('text/csv;charset=utf-8');
    expect(daptiFileMimeType('report.pdf')).toBe('application/pdf');
    expect(daptiFileMimeType('report.docx')).toBe('application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    expect(daptiFileMimeType('sheet.xlsx')).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  });

  it('falls back to plain bytes for anything else', () => {
    expect(daptiFileMimeType('page.html')).toBe('application/octet-stream');
    expect(daptiFileMimeType('download')).toBe('application/octet-stream');
  });
});

describe('safeDaptiFileName', () => {
  it('keeps a plain name as it is', () => {
    expect(safeDaptiFileName('leads-q1-responses.csv')).toBe('leads-q1-responses.csv');
    expect(safeDaptiFileName('Respuestas de Leads Q1.csv')).toBe('Respuestas de Leads Q1.csv');
  });

  it('drops folders, reserved characters and control characters', () => {
    expect(safeDaptiFileName('../../etc/passwd.csv')).toBe('passwd.csv');
    expect(safeDaptiFileName('C:\\Users\\x\\leads.csv')).toBe('leads.csv');
    expect(safeDaptiFileName('a<b>c:d"e|f?g*.csv')).toBe('a_b_c_d_e_f_g_.csv');
    expect(safeDaptiFileName('lead\u0000s\n.csv')).toBe('leads.csv');
  });

  it('never gives a hidden or an empty name', () => {
    expect(safeDaptiFileName('.htaccess')).toBe('htaccess');
    expect(safeDaptiFileName('   ')).toBe('download');
    expect(safeDaptiFileName('...')).toBe('download');
  });

  it('bounds a long name and keeps its extension', () => {
    const name = safeDaptiFileName(`${'a'.repeat(300)}.csv`);
    expect(name.length).toBe(120);
    expect(name.endsWith('.csv')).toBe(true);
  });
});
