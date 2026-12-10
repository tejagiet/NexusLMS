const fs = require('node:fs/promises');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

async function run() {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_BROWSER });
  try {
    const page = await browser.newPage({ deviceScaleFactor: 2 });
    await fs.mkdir('docs/.render/figures', { recursive: true });
    const files = await fs.readdir('docs/diagrams');
    for (const file of files.filter(file => file.endsWith('.svg'))) {
      const svg = await fs.readFile('docs/diagrams/' + file, 'utf8');
      await page.setContent('<style>body{margin:0}svg{display:block;width:min(1150px,100vw);height:auto}</style>' + svg.slice(svg.indexOf('<svg')));
      await page.locator('svg').screenshot({ path: 'docs/.render/figures/' + file.replace('.svg', '.png') });
    }
  } finally { await browser.close(); }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
