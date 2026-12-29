const SITE = 'https://studora.online';
const DEFAULT_TITLE = 'Sabihub — Study smarter. Go further.';
const DEFAULT_DESCRIPTION = 'Sabihub helps you plan your semester, track your academic progress, prepare for tests, learn with AI, and connect with tutors — all in one academic platform.';

// Only these routes should appear in search results.
const PAGES = {
  landing: { path: '/', title: DEFAULT_TITLE, description: DEFAULT_DESCRIPTION },
  pricing: { path: '/pricing', title: 'Pricing and plans | Sabihub', description: 'Compare Sabihub Basic (free), Student, Pro and Premium plans for AI study help, test preparation and tutoring.' },
  privacy: { path: '/privacy', title: 'Privacy Policy | Sabihub', description: 'How Sabihub collects, uses and protects your data.' },
  terms: { path: '/terms', title: 'Terms of Service | Sabihub', description: 'The terms that apply when you use Sabihub.' },
};

function upsert(selector, tag, attributes) {
  let element = document.head.querySelector(selector);
  if (!element) element = document.head.appendChild(document.createElement(tag));
  Object.entries(attributes).forEach(([key, value]) => element.setAttribute(key, value));
}

export function applySeo(route) {
  const page = PAGES[route];
  const title = page?.title ?? DEFAULT_TITLE;
  const description = page?.description ?? DEFAULT_DESCRIPTION;
  document.title = title;
  upsert('meta[name="description"]', 'meta', { name: 'description', content: description });
  upsert('meta[property="og:title"]', 'meta', { property: 'og:title', content: title });
  upsert('meta[property="og:description"]', 'meta', { property: 'og:description', content: description });
  upsert('meta[name="twitter:title"]', 'meta', { name: 'twitter:title', content: title });
  upsert('meta[name="twitter:description"]', 'meta', { name: 'twitter:description', content: description });
  upsert('meta[name="robots"]', 'meta', { name: 'robots', content: page ? 'index, follow' : 'noindex, nofollow' });
  if (page) {
    upsert('link[rel="canonical"]', 'link', { rel: 'canonical', href: SITE + page.path });
    upsert('meta[property="og:url"]', 'meta', { property: 'og:url', content: SITE + page.path });
  } else {
    document.head.querySelector('link[rel="canonical"]')?.remove();
    document.head.querySelector('meta[property="og:url"]')?.remove();
  }
}
