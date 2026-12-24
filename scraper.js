const fs = require('fs');
const axios = require('axios');
const { chromium } = require('playwright');

const TG_BOT_TOKEN = (process.env.TG_BOT_TOKEN || '').trim();
const TG_CHAT_ID = (process.env.TG_CHAT_ID || '').trim();
const WATCHLIST = ['кава', 'масло', 'сир', 'лосось', 'філе', 'шоколад', 'ковбаса', 'молоко', 'чай', 'олія'];

async function scroll(page) {
  await page.evaluate(() => new Promise(r => {
    let h = 0;
    const t = setInterval(() => {
      window.scrollBy(0, 500);
      h += 500;
      if (h >= 4500) {
        clearInterval(t);
        r();
      }
    }, 300);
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

// 1. NOVUS (перехоплюємо внутрішній JSON-запит мережі з акційними товарами прямо у браузері)
async function scrapeNovus(ctx) {
  const page = await ctx.newPage();
  const items = [];
  const seen = new Set();

  try {
    // Слухаємо відповіді API Zakaz.ua під час відкриття сторінки Novus
    page.on('response', async (response) => {
      try {
        const url = response.url();
        if (url.includes('stores-api.zakaz.ua') && url.includes('/products/') && response.status() === 200) {
          const json = await response.json();
          const results = json.results || [];
          for (const item of results) {
            if (item.discount && item.discount.old_price > item.price && !seen.has(item.title)) {
              const newPrice = item.price / 100;
              const oldPrice = item.discount.old_price / 100;
              const discount = Math.round(((oldPrice - newPrice) / oldPrice) * 100);
              if (discount > 0 && discount < 90) {
                seen.add(item.title);
                items.push({
                  store: 'Novus',
                  title: item.title,
                  oldPrice,
                  newPrice,
                  discount,
                  image: item.img?.s350x350 || item.img?.s200x200 || '',
                  url: item.web_url || ('https://novus.zakaz.ua/uk/products/' + item.ean + '/')
                });
              }
            }
          }
        }
      } catch (_) {}
    });

    await page.goto('https://novus.zakaz.ua/uk/custom-categories/promotions/', { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForTimeout(5000);
    await closePopups(page);
    await scroll(page);
    await page.waitForTimeout(2000);
  } catch (e) {
    console.error('Novus:', e.message);
  } finally {
    await page.close();
  }
  return items;
}

// 2. СІЛЬПО
async function scrapeSilpo(ctx) {
  const page = await ctx.newPage(), items = [], seen = new Set();
  try {
    await page.goto('https://silpo.ua/offers/cinotyzhyky', { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForTimeout(5000);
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
      if (p.n > 0 && d > 0 && d < 85) {
        seen.add(p.title);
        items.push({ store: 'Сільпо', title: p.title, oldPrice: p.o, newPrice: p.n, discount: d, image: p.image, url: p.href.startsWith('http') ? p.href : 'https://silpo.ua' + p.href });
      }
    }
  } catch (e) { console.error('Silpo:', e.message); } finally { await page.close(); }
  return items;
}

// 3. АТБ (зберігаємо фото локально у папку img_atb, щоб сайт не блокувався)
async function scrapeATB(ctx) {
  const page = await ctx.newPage(), items = [], seen = new Set();
  if (!fs.existsSync('img_atb')) fs.mkdirSync('img_atb');

  try {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
    });
    await page.goto('https://www.atbmarket.com/promo/economy', { waitUntil: 'domcontentloaded', timeout: 50000 });
    await page.waitForTimeout(5500);
    await closePopups(page);
    await scroll(page);
    await page.waitForTimeout(1500);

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

    let idx = 0;
    for (const p of list) {
      if (!p.title || seen.has(p.title)) continue;
      const d = p.o > p.n ? Math.round(((p.o - p.n) / p.o) * 100) : 0;
      if (p.n > 0 && d > 0 && d < 85) {
        seen.add(p.title);
        let localImg = p.image;
        // Завантажуємо картинку прямо через сесію браузера АТБ у репозиторій
        if (p.image && idx < 45) {
          try {
            const imgRes = await page.request.get(p.image);
            if (imgRes.ok()) {
              const buf = await imgRes.body();
              const fileName = 'img_atb/atb_' + idx + '.jpg';
              fs.writeFileSync(fileName, buf);
              localImg = './' + fileName;
              idx++;
            }
          } catch (_) {}
        }
        items.push({ store: 'АТБ', title: p.title, oldPrice: p.o, newPrice: p.n, discount: d, image: localImg, url: 'https://www.atbmarket.com' + p.href });
      }
    }
  } catch (e) { console.error('ATB:', e.message); } finally { await page.close(); }
  return items;
}

// 4. ФОРА (перехоплюємо внутрішній API Fozzy Group або парсимо картки)
async function scrapeFora(ctx) {
  const page = await ctx.newPage();
  const items = [];
  const seen = new Set();

  try {
    // Перехоплюємо відповіді каталогу Фори (вона працює на тому ж рушії Fozzy Group, що й Сільпо)
    page.on('response', async (response) => {
      try {
        const url = response.url();
        if ((url.includes('api') || url.includes('catalog')) && response.status() === 200) {
          const contentType = response.headers()['content-type'] || '';
          if (contentType.includes('application/json')) {
            const json = await response.json();
            const products = json.items || json.data?.items || json.products || [];
            if (Array.isArray(products)) {
              for (const item of products) {
                const title = item.title || item.name;
                const newPrice = parseFloat(item.price || item.prices?.price || 0);
                const oldPrice = parseFloat(item.oldPrice || item.prices?.oldPrice || 0);
                if (title && oldPrice > newPrice && newPrice > 0 && !seen.has(title)) {
                  const discount = Math.round(((oldPrice - newPrice) / oldPrice) * 100);
                  if (discount > 0 && discount < 85) {
                    seen.add(title);
                    const img = item.mainImage || item.image || (item.images && item.images[0]) || '';
                    const image = img.startsWith('http') ? img : (img ? 'https://images.silpo.ua/v2/products/300x300/origin/' + img : '');
                    items.push({
                      store: 'Фора',
                      title,
                      oldPrice,
                      newPrice,
                      discount,
                      image,
                      url: item.slug ? 'https://fora.ua/product/' + item.slug : 'https://fora.ua/all-offers'
                    });
                  }
                }
              }
            }
          }
        }
      } catch (_) {}
    });

    await page.goto('https://fora.ua/all-offers', { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForTimeout(5500);
    await closePopups(page);
    await scroll(page);
    await page.waitForTimeout(2000);

    // Якщо через API зібралося мало, дозбираємо зі сторінки
    if (items.length === 0) {
      const domList = await page.evaluate(() => {
        const cards = Array.from(document.querySelectorAll('a[href*="/product/"], [class*="product-card"]'));
        return cards.map(el => {
          const c = el.closest('[class*="product-card"]') || el.parentElement;
          const title = c?.querySelector('[class*="title"], h3')?.innerText?.trim() || '';
          const nums = Array.from(c?.querySelectorAll('*') || [])
            .filter(node => node.children.length === 0 && /[\d]+[.,][\d]{2}/.test(node.innerText) && !node.innerText.includes('по ') && !node.innerText.includes('до '))
            .map(node => parseFloat(node.innerText.replace(/[^\d.,]/g, '').replace(',', '.')))
            .filter(n => !isNaN(n) && n > 5 && n < 20000);
          const unique = [...new Set(nums)];
          const imgs = Array.from(c?.querySelectorAll('img') || []).map(i => i.getAttribute('data-src') || i.src || '').filter(s => s && !s.startsWith('data:') && !s.includes('.svg'));
          const href = (el.tagName === 'A' ? el : c?.querySelector('a'))?.getAttribute('href') || '';
          return { title: title.split('\n')[0], n: unique.length >= 2 ? Math.min(...unique) : 0, o: unique.length >= 2 ? Math.max(...unique) : 0, image: imgs[0] || '', href };
        });
      });

      for (const p of domList) {
        if (!p.title || p.title.length < 4 || seen.has(p.title)) continue;
        const d = p.o > p.n ? Math.round(((p.o - p.n) / p.o) * 100) : 0;
        if (p.n > 0 && d > 0 && d < 85) {
          seen.add(p.title);
          items.push({ store: 'Фора', title: p.title, oldPrice: p.o, newPrice: p.n, discount: d, image: p.image, url: p.href.startsWith('http') ? p.href : 'https://fora.ua' + p.href });
        }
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
