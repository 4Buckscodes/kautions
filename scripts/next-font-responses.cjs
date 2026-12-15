// Optional offline mirror for Next's build-time font loader. The files are the pinned OFL-licensed
// Fontsource copies in public/fonts; normal builds still fetch Google at build time when this is unset.
const path = require('node:path');
const root = path.resolve(__dirname, '../public/fonts');
const latin = 'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD';
const ext = 'U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20A5,U+20A7-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF';
function css(family, file) {
  return [
    ['latin-ext', ext, `${file}-latin-ext-wght-normal.woff2`],
    ['latin', latin, `${file}-latin-wght-normal.woff2`],
  ].map(([subset, range, name]) => `/* ${subset} */\n@font-face {\n  font-family: '${family}';\n  font-style: normal;\n  font-weight: 100 900;\n  font-display: swap;\n  src: url(${path.join(root, name)}) format('woff2');\n  unicode-range: ${range};\n}`).join('\n');
}
module.exports = {
  'https://fonts.googleapis.com/css2?family=Geist:wght@100..900&display=swap': css('Geist', 'geist'),
  'https://fonts.googleapis.com/css2?family=Geist+Mono:wght@100..900&display=swap': css('Geist Mono', 'geist-mono'),
};
