const fs = require('fs');
const axios = require('axios');
const { chromium } = require('playwright');

const TG_BOT_TOKEN = (process.env.TG_BOT_TOKEN || '').trim();
const TG_CHAT_ID = (process.env.TG_CHAT_ID || '').trim();
const WATCHLIST = ['кава', 'масло', 'сир', 'лосось', 'філе', 'шоколад', 'ковбаса', 'молоко', 'чай', 'олія'];

async function scroll(page) {
  await page.evaluate(() => new Promise(r => {
    let h = 0, t = setInterval(() => {
      window.scrollBy(0, 600);
      if ((h += 600) >= 3600) { clearInterval(t); r(); }
    }, 250);
  }));
}

async function closePopups(page) {
  try {
    await page.keyboard.press('Escape');
    const btns = await page.$$('button');
    for (const b of btns) {
      const txt = (await b.innerText().catch(() => '')).toLowerCase();
      if (txt.includes('прийняти') || txt.includes('зрозуміло') || txt.includes('київ') || txt.includes('підтвердити') || txt.includes('добре')) {
        await b.click().catch(() => {});
      }
    }
  } catch (_) {}
}

// Що саме бачив браузер у момент збою
async function logFail(name, page, e) {
  const title = await page.title().catch(() => '?');
  const body = await page.evaluate(() => document.body?.innerText || '').catch(() => '');
  console.error(name + ':', e.message.split('\n')[0], '| заголовок:', title, '| текст:', String(body).replace(/\s+/g, ' ').slice(0, 300));
}

async function scrapeSilpo(ctx) {
  const page = await ctx.newPage(), items = [], seen = new Set();
  try {
    await page.goto('https://silpo.ua/offers/cinotyzhyky', { waitUntil: 'domcontentloaded', timeout: 35000 });
    // Чекаємо, поки на сторінці справді з'являться ціни
    await page.waitForSelector('.product-card-price__displayOldPrice', { state: 'attached', timeout: 20000 });
    await page.waitForTimeout(1000);
    await closePopups(page);
    await scroll(page);
    await page.waitForTimeout(1500);
    const list = await page.evaluate(() => Array.from(document.querySelectorAll('shop-silpo-common-product-card, .product-card')).map(c => {
      const title = c.querySelector('.product-card__title, h3')?.innerText?.trim() || '';
      const n = parseFloat((c.querySelector('.product-card-price__displayPrice')?.innerText || '').replace(/[^\d.,]/g, '').replace(',', '.')) || 0;
      const o = parseFloat((c.querySelector('.product-card-price__displayOldPrice')?.innerText || '').replace(/[^\d.,]/g, '').replace(',', '.')) || 0;
      const imgs = Array.from(c.querySelectorAll('img')).map(i => i.getAttribute('data-src') || i.src || '').filter(s => s && !s.startsWith('data:') && !s.includes('.svg') && !s.includes('badge'));
      const href = c.querySelector('a')?.getAttribute('href') || '';
      return { title, n, o, image: imgs[0] || '', href };
    }));
    for (const p of list) {
      if (!p.title || seen.has(p.title)) continue;
      const d = p.o > p.n ? Math.round(((p.o - p.n) / p.o) * 100) : 0;
      if (p.n > 0 && d > 0 && d < 90) {
        seen.add(p.title);
        items.push({ store: 'Сільпо', title: p.title, oldPrice: p.o, newPrice: p.n, discount: d, image: p.image, url: p.href.startsWith('http') ? p.href : 'https://silpo.ua' + p.href });
      }
    }
  } catch (e) { await logFail('Silpo', page, e); } finally { await page.close(); }
  return items;
}

