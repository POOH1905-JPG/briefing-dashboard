/**
 * BRIEFING — Vercel Serverless RSS Proxy
 * Place this file at: /api/rss.js in your Vercel project
 *
 * GET /api/rss?url=<feed>          → fetch one feed, returns JSON array
 * GET /api/rss?urls=url1,url2,...  → fetch many feeds, returns {feeds:[...]}
 * GET /api/rss?health=1            → health check
 */

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Cache-Control', 's-maxage=180, stale-while-revalidate=60');

  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });

  const { url, urls, health } = req.query;

  try {
    if (health) return res.status(200).json({ status: 'ok', time: new Date().toISOString() });

    if (url) {
      const items = await fetchFeed(decodeURIComponent(url));
      return res.status(200).json(items);
    }

    if (urls) {
      const list = decodeURIComponent(urls).split(',').map(u => u.trim()).filter(Boolean);
      if (list.length > 60) return res.status(400).json({ error: 'Max 60 URLs' });
      const results = await Promise.allSettled(list.map(u => fetchFeed(u)));
      const feeds = results.map((r, i) => ({
        url: list[i],
        ok: r.status === 'fulfilled',
        items: r.status === 'fulfilled' ? r.value : [],
        error: r.status === 'rejected' ? String(r.reason) : null,
      }));
      return res.status(200).json({ feeds, fetchedAt: new Date().toISOString() });
    }

    return res.status(400).json({ error: 'Provide ?url= or ?urls=' });
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
}

async function fetchFeed(feedUrl) {
  const controller = new AbortController();
  const t = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(feedUrl, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'Briefing/1.0 RSS Reader',
        'Accept': 'application/rss+xml,application/atom+xml,application/xml,text/xml,*/*',
      },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = await res.text();
    return parse(text);
  } finally {
    clearTimeout(t);
  }
}

function parse(xml) {
  const isAtom = /xmlns="http:\/\/www\.w3\.org\/2005\/Atom"/.test(xml);
  const re = isAtom ? /<entry>([\s\S]*?)<\/entry>/g : /<item>([\s\S]*?)<\/item>/g;
  const items = [];
  let m;
  while ((m = re.exec(xml)) !== null && items.length < 15) {
    const b = m[1];
    const item = {
      title:   clean(tag(b, 'title')),
      link:    link(b, isAtom),
      summary: clean(tag(b, isAtom ? 'summary' : 'description') || tag(b, 'content')),
      pubDate: date(b, isAtom),
      image:   image(b),
    };
    if (item.title) items.push(item);
  }
  return items;
}

function tag(t, name) {
  const cd = new RegExp(`<${name}[^>]*>\\s*<!\\[CDATA\\[([\\s\\S]*?)\\]\\]>`, 'i');
  const cm = t.match(cd);
  if (cm) return cm[1].trim();
  const re = new RegExp(`<${name}[^>]*>([\\s\\S]*?)<\\/${name}>`, 'i');
  const m = t.match(re);
  return m ? m[1].trim() : '';
}

function link(b, isAtom) {
  if (isAtom) {
    const m = b.match(/<link[^>]+href=["']([^"']+)["']/i);
    if (m) return m[1];
  }
  const h = b.match(/<link[^>]+href=["']([^"']+)["']/i);
  if (h) return h[1];
  const t = b.match(/<link>([^<]+)<\/link>/i);
  if (t) return t[1].trim();
  const g = b.match(/<guid[^>]*>([^<]+)<\/guid>/i);
  if (g && g[1].startsWith('http')) return g[1].trim();
  return '';
}

function date(b, isAtom) {
  if (isAtom) {
    const m = b.match(/<updated>([^<]+)<\/updated>/i) || b.match(/<published>([^<]+)<\/published>/i);
    return m ? m[1].trim() : '';
  }
  const m = b.match(/<pubDate>([^<]+)<\/pubDate>/i);
  return m ? m[1].trim() : '';
}

function image(b) {
  const mc = b.match(/<media:content[^>]+url=["']([^"']+\.(jpg|jpeg|png|webp)[^"']*)["']/i);
  if (mc) return mc[1];
  const mt = b.match(/<media:thumbnail[^>]+url=["']([^"']+)["']/i);
  if (mt) return mt[1];
  const enc = b.match(/<enclosure[^>]+type=["']image[^"']*["'][^>]+url=["']([^"']+)["']/i)
            || b.match(/<enclosure[^>]+url=["']([^"']+)["'][^>]+type=["']image/i);
  if (enc) return enc[1];
  const img = b.match(/<img[^>]+src=["']([^"']+\.(jpg|jpeg|png|webp)[^"']*)["']/i);
  if (img) return img[1];
  return null;
}

function clean(s) {
  if (!s) return '';
  return s
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#039;|&apos;/g, "'").replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/\s+/g, ' ').trim().slice(0, 500);
}
