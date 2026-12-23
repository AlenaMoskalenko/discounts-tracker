const fs = require('fs');
const axios = require('axios');
const { chromium } = require('playwright');

const TG_BOT_TOKEN = process.env.TG_BOT_TOKEN || '';
const TG_CHAT_ID = process.env.TG_CHAT_ID || '';
const WATCHLIST = ['кава', 'масло', 'сир', 'лосось', 'філе', 'шоколад'];

async function scroll(page) {
  await page.evaluate(() => new Promise(r => {
    let h = 0, t = setInterval(() => { window.scrollBy(0, 600); if ((h += 600) >= 3600) { clearInterval(t); r(); } }, 200);
  }));
}

async function scrapeNovus() {
  try {
    // <-- ПЕРЕВІРТЕ ПОСИЛАННЯ нижче має бути: https://zakaz.ua
    const { data } = await axios.get('https://zakaz.ua', {
      headers: { 'Accept-Language': 'uk', 'Origin': 'https://zakaz.ua', 'User-Agent': 'Mozilla/5.0' }
    });
    return (data.results || []).filter(i => i.discount && i.discount.old_price > i.price).map(i => {
      const n = i.price / 100, o = i.discount.old_price / 100;
      return {
        store: 'Novus', title: i.title, oldPrice: o, newPrice: n,
        discount: Math.round(((o - n) / o) * 100),
        image: (i.img && i.img.s350x350) || '',
        url: i.web_url || 'https://zakaz.ua'
      };
    });
  } catch (e) { console.error('Novus:', e.message); return []; }
}

async function scrapeSilpo(ctx) {
  const page = await ctx.newPage(), items = [], seen = new Set();
  try {
    // <-- ПЕРЕВІРТЕ ПОСИЛАННЯ: https://silpo.ua
    await page.goto('https://silpo.ua', { waitUntil: 'domcontentloaded', timeout: 40000 });
    await page.waitForTimeout(4000); await scroll(page); await page.waitForTimeout(1500);
    const list = await page.evaluate(() => Array.from(document.querySelectorAll('shop-silpo-common-product-card')).map(c => {
      const title = c.querySelector('.product-card__title')?.innerText?.trim() || '';
      const n = parseFloat((c.querySelector('.product-card-price__displayPrice')?.innerText || '').replace(/[^\d.,]/g, '').replace(',', '.')) || 0;
      const o = parseFloat((c.querySelector('.product-card-price__displayOldPrice')?.innerText || '').replace(/[^\d.,]/g, '').replace(',', '.')) || 0;
      const img = c.querySelector('img.product-card__img, picture img');
      let image = img ? (img.src || img.getAttribute('data-src') || '') : '';
      if (image.includes('svg') || image.includes('badge')) image = '';
      return { title, n, o, image, href: c.querySelector('a')?.getAttribute('href') || '' };
    }));
    for (const p of list) {
      if (!p.title || seen.has(p.title)) continue;
      const d = p.o > p.n ? Math.round(((p.o - p.n) / p.o) * 100) : 0;
      if (p.n > 0 && d > 0 && d < 90) {
        seen.add(p.title);
        items.push({ store: 'Сільпо', title: p.title, oldPrice: p.o, newPrice: p.n, discount: d, image: p.image, url: 'https://silpo.ua' + p.href });
      }
    }
  } catch (e) { console.error('Silpo:', e.message); } finally { await page.close(); }
  return items;
}

