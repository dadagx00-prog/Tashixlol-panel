const fs = require('fs');
const path = require('path');

const IPA_DATA_PATH = path.join(__dirname, '..', 'ipa_data.json');
const UPLOADS_DIR = path.join(__dirname, '..', 'uploads');

function readIpas() {
  try {
    const raw = fs.readFileSync(IPA_DATA_PATH, 'utf8');
    const data = JSON.parse(raw);
    return Array.isArray(data) ? data : [data];
  } catch (e) {
    return [];
  }
}

function writeIpas(list) {
  fs.writeFileSync(IPA_DATA_PATH, JSON.stringify(list, null, 2));
}

function registerIpaRoutes(app, { adminAuth }) {
  // Public/client IPA list
  app.get('/tashixlol/api/v1/ipa/list', (req, res) => {
    const ipas = readIpas().map(({ id, name, version, bundle_id, features, updated_at, download_url, filename, size_bytes }) => ({
      id, name, version, bundle_id, features, updated_at, download_url, filename, size_bytes
    }));
    res.json({ ok: true, count: ipas.length, ipas });
  });

  // Admin list
  app.get('/tashixlol/api/v1/admin/ipa', adminAuth, (req, res) => {
    const ipas = readIpas();
    res.json({ ok: true, count: ipas.length, ipas });
  });

  // Admin add/update IPA entry
  app.post('/tashixlol/api/v1/admin/ipa', adminAuth, (req, res) => {
    try {
      const { id, name, version, bundle_id, filename, download_url, features, size_bytes } = req.body || {};
      if (!name || !version) {
        return res.status(400).json({ ok: false, error: 'name and version required' });
      }
      const list = readIpas();
      const nextId = id ? Number(id) : (list.reduce((m, x) => Math.max(m, Number(x.id) || 0), 0) + 1);
      const entry = {
        id: nextId,
        name,
        version,
        bundle_id: bundle_id || 'com.tashixlol.menu',
        filename: filename || '',
        download_url: download_url || '',
        size_bytes: Number(size_bytes) || 0,
        features: Array.isArray(features) ? features : ['esp', 'misc', 'aimbot', 'headshot'],
        updated_at: new Date().toISOString()
      };
      const idx = list.findIndex(x => Number(x.id) === Number(nextId));
      if (idx >= 0) list[idx] = entry;
      else list.push(entry);
      writeIpas(list);
      res.json({ ok: true, ipa: entry });
    } catch (e) {
      res.status(500).json({ ok: false, error: e.message });
    }
  });

  // Admin delete IPA entry
  app.delete('/tashixlol/api/v1/admin/ipa/:id', adminAuth, (req, res) => {
    const id = Number(req.params.id);
    const list = readIpas();
    const filtered = list.filter(x => Number(x.id) !== id);
    if (filtered.length === list.length) {
      return res.status(404).json({ ok: false, error: 'IPA not found' });
    }
    writeIpas(filtered);
    res.json({ ok: true });
  });

  // Download IPA
  app.get('/tashixlol/api/v1/ipa/download/:id', (req, res) => {
    const id = Number(req.params.id);
    const ipa = readIpas().find(x => Number(x.id) === id);
    if (!ipa) return res.status(404).json({ ok: false, error: 'IPA not found' });
    if (ipa.download_url) return res.redirect(ipa.download_url);
    const filePath = path.join(UPLOADS_DIR, ipa.filename || '');
    if (!ipa.filename || !fs.existsSync(filePath)) {
      return res.status(404).json({ ok: false, error: 'IPA file not uploaded' });
    }
    res.download(filePath, ipa.filename);
  });
}

module.exports = { registerIpaRoutes };