async function scrapeATB(ctx) {
  const page = await ctx.newPage(), items = [], seen = new Set();
  try {
    await page.goto('https://www.atbmarket.com/promo/economy', { waitUntil: 'domcontentloaded', timeout: 35000 });
    await page.waitForSelector('.catalog-item .product-price__top', { state: 'attached', timeout: 20000 });
    await page.waitForTimeout(1000);
    await closePopups(page);
    await scroll(page);
    await page.waitForTimeout(2000);

    const list = await page.evaluate(() => {
      const cards = Array.from(document.querySelectorAll('.catalog-item'));
      return cards.map(c => {
        const img = c.querySelector('img.catalog-item__img');
        const rawSrc = img?.getAttribute('data-src') || img?.getAttribute('src') || '';
        let image = '';
        if (rawSrc && !rawSrc.startsWith('data:') && !rawSrc.includes('blank')) {
          image = rawSrc.startsWith('http') ? rawSrc : ('https://www.atbmarket.com' + (rawSrc.startsWith('/') ? '' : '/') + rawSrc);
        }
        return {
          title: c.querySelector('.catalog-item__title a')?.innerText?.trim() || '',
          n: parseFloat(c.querySelector('.product-price__top')?.getAttribute('value') || '0'),
          o: parseFloat(c.querySelector('.product-price__bottom')?.getAttribute('value') || '0'),
          image,
          href: c.querySelector('.catalog-item__title a')?.getAttribute('href') || ''
        };
      });
    });

    for (const p of list) {
      if (!p.title || seen.has(p.title)) continue;
      const d = p.o > p.n ? Math.round(((p.o - p.n) / p.o) * 100) : 0;
      if (p.n > 0 && d > 0 && d < 90) {
        seen.add(p.title);
        let finalImg = p.image;
        // Конвертуємо перші 40 картинок АТБ прямо в base64-рядок всередині браузера
        if (p.image && items.length < 40) {
          try {
            const b64 = await page.evaluate(async (imgUrl) => {
              const res = await fetch(imgUrl);
              if (!res.ok) return '';
              const blob = await res.blob();
              return await new Promise((resolve) => {
                const reader = new FileReader();
                reader.onloadend = () => resolve(reader.result);
                reader.onerror = () => resolve('');
                reader.readAsDataURL(blob);
              });
            }, p.image);
            if (b64 && b64.startsWith('data:image')) {
              finalImg = b64;
            }
          } catch (_) {}
        }
        items.push({ store: 'АТБ', title: p.title, oldPrice: p.o, newPrice: p.n, discount: d, image: finalImg, url: 'https://www.atbmarket.com' + p.href });
      }
    }
  } catch (e) { await logFail('ATB', page, e); } finally { await page.close(); }
  return items;
}

async function scrapeFora(ctx) {
  const page = await ctx.newPage(), items = [], seen = new Set();
  try {
    await page.goto('https://fora.ua/all-offers', { waitUntil: 'domcontentloaded', timeout: 35000 });
    await page.waitForSelector('.product-list-item__body .current-integer', { state: 'attached', timeout: 20000 });
    await page.waitForTimeout(1000);
    await closePopups(page);
    await scroll(page);
    const list = await page.evaluate(() => {
      const text = (c, sel) => c.querySelector(sel)?.textContent?.trim() || '';
      const digits = s => s.replace(/\D/g, '');
      return Array.from(document.querySelectorAll('.product-list-item__body')).map(c => {
        // Нова ціна розбита на два елементи: гривні та копійки
        const n = parseFloat(digits(text(c, '.current-integer')) + '.' + (digits(text(c, '.current-fraction')) || '0')) || 0;
        const o = parseFloat(text(c, '.old-integer').replace(/[^\d,.]/g, '').replace(',', '.')) || 0;
        const img = c.querySelector('img.product-list-item__image');
        return {
          title: text(c, '.product-title'),
          n,
          o,
          image: img?.getAttribute('data-src') || img?.getAttribute('src') || '',
          href: c.querySelector('a[href*="/product/"]')?.getAttribute('href') || ''
        };
      });
    });
    for (const p of list) {
      if (!p.title || p.title.length < 4 || seen.has(p.title)) continue;
      const d = p.o > p.n ? Math.round(((p.o - p.n) / p.o) * 100) : 0;
      if (p.n > 0 && d > 0 && d < 90) {
        seen.add(p.title);
        items.push({ store: 'Фора', title: p.title, oldPrice: p.o, newPrice: p.n, discount: d, image: p.image, url: p.href.startsWith('http') ? p.href : 'https://fora.ua' + p.href });
      }
    }
  } catch (e) { await logFail('Fora', page, e); } finally { await page.close(); }
  return items;
}

