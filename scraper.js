const fs = require('fs');
const axios = require('axios');
const { chromium } = require('playwright');

const TG_BOT_TOKEN = (process.env.TG_BOT_TOKEN || '').trim();
const TG_CHAT_ID = (process.env.TG_CHAT_ID || '').trim();
const WATCHLIST = ['кава', 'масло', 'сир', 'лосось', 'філе', 'шоколад', 'ковбаса', 'молоко', 'чай', 'олія'];

// Повільна плавна прокрутка, щоб встигли підвантажитися всі фотографії (lazy-load)
async function scroll(page) {
  await page.evaluate(() => new Promise(r => {
    let h = 0;
    const t = setInterval(() => {
      window.scrollBy(0, 400);
      h += 400;
      if (h >= 4800) {
        clearInterval(t);
        r();
      }
    }, 350);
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

async function scrapeNovus(ctx) {
  const page = await ctx.newPage(), items = [], seen = new Set();
  try {
    await page.goto('https://novus.zakaz.ua/uk/promotions/', { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForTimeout(5000);
    await closePopups(page);
    await scroll(page);
    await page.waitForTimeout(2000);

    const list = await page.evaluate(() => {
      const links = Array.from(document.querySelectorAll('a[href*="/products/"]'));
      return links.map(a => {
        const card = a.closest('div[class*="Tile"], div[class*="card"], li') || a.parentElement;
        const title = card?.querySelector('[class*="title"], h3, h4')?.innerText?.trim() || a.innerText?.trim() || '';
        const nums = Array.from(card?.querySelectorAll('*') || [])
          .filter(el => el.children.length === 0 && /[\d]+[.,][\d]{2}/.test(el.innerText) && !el.innerText.includes('по ') && !el.innerText.includes('з '))
          .map(el => parseFloat(el.innerText.replace(/[^\d.,]/g, '').replace(',', '.')))
          .filter(n => n > 5 && n < 20000);
        const unique = [...new Set(nums)];
        const imgs = Array.from(card?.querySelectorAll('img') || [])
          .map(i => i.getAttribute('data-src') || i.src || '')
          .filter(s => s && !s.startsWith('data:') && !s.includes('.svg'));
        return {
          title: title.split('\n')[0],
          n: unique.length >= 2 ? Math.min(...unique) : 0,
          o: unique.length >= 2 ? Math.max(...unique) : 0,
          image: imgs[0] || '',
          href: a.getAttribute('href') || ''
        };
      });
    });

    for (const p of list) {
      if (!p.title || p.title.length < 4 || seen.has(p.title)) continue;
      const d = p.o > p.n ? Math.round(((p.o - p.n) / p.o) * 100) : 0;
      if (p.n > 0 && d > 0 && d < 85) {
        seen.add(p.title);
        items.push({ store: 'Novus', title: p.title, oldPrice: p.o, newPrice: p.n, discount: d, image: p.image, url: p.href.startsWith('http') ? p.href : 'https://novus.zakaz.ua' + p.href });
      }
    }
  } catch (e) { console.error('Novus:', e.message); } finally { await page.close(); }
  return items;
}

async function scrapeSilpo(ctx) {
  const page = await ctx.newPage(), items = [], seen = new Set();
  try {
    await page.goto('https://silpo.ua/offers/cinotyzhyky', { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForTimeout(5000);
    await closePopups(page);
    await scroll(page);
    await page.waitForTimeout(2000);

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
      if (p.n > 0 && d > 0 && d < 85) {
        seen.add(p.title);
        items.push({ store: 'Сільпо', title: p.title, oldPrice: p.o, newPrice: p.n, discount: d, image: p.image, url: p.href.startsWith('http') ? p.href : 'https://silpo.ua' + p.href });
      }
    }
  } catch (e) { console.error('Silpo:', e.message); } finally { await page.close(); }
  return items;
}

async function scrapeATB(ctx) {
  const page = await ctx.newPage(), items = [], seen = new Set();
  try {
    // Додаткове маскування від Cloudflare на серверах GitHub
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
    });
    await page.goto('https://www.atbmarket.com/promo/economy', { waitUntil: 'networkidle', timeout: 50000 });
    await page.waitForTimeout(6000);
    await closePopups(page);
    await scroll(page);
    await page.waitForTimeout(2000);

    const list = await page.evaluate(() => Array.from(document.querySelectorAll('.catalog-item')).map(c => {
      const img = c.querySelector('.catalog-item__img img');
      const candidates = [img?.getAttribute('data-src'), img?.getAttribute('data-original'), img?.getAttribute('src')];
      const rawImg = candidates.find(s => s && !s.startsWith('data:') && !s.includes('blank') && !s.includes('lazy')) || '';
      return {
        title: c.querySelector('.catalog-item__title a')?.innerText?.trim() || '',
        n: parseFloat(c.querySelector('.product-price__top')?.getAttribute('value') || '0'),
        o: parseFloat(c.querySelector('.product-price__bottom')?.getAttribute('value') || '0'),
        image: rawImg ? new URL(rawImg, location.origin).href : '',
        href: c.querySelector('.catalog-item__title a')?.getAttribute('href') || ''
      };
    }));

    for (const p of list) {
      if (!p.title || seen.has(p.title)) continue;
      const d = p.o > p.n ? Math.round(((p.o - p.n) / p.o) * 100) : 0;
      if (p.n > 0 && d > 0 && d < 85) {
        seen.add(p.title);
        items.push({ store: 'АТБ', title: p.title, oldPrice: p.o, newPrice: p.n, discount: d, image: p.image, url: 'https://www.atbmarket.com' + p.href });
      }
    }
  } catch (e) { console.error('ATB:', e.message); } finally { await page.close(); }
  return items;
}

async function scrapeFora(ctx) {
  const page = await ctx.newPage(), items = [], seen = new Set();
  try {
    await page.goto('https://fora.ua/all-offers', { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForTimeout(5000);
    await closePopups(page);
    await scroll(page);
    await page.waitForTimeout(2000);

    const list = await page.evaluate(() => {
      const cards = Array.from(document.querySelectorAll('.product-card, [data-testid="product-card"]'));
      return cards.map(c => {
        const title = c.querySelector('.product-card__title, [class*="title"], h3')?.innerText?.trim() || '';
        // Шукаємо ціни лише у блоках з класом price, ігноруючи дати акцій
        const nums = Array.from(c.querySelectorAll('[class*="price"]'))
          .filter(node => !node.innerText.includes('по ') && !node.innerText.includes('до '))
          .map(node => parseFloat(node.innerText.replace(/[^\d.,]/g, '').replace(',', '.')))
          .filter(n => !isNaN(n) && n > 5 && n < 20000);
        const unique = [...new Set(nums)];
        const imgs = Array.from(c.querySelectorAll('img'))
          .map(i => i.getAttribute('data-src') || i.src || '')
          .filter(s => s && !s.startsWith('data:') && !s.includes('.svg') && !s.includes('placeholder'));
        const href = c.querySelector('a')?.getAttribute('href') || '';
        return {
          title: title.split('\n')[0],
          n: unique.length >= 2 ? Math.min(...unique) : 0,
          o: unique.length >= 2 ? Math.max(...unique) : 0,
          image: imgs[0] || '',
          href
        };
      });
    });

    for (const p of list) {
      if (!p.title || p.title.length < 4 || seen.has(p.title)) continue;
      const d = p.o > p.n ? Math.round(((p.o - p.n) / p.o) * 100) : 0;
      if (p.n > 0 && d > 0 && d < 85) {
        seen.add(p.title);
        items.push({ store: 'Фора', title: p.title, oldPrice: p.o, newPrice: p.n, discount: d, image: p.image, url: p.href.startsWith('http') ? p.href : 'https://fora.ua' + p.href });
      }
    }
  } catch (e) { console.error('Fora:', e.message); } finally { await page.close(); }
  return items;
}

async function main() {
  const browser = await chromium.launch({
    headless: true,
    args: ['--disable-blink-features=AutomationControlled', '--no-sandbox']
  });
  const ctx = await browser.newContext({
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
    viewport: { width: 1440, height: 900 },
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
