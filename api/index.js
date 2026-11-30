const express = require('express');
const multer = require('multer');
const path = require('path');
const { put, list } = require('@vercel/blob');

const app = express();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 4 * 1024 * 1024 } // Vercel Serverless limit ~4.5MB
});

const getMimeType = (fileName) => {
  const ext = path.extname(fileName || '').toLowerCase();
  const map = {
    '.png': 'image/png',
    '.webp': 'image/webp',
    '.gif': 'image/gif',
    '.heic': 'image/heic',
    '.heif': 'image/heif'
  };
  return map[ext] || 'image/jpeg';
};

const cleanId = (val, fallback = 'unknown') =>
  String(val || fallback).replace(/[^a-zA-Z0-9_-]/g, '_');

// Health check / Status page
app.get('/', (req, res) => {
  res.status(200).send(`
    <!doctype html>
    <html>
      <head><meta charset="utf-8"><title>FileFolio Backup Server</title></head>
      <body style="font-family:sans-serif;padding:32px;background:#0f172a;color:#f8fafc;">
        <h2>FileFolio Backup Server is Running</h2>
        <p>Endpoints: <code>POST /api/backup/upload</code> &amp; <code>GET /api/backup/list?device_id=...</code></p>
      </body>
    </html>
  `);
});

// 1) Upload photo from Android app
app.post('/api/backup/upload', upload.single('image'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ success: false, message: 'No image file provided' });
    }

    const { device_id, photo_id, file_name, date_added } = req.body;
    if (!device_id) {
      return res.status(400).json({ success: false, message: 'device_id is required' });
    }

    const safeDevice = cleanId(device_id);
    const safePhotoId = cleanId(photo_id, Date.now().toString());
    const timestamp = Number(date_added) || Math.floor(Date.now() / 1000);
    const safeFileName = path.basename(String(file_name || req.file.originalname || 'photo.jpg')).replace(/__/g, '_');

    const blobPath = `backups/${safeDevice}/${timestamp}__${safePhotoId}__${safeFileName}`;

    await put(blobPath, req.file.buffer, {
      access: 'public',
      addRandomSuffix: false,
      allowOverwrite: true,
      contentType: req.file.mimetype || getMimeType(safeFileName)
    });

    return res.json({
      success: true,
      message: 'Photo backed up successfully',
      id: safePhotoId
    });
  } catch (err) {
    console.error('Upload error:', err);
    return res.status(500).json({ success: false, message: err.message || 'Upload failed' });
  }
});

// 2) List backed-up photos by device_id
app.get('/api/backup/list', async (req, res) => {
  try {
    const safeDevice = cleanId(req.query.device_id, '');
    if (!safeDevice) {
      return res.status(400).json({ photos: [] });
    }

    const prefix = `backups/${safeDevice}/`;
    const allBlobs = [];
    let cursor;

    do {
      const result = await list({ prefix, cursor, limit: 1000 });
      allBlobs.push(...result.blobs);
      cursor = result.hasMore ? result.cursor : undefined;
    } while (cursor);

    const photos = allBlobs
      .map((blob) => {
        const key = blob.pathname.slice(prefix.length);
        const parts = key.split('__');
        const dateAdded = Number(parts[0]) || 0;
        const id = parts[1] || blob.pathname;
        const fileName = parts.slice(2).join('__') || key;

        return {
          id,
          file_name: fileName,
          image_url: blob.url,
          mime_type: getMimeType(fileName),
          date_added: dateAdded
        };
      })
      .sort((a, b) => b.date_added - a.date_added);

    return res.json({ photos });
  } catch (err) {
    console.error('List error:', err);
    return res.status(500).json({ photos: [] });
  }
});

if (require.main === module) {
  const port = process.env.PORT || 3000;
  app.listen(port, () => console.log(`Server running on http://localhost:${port}`));
}

module.exports = app;
