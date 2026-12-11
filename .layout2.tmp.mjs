import { chromium } from 'playwright';
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
await p.goto('http://localhost:8080/', { waitUntil: 'networkidle' });
await p.waitForTimeout(1200);
await p.click('text=Run All Servers');
await p.waitForTimeout(3000);
const d = await p.evaluate(() => {
  const results = [...document.querySelectorAll('.dash-card-title')].find(e => /^results$/i.test(e.textContent.trim()))?.closest('.col-lg-8');
  const triogroup = [...document.querySelectorAll('.kpi-label')][0]?.closest('.col-lg-4');
  const log = [...document.querySelectorAll('.dash-card-title')].find(e => /activity log/i.test(e.textContent))?.closest('.col-12');
  const cards = [...document.querySelectorAll('.kpi-label')].map(e => { const c = e.closest('.col-4'); const r = c.getBoundingClientRect(); return { left: Math.round(r.left), w: Math.round(r.width) }; });
  return {
    resultsW: Math.round(results?.getBoundingClientRect().width),
    trioW: Math.round(triogroup?.getBoundingClientRect().width),
    sameRow: Math.abs(results.getBoundingClientRect().top - triogroup.getBoundingClientRect().top) < 40,
    cards, logW: Math.round(log?.getBoundingClientRect().width),
    logBelow: log ? Math.round(log.getBoundingClientRect().top) >= Math.round(results.getBoundingClientRect().bottom) - 30 : null
  };
});
console.log(JSON.stringify(d, null, 1));
await b.close();
