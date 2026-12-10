const fs = require('node:fs');
const path = require('node:path');
const pptxgen = require(process.env.PPTXGENJS_MODULE || 'pptxgenjs');
const slides = require('./slides.json');

const deck = new pptxgen();
deck.layout = 'LAYOUT_WIDE';
deck.title = 'NEXUS LMS';
deck.subject = 'Institutional learning and course management';
deck.theme = { headFontFace: 'Arial', bodyFontFace: 'Arial', lang: 'en-IN' };
const W = 13.3333, H = 7.5;
const colors = { dark: '0C443E', ink: '173931', soft: '526963', accent: '08745E', pale: 'F1F8F5', white: 'FFFFFF' };
const text = (slide, value, x, y, w, h, options = {}) => slide.addText(value, { x, y, w, h, margin: 0, fontFace: 'Arial', color: colors.ink, valign: 'mid', ...options });
const picture = (slide, file, x, y, w, h) => {
  const png = fs.readFileSync(file);
  const width = png.readUInt32BE(16);
  const height = png.readUInt32BE(20);
  const scale = Math.min(w / width, h / height);
  const drawnWidth = width * scale;
  const drawnHeight = height * scale;
  slide.addImage({ path: file, x: x + (w - drawnWidth) / 2, y: y + (h - drawnHeight) / 2, w: drawnWidth, h: drawnHeight });
};
const sections = ['Project', 'Design', 'Implementation', 'Demonstration', 'Results'];

for (const [i, [title, headline, body, notes, asset]] of slides.entries()) {
  const slide = deck.addSlide();
  slide.background = { color: i === 0 ? colors.dark : colors.pale };
  if (i === 0) {
    text(slide, title, 0.75, 1.35, 5.7, 1.05, { color: colors.white, fontSize: 56, bold: true });
    text(slide, headline, 0.78, 2.58, 5.5, 1.25, { color: 'C9ECE2', fontSize: 29 });
    text(slide, body, 0.8, 5.76, 5.1, 0.4, { color: 'C9ECE2', fontSize: 16 });
    const image = 'docs/screenshots/student-mobile.png';
    if (fs.existsSync(image)) picture(slide, image, 7.0, 0, 5.7, H);
    else {
      slide.addShape(deck.ShapeType.rect, { x: 7.25, y: 0, w: 6.0833, h: 7.5, fill: { color: '146458' }, line: { transparency: 100 } });
      text(slide, 'Courses\nDaily learning\nFaculty verification', 7.95, 1.65, 4.8, 3.55, { color: colors.white, fontSize: 30, bold: true, breakLine: false });
    }
  } else {
    const section = sections[i < 10 ? 0 : i < 15 ? 1 : i < 18 ? 2 : i < 23 ? 3 : 4];
    text(slide, section.toUpperCase(), 0.75, 0.45, 11.7, 0.24, { fontSize: 11, color: colors.accent, bold: true, charSpacing: 2 });
    text(slide, title, 0.75, 0.9, 11.8, 0.77, { fontSize: 32, bold: true });
    const file = asset && (asset.endsWith('.png') ? 'docs/screenshots/' + asset : 'docs/.render/figures/' + asset + '.png');
    if (file && fs.existsSync(file)) {
      text(slide, headline, 0.75, 2.0, 4.1, 1.2, { fontSize: 23, bold: true });
      text(slide, body, 0.75, 3.4, 4.05, 2.3, { fontSize: 17, color: colors.soft, valign: 'top', breakLine: false });
      picture(slide, file, 5.15, 1.93, 7.4, 4.61);
    } else {
      text(slide, headline, 0.75, 2.05, 11.3, 1.43, { fontSize: 31, bold: true });
      text(slide, body, 0.75, 3.6, 10.55, 1.84, { fontSize: 21, color: colors.soft, valign: 'top' });
      if (file) text(slide, 'Application capture unavailable in this build.', 0.75, 5.85, 11.6, 0.28, { fontSize: 12, color: colors.soft });
    }
  }
  text(slide, String(i + 1).padStart(2, '0'), W - 0.98, H - 0.56, 0.26, 0.23, { color: i === 0 ? colors.white : colors.accent, align: 'right', fontSize: 11 });
  slide.addNotes(notes);
}
if (slides.length !== 25) throw new Error('The presentation requires exactly 25 slides');
fs.mkdirSync('docs/presentation', { recursive: true });
deck.writeFile({ fileName: path.join('docs', 'presentation', 'NEXUS_LMS_Presentation.pptx') }).catch(error => { console.error(error); process.exitCode = 1; });
