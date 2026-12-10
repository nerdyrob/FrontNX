// Runs first inside the standalone binary. build-sea.mjs concatenates this
// file, then scripts/single-instance.cjs, then the Nitro bundle wrapped in an
// async IIFE, so these globals are visible to the wrapper below. They cannot
// collide with the bundle because it lives in its own function scope.
const fs = require('fs');
const path = require('path');

try {
  const p = path.resolve('.env');
  const c = fs.readFileSync(p, 'utf8');
  for (const line of c.split('\n')) {
    const t = line.trim();
    if (t && !t.startsWith('#') && t.includes('=')) {
      const i = t.indexOf('=');
      const k = t.slice(0, i).trim();
      if (k && !process.env[k]) {
        let v = t.slice(i + 1).trim();
        if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'")))
          v = v.slice(1, -1);
        process.env[k] = v;
      }
    }
  }
} catch {
  // No .env next to the binary: process env is the only source.
}

globalThis._importMeta_ = { url: 'file://' + __filename, env: process.env };

// Consumed by the wrapper that build-sea.mjs appends below this file.
// eslint-disable-next-line no-unused-vars
const port = Number(process.env.PORT) || 3000;
// eslint-disable-next-line no-unused-vars
const host = process.env.HOST || '0.0.0.0';