async function scrapeATB(ctx) {
  const page = await ctx.newPage(), items = [], seen = new Set();
  try {
    // <-- ПЕРЕВІРТЕ ПОСИЛАННЯ: https://atbmarket.com
    await page.goto('https://atbmarket.com', { waitUntil: 'domcontentloaded', timeout: 40000 });
    await page.waitForTimeout(4000); await scroll(page);
    const list = await page.evaluate(() => Array.from(document.querySelectorAll('.catalog-item')).map(c => ({
      title: c.querySelector('.catalog-item__title a')?.innerText?.trim() || '',
      n: parseFloat(c.querySelector('.product-price__top')?.getAttribute('value') || '0'),
      o: parseFloat(c.querySelector('.product-price__bottom')?.getAttribute('value') || '0'),
      image: c.querySelector('.catalog-item__img img')?.getAttribute('data-src') || c.querySelector('.catalog-item__img img')?.src || '',
      href: c.querySelector('.catalog-item__title a')?.getAttribute('href') || ''
    })));
    for (const p of list) {
      if (!p.title || seen.has(p.title)) continue;
      const d = p.o > p.n ? Math.round(((p.o - p.n) / p.o) * 100) : 0;
      if (p.n > 0 && d > 0 && d < 90) {
        seen.add(p.title);
        items.push({ store: 'АТБ', title: p.title, oldPrice: p.o, newPrice: p.n, discount: d, image: p.image, url: 'https://atbmarket.com' + p.href });
      }
    }
  } catch (e) { console.error('ATB:', e.message); } finally { await page.close(); }
  return items;
}

async function scrapeFora(ctx) {
  const page = await ctx.newPage(), items = [], seen = new Set();
  try {
    // <-- ПЕРЕВІРТЕ ПОСИЛАННЯ: https://fora.ua
    await page.goto('https://fora.ua', { waitUntil: 'domcontentloaded', timeout: 40000 });
    await page.waitForTimeout(4500); await scroll(page);
    const list = await page.evaluate(() => Array.from(document.querySelectorAll('.product-card, [data-testid="product-card"]')).map(c => {
      const title = c.querySelector('.product-card__title, [class*="title"]')?.innerText?.trim() || '';
      const prices = [...new Set(Array.from(c.querySelectorAll('[class*="price"]')).map(e => parseFloat(e.innerText.replace(/[^\d.,]/g, '').replace(',', '.'))).filter(x => !isNaN(x) && x > 2 && x < 20000))];
      const img = Array.from(c.querySelectorAll('img')).map(i => i.getAttribute('data-src') || i.src).find(s => s && !s.includes('svg')) || '';
      return { title, n: prices.length >= 2 ? Math.min(...prices) : 0, o: prices.length >= 2 ? Math.max(...prices) : 0, image: img, href: c.querySelector('a')?.getAttribute('href') || '' };
    }));
    for (const p of list) {
      if (!p.title || seen.has(p.title)) continue;
      const d = p.o > p.n ? Math.round(((p.o - p.n) / p.o) * 100) : 0;
      if (p.n > 0 && d > 0 && d < 90) {
        seen.add(p.title);
        items.push({ store: 'Фора', title: p.title, oldPrice: p.o, newPrice: p.n, discount: d, image: p.image, url: 'https://fora.ua' + p.href });
      }
    }
  } catch (e) { console.error('Fora:', e.message); } finally { await page.close(); }
  return items;
}

async function main() {
  const novus = await scrapeNovus();
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36', viewport: { width: 1366, height: 768 } });
  const [silpo, atb, fora] = [await scrapeSilpo(ctx), await scrapeATB(ctx), await scrapeFora(ctx)];
  await browser.close();

  const all = [...novus, ...silpo, ...atb, ...fora].sort((a, b) => b.discount - a.discount);
  console.log('Зібрано:', { Novus: novus.length, Silpo: silpo.length, ATB: atb.length, Fora: fora.length });
  fs.writeFileSync('discounts.json', JSON.stringify({ updatedAt: new Date().toLocaleString('uk-UA', { timeZone: 'Europe/Kyiv' }), count: all.length, items: all }, null, 2));

  if (TG_BOT_TOKEN && TG_CHAT_ID) {
    const m = all.filter(i => WATCHLIST.some(w => i.title.toLowerCase().includes(w))).slice(0, 15);
    if (m.length) {
      const text = '🛒 <b>Знижки:</b>\n\n' + m.map(i => '🔥 <b>' + i.store + '</b> (-' + i.discount + '%): <a href="' + i.url + '">' + i.title + '</a> — <b>' + i.newPrice + ' грн</b>').join('\n');
      await axios.post('https://telegram.org' + TG_BOT_TOKEN + '/sendMessage', { chat_id: TG_CHAT_ID, text, parse_mode: 'HTML', disable_web_page_preview: true }).catch(e => console.error(e.message));
    }
  }
}
main();
