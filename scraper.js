const fs = require('fs');
const axios = require('axios');
const { chromium } = require('playwright');

const TG_BOT_TOKEN = process.env.TG_BOT_TOKEN || '';
const TG_CHAT_ID = process.env.TG_CHAT_ID || '';
const WATCHLIST = ['кава', 'масло', 'сир', 'лосось', 'філе', 'шоколад', 'ковбаса', 'молоко', 'чай'];

async function scroll(page) {
  await page.evaluate(() => new Promise(r => {
    let h = 0, t = setInterval(() => {
      window.scrollBy(0, 600);
      if ((h += 600) >= 3600) { clearInterval(t); r(); }
    }, 250);
  }));
}

async function scrapeNovus(ctx) {
  const page = await ctx.newPage(), items = [], seen = new Set();
  try {
    await page.goto('https://zakaz.ua', { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForTimeout(4000);
    await scroll(page);
    const list = await page.evaluate(() => Array.from(document.querySelectorAll('[data-testid="product-tile"], .ProductTile')).map(c => {
      const title = c.querySelector('[data-testid="product-tile-title"], .ProductTile__title')?.innerText?.trim() || '';
      const n = parseFloat((c.querySelector('[data-testid="product-tile-price"], .Price__value_caption')?.innerText || '').replace(/[^\d.,]/g, '').replace(',', '.')) || 0;
      const o = parseFloat((c.querySelector('[data-testid="product-tile-old-price"], .Price__value_minor')?.innerText || '').replace(/[^\d.,]/g, '').replace(',', '.')) || 0;
      const image = c.querySelector('img')?.src || '';
      const href = c.querySelector('a')?.getAttribute('href') || '';
      return { title, n, o, image, href };
    }));
    for (const p of list) {
      if (!p.title || seen.has(p.title)) continue;
      const d = p.o > p.n ? Math.round(((p.o - p.n) / p.o) * 100) : 0;
      if (p.n > 0 && d > 0 && d < 90) {
        seen.add(p.title);
        items.push({ store: 'Novus', title: p.title, oldPrice: p.o, newPrice: p.n, discount: d, image: p.image, url: 'https://zakaz.ua' + p.href });
      }
    }
  } catch (e) { console.error('Novus:', e.message); } finally { await page.close(); }
  return items;
}

async function scrapeSilpo(ctx) {
  const page = await ctx.newPage(), items = [], seen = new Set();
  try {
    await page.goto('https://silpo.ua', { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForTimeout(5000);
    await scroll(page);
    await page.waitForTimeout(2000);
    const list = await page.evaluate(() => Array.from(document.querySelectorAll('shop-silpo-common-product-card, .product-card')).map(c => {
      const title = c.querySelector('.product-card__title, h3')?.innerText?.trim() || '';
      const n = parseFloat((c.querySelector('.product-card-price__displayPrice')?.innerText || '').replace(/[^\d.,]/g, '').replace(',', '.')) || 0;
      const o = parseFloat((c.querySelector('.product-card-price__displayOldPrice')?.innerText || '').replace(/[^\d.,]/g, '').replace(',', '.')) || 0;
      const img = Array.from(c.querySelectorAll('img')).map(i => i.src || i.getAttribute('data-src') || '').find(s => s && !s.includes('svg') && !s.includes('badge')) || '';
      const href = c.querySelector('a')?.getAttribute('href') || '';
      return { title, n, o, image: img, href };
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
    await page.goto('https://atbmarket.com', { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForTimeout(4000);
    await scroll(page);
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
    await page.goto('https://fora.ua', { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForTimeout(5000);
    await scroll(page);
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
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    viewport: { width: 1366, height: 768 },
    locale: 'uk-UA'
  });

  const [novus, silpo, atb, fora] = [
    await scrapeNovus(ctx),
    await scrapeSilpo(ctx),
    await scrapeATB(ctx),
    await scrapeFora(ctx)
  ];
  await browser.close();

  const all = [...novus, ...silpo, ...atb, ...fora].sort((a, b) => b.discount - a.discount);
  console.log('Зібрано:', { Novus: novus.length, Silpo: silpo.length, ATB: atb.length, Fora: fora.length });
  fs.writeFileSync('discounts.json', JSON.stringify({ updatedAt: new Date().toLocaleString('uk-UA', { timeZone: 'Europe/Kyiv' }), count: all.length, items: all }, null, 2));

  if (TG_BOT_TOKEN && TG_CHAT_ID) {
    // Якщо за ключовими словами нічого не знайшлося, беремо просто топ-10 найбільших знижок дня
    let matched = all.filter(i => WATCHLIST.some(w => i.title.toLowerCase().includes(w))).slice(0, 15);
    if (matched.length === 0) matched = all.slice(0, 10);

    if (matched.length > 0) {
      const text = '🛒 <b>Актуальні знижки сьогодні:</b>\n\n' + matched.map(
        i => '🔥 <b>' + i.store + '</b> (-' + i.discount + '%): <a href="' + i.url + '">' + i.title + '</a> — <b>' + i.newPrice + ' грн</b>'
      ).join('\n\n');

      const tgApiUrl = ['https://telegram.org', '/bot', TG_BOT_TOKEN, '/sendMessage'].join('');
      await axios.post(tgApiUrl, {
        chat_id: TG_CHAT_ID,
        text: text,
        parse_mode: 'HTML',
        disable_web_page_preview: true
      }).then(() => console.log('Успішно відправлено в Telegram!'))
        .catch(e => console.error('Помилка Telegram:', e.response?.data || e.message));
    }
  } else {
    console.log('Не задані TG_BOT_TOKEN або TG_CHAT_ID');
  }
}

main();
