'use strict';

const { AppError } = require('../../lib/http');

const MAX_FILE_SIZE = 5 * 1024 * 1024;
const MAX_REQUEST_SIZE = MAX_FILE_SIZE + 64 * 1024;

function extractMultipart(req, res, next) {
  const contentType = req.headers['content-type'] || '';
  const boundaryMatch = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentType);
  if (!contentType.toLowerCase().startsWith('multipart/form-data') || !boundaryMatch) {
    return next(new AppError('Excel fayl multipart/form-data orqali yuborilishi kerak.'));
  }

  const boundary = Buffer.from(`--${(boundaryMatch[1] || boundaryMatch[2]).trim()}`);
  const chunks = [];
  let size = 0;
  let finished = false;

  req.on('data', (chunk) => {
    if (finished) return;
    size += chunk.length;
    if (size > MAX_REQUEST_SIZE) {
      finished = true;
      next(new AppError('Fayl hajmi 5 MB dan oshmasligi kerak.', 413));
      req.resume();
      return;
    }
    chunks.push(chunk);
  });
  req.on('error', (error) => {
    if (finished) return;
    finished = true;
    next(error);
  });
  req.on('end', () => {
    if (finished) return;
    finished = true;
    try {
      const body = Buffer.concat(chunks);
      const fields = {};
      let excelBuffer = null;
      let position = body.indexOf(boundary);
      while (position !== -1) {
        const partStart = position + boundary.length;
        if (body.subarray(partStart, partStart + 2).toString() === '--') break;
        const start = body.subarray(partStart, partStart + 2).toString() === '\r\n' ? partStart + 2 : partStart;
        const nextBoundary = body.indexOf(boundary, start);
        if (nextBoundary === -1) break;
        let partEnd = nextBoundary;
        if (body.subarray(partEnd - 2, partEnd).toString() === '\r\n') partEnd -= 2;
        const part = body.subarray(start, partEnd);
        const headerEnd = part.indexOf(Buffer.from('\r\n\r\n'));
        if (headerEnd !== -1) {
          const headers = part.subarray(0, headerEnd).toString('utf8');
          const disposition = /content-disposition:\s*form-data;([^\r\n]+)/i.exec(headers);
          const name = disposition && /(?:^|;)\s*name="([^"]+)"/i.exec(disposition[1])?.[1];
          const filename = disposition && /(?:^|;)\s*filename="([^"]*)"/i.exec(disposition[1])?.[1];
          const value = part.subarray(headerEnd + 4);
          if (name === '_csrf') fields._csrf = value.toString('utf8').trim();
          if (name === 'excel' && filename) {
            if (!/\.xlsx$/i.test(filename)) throw new AppError('Faqat .xlsx formatdagi Excel fayl qabul qilinadi.');
            if (value.length > MAX_FILE_SIZE) throw new AppError('Fayl hajmi 5 MB dan oshmasligi kerak.', 413);
            excelBuffer = value;
          }
        }
        position = nextBoundary;
      }
      if (!fields._csrf) throw new AppError('CSRF token topilmadi. Sahifani yangilang va qayta urinib ko‘ring.', 403);
      if (!excelBuffer || !excelBuffer.length) throw new AppError('Excel fayl tanlanmadi.');
      if (excelBuffer[0] !== 0x50 || excelBuffer[1] !== 0x4b) throw new AppError('Yuklangan fayl haqiqiy XLSX fayl emas.');
      req.body = { ...(req.body || {}), ...fields };
      req.excelBuffer = excelBuffer;
      next();
    } catch (error) {
      next(error);
    }
  });
}

module.exports = { extractMultipart, MAX_FILE_SIZE, MAX_REQUEST_SIZE };