// Якщо магазин повернув 0 товарів, пробуємо ще (до 3 разів), але не довше
// 2,5 хв від старту: весь workflow обмежений 5 хвилинами
const startedAt = Date.now();
async function withRetry(name, scrape, browser) {
  for (let attempt = 1; ; attempt++) {
    // Щоразу чистий профіль, щоб невдала сесія не псувала наступну спробу
    const ctx = await browser.newContext({
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
      viewport: { width: 1366, height: 768 },
      locale: 'uk-UA'
    });
    const items = await scrape(ctx);
    await ctx.close();
    if (items.length > 0) return items;
    const canRetry = attempt < 3 && Date.now() - startedAt < 150000;
    console.error(name + ': 0 товарів, спроба ' + attempt + (canRetry ? ', повторюю' : ', здаюся'));
    if (!canRetry) return items;
    await new Promise(r => setTimeout(r, 5000));
  }
}

// Якщо магазин так і не відповів, лишаємо його попередні товари (не старші за 2 доби)
const MAX_STALE_MS = 48 * 3600 * 1000;
function readPrevious() {
  try { return JSON.parse(fs.readFileSync('discounts.json', 'utf8')); } catch (_) { return {}; }
}

async function main() {
  const browser = await chromium.launch({ headless: true });
  const [silpo, atb, fora] = [
    await withRetry('Silpo', scrapeSilpo, browser),
    await withRetry('ATB', scrapeATB, browser),
    await withRetry('Fora', scrapeFora, browser)
  ];
  await browser.close();

  const now = Date.now(), prev = readPrevious(), stores = {}, stale = [];
  for (const [store, items] of [['Сільпо', silpo], ['АТБ', atb], ['Фора', fora]]) {
    if (items.length > 0) { stores[store] = now; continue; }
    const at = prev.stores?.[store];
    const old = (prev.items || []).filter(i => i.store === store);
    if (at && old.length > 0 && now - at < MAX_STALE_MS) {
      stores[store] = at;
      stale.push(...old);
      console.error(store + ': показую попередні дані (' + old.length + ')');
    }
  }
  const byDiscount = (a, b) => b.discount - a.discount;
  const all = [...silpo, ...atb, ...fora].sort(byDiscount); // лише свіжі, вони йдуть у Telegram
  const site = [...all, ...stale].sort(byDiscount);
  console.log('Зібрано:', { Silpo: silpo.length, ATB: atb.length, Fora: fora.length });
  fs.writeFileSync('discounts.json', JSON.stringify({ updatedAt: new Date().toLocaleString('uk-UA', { timeZone: 'Europe/Kyiv' }), updatedAtMs: now, stores, count: site.length, items: site }, null, 2));

  if (TG_BOT_TOKEN && TG_CHAT_ID) {
    let matched = all.filter(i => WATCHLIST.some(w => i.title.toLowerCase().includes(w))).slice(0, 15);
    if (matched.length === 0) matched = all.slice(0, 10);

    if (matched.length > 0) {
      const text = '🛒 <b>Актуальні знижки сьогодні:</b>\n\n' + matched.map(
        i => '🔥 <b>' + i.store + '</b> (-' + i.discount + '%): <a href="' + i.url + '">' + i.title + '</a> — <b>' + i.newPrice + ' грн</b>'
      ).join('\n\n');

      try {
        await axios.post('https://api.telegram.org/bot' + TG_BOT_TOKEN + '/sendMessage', {
          chat_id: TG_CHAT_ID,
          text: text,
          parse_mode: 'HTML',
          disable_web_page_preview: true
        });
        console.log('Успішно відправлено в Telegram!');
      } catch (e) {
        console.error('Помилка Telegram:', e.response?.data || e.message);
      }
    }
  }
  process.exit(0);
}

main();
