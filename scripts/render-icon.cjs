const { Resvg } = require('@resvg/resvg-js');
const fs = require('node:fs');
const path = require('node:path');

const assets = path.resolve(__dirname, '../public/assets');
const source = fs.readFileSync(path.join(assets, 'rubini-symbol.svg'), 'utf8');
const symbol = source.replace('<svg ', '<svg x="16" y="16" width="224" height="224" ');
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256">${symbol}</svg>`;
const png = new Resvg(svg).render().asPng();
fs.writeFileSync(path.join(assets, 'rubini-icon.png'), png);
const header = Buffer.alloc(22);
header.writeUInt16LE(1, 2); header.writeUInt16LE(1, 4);
header.writeUInt16LE(1, 10); header.writeUInt16LE(32, 12);
header.writeUInt32LE(png.length, 14); header.writeUInt32LE(22, 18);
fs.writeFileSync(path.join(assets, 'rubini-icon.ico'), Buffer.concat([header, png]));
