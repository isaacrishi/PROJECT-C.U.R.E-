import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const root = process.cwd();
const outDir = path.join(root, 'desktop', 'icons');
fs.mkdirSync(outDir, { recursive: true });

// Find source icon artwork (prefers generated high-res icon in src/assets/images)
const imagesDir = path.join(root, 'src', 'assets', 'images');
const candidates = fs.existsSync(imagesDir)
  ? fs
      .readdirSync(imagesDir)
      .filter((f) => f.startsWith('cure_desktop_icon') && /\.(jpg|jpeg|png)$/i.test(f))
      .sort()
      .reverse()
  : [];

if (candidates.length === 0) {
  console.error('Source artwork src/assets/images/cure_desktop_icon*.jpg not found.');
  process.exit(1);
}

const sourceImage = path.join(imagesDir, candidates[0]);
const iconPngPath = path.join(outDir, 'icon.png');
const iconIcoPath = path.join(outDir, 'icon.ico');
const iconIcnsPath = path.join(outDir, 'icon.icns');

function resizeToPngBuffer(size) {
  const tmpFile = path.join(outDir, `.tmp_${size}.png`);
  try {
    execFileSync(
      'convert',
      [
        sourceImage,
        '-resize',
        `${size}x${size}!`,
        '-strip',
        `PNG32:${tmpFile}`,
      ],
      { stdio: 'pipe' }
    );
    return fs.readFileSync(tmpFile);
  } finally {
    if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
  }
}

// 1. Primary 1024x1024 PNG (Linux AppImage + BrowserWindow + source for macOS ICNS)
const png1024 = resizeToPngBuffer(1024);
fs.writeFileSync(iconPngPath, png1024);

// 2. Multi-resolution Windows ICO (16, 32, 48, 64, 128, 256 PNG-in-ICO — Vista/Win10/Win11 standard)
const icoSizes = [16, 32, 48, 64, 128, 256];
const icoPngs = icoSizes.map((sz) => ({ size: sz, buf: resizeToPngBuffer(sz) }));
const headerSize = 6;
const dirEntrySize = 16;
let offset = headerSize + dirEntrySize * icoPngs.length;

const icoHeader = Buffer.alloc(headerSize);
icoHeader.writeUInt16LE(0, 0); // reserved
icoHeader.writeUInt16LE(1, 2); // type = 1 (ICO)
icoHeader.writeUInt16LE(icoPngs.length, 4);

const dirBuffers = [];
for (const item of icoPngs) {
  const entry = Buffer.alloc(dirEntrySize);
  entry.writeUInt8(item.size >= 256 ? 0 : item.size, 0); // width (0 = 256)
  entry.writeUInt8(item.size >= 256 ? 0 : item.size, 1); // height (0 = 256)
  entry.writeUInt8(0, 2); // color palette
  entry.writeUInt8(0, 3); // reserved
  entry.writeUInt16LE(1, 4); // color planes
  entry.writeUInt16LE(32, 6); // bits per pixel
  entry.writeUInt32LE(item.buf.length, 8); // image data size
  entry.writeUInt32LE(offset, 12); // offset
  offset += item.buf.length;
  dirBuffers.push(entry);
}
fs.writeFileSync(iconIcoPath, Buffer.concat([icoHeader, ...dirBuffers, ...icoPngs.map((i) => i.buf)]));

// 3. Multi-resolution macOS ICNS (Apple ICNS container: ic07=128, ic08=256, ic09=512, ic10=1024)
const icnsEntries = [
  { type: 'ic07', buf: resizeToPngBuffer(128) },
  { type: 'ic08', buf: resizeToPngBuffer(256) },
  { type: 'ic09', buf: resizeToPngBuffer(512) },
  { type: 'ic10', buf: png1024 },
];
const icnsChunks = icnsEntries.map(({ type, buf }) => {
  const chunkHeader = Buffer.alloc(8);
  chunkHeader.write(type, 0, 4, 'ascii');
  chunkHeader.writeUInt32BE(8 + buf.length, 4);
  return Buffer.concat([chunkHeader, buf]);
});
const totalIcnsLen = 8 + icnsChunks.reduce((acc, c) => acc + c.length, 0);
const icnsHeader = Buffer.alloc(8);
icnsHeader.write('icns', 0, 4, 'ascii');
icnsHeader.writeUInt32BE(totalIcnsLen, 4);
fs.writeFileSync(iconIcnsPath, Buffer.concat([icnsHeader, ...icnsChunks]));

console.log(
  `[PROJECT C.U.R.E.] Generated branded desktop icons from ${path.basename(sourceImage)}:\n` +
    `  - desktop/icons/icon.png  (${(png1024.length / 1024).toFixed(1)} KB · 1024x1024)\n` +
    `  - desktop/icons/icon.ico  (${(fs.statSync(iconIcoPath).size / 1024).toFixed(1)} KB · ${icoSizes.join('/')}px)\n` +
    `  - desktop/icons/icon.icns (${(fs.statSync(iconIcnsPath).size / 1024).toFixed(1)} KB · 128/256/512/1024px)`
);
