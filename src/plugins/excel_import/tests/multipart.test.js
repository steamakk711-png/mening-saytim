const test = require('node:test');
const assert = require('node:assert/strict');
const { PassThrough } = require('node:stream');
const { extractMultipart } = require('../multipart');

function multipartRequest({ token = 'test-csrf', filename = 'students.xlsx', file = Buffer.from([0x50, 0x4b, 0x03, 0x04]) } = {}) {
  const boundary = '----dekanat-test-boundary';
  const body = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="_csrf"\r\n\r\n${token}\r\n`),
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="excel"; filename="${filename}"\r\nContent-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet\r\n\r\n`),
    file,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  const req = new PassThrough();
  req.headers = { 'content-type': `multipart/form-data; boundary=${boundary}` };
  req.body = {};
  return { req, body };
}

function runParser(options) {
  const { req, body } = multipartRequest(options);
  const result = new Promise((resolve) => {
    extractMultipart(req, {}, (error) => resolve({ error, req }));
  });
  req.end(body);
  return result;
}

test('Excel multipart parser CSRF token va XLSX bufferini ajratadi', async () => {
  const { error, req } = await runParser();
  assert.equal(error, undefined);
  assert.equal(req.body._csrf, 'test-csrf');
  assert.deepEqual(req.excelBuffer, Buffer.from([0x50, 0x4b, 0x03, 0x04]));
});

test('Excel multipart parser CSRF tokensiz so‘rovni rad etadi', async () => {
  const { error } = await runParser({ token: '' });
  assert.equal(error.status, 403);
});

test('Excel multipart parser .xlsx bo‘lmagan faylni rad etadi', async () => {
  const { error } = await runParser({ filename: 'students.csv' });
  assert.match(error.message, /\.xlsx/);
});
