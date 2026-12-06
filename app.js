const source = document.querySelector('#source');
const results = document.querySelector('#results');
const status = document.querySelector('#status');
const download = document.querySelector('#download');
const submit = document.querySelector('button[type="submit"]');
const measurement = document.querySelector('#measurement');
const digits = new Intl.NumberFormat('fa-IR', { maximumFractionDigits: 2 });
let report;

const demo = '<main dir="rtl" style="width:620px;background:white;padding:16px"><input placeholder="جستجو"><p style="color:#aaa">ارسال رایگان</p></main>';
const before = '<header dir="rtl"><input class="search-input" placeholder="جستجو در دیجی‌کالا (نام کالا، برند یا مدل)..."></header>';
const after = '<header dir="rtl"><label for="store-search">جستجوی کالا</label> <input id="store-search" class="search-input" placeholder="نام کالا، برند یا مدل"></header>';

function sandboxMarkup(html) {
  const parsed = document.createElement('template');
  parsed.innerHTML = html;
  for (const element of parsed.content.querySelectorAll('script, iframe, frame, object, embed, link, meta, base, template, svg, math, audio, video, source')) {
    element.remove();
  }
  const preserved = /^(?:id|class|style|dir|lang|type|role|for|hidden|inert|title|placeholder|width|height|aria-[a-z-]+)$/i;
  for (const element of parsed.content.querySelectorAll('*')) {
    for (const name of element.getAttributeNames()) {
      if (!preserved.test(name)) element.removeAttribute(name);
    }
  }
  return '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; form-action \'none\'; base-uri \'none\'">' + parsed.innerHTML;
}

function color(value) {
  const match = /^rgba?\((\d+), (\d+), (\d+)(?:, ([\d.]+))?\)$/.exec(value);
  return match && [Number(match[1]), Number(match[2]), Number(match[3]), Number(match[4] ?? 1)];
}

function luminance(rgb) {
  const linear = rgb.slice(0, 3).map(channel => {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722;
}

function contrast(element, style, view) {
  const foreground = color(style.color);
  if (!foreground || foreground[3] !== 1) return null;
  let background;
  for (let ancestor = element; ancestor; ancestor = ancestor.parentElement) {
    const computed = view.getComputedStyle(ancestor);
    if (computed.backgroundImage !== 'none' || computed.opacity !== '1' || computed.mixBlendMode !== 'normal') return null;
    if (background) continue;
    const candidate = color(computed.backgroundColor);
    if (!candidate || (candidate[3] > 0 && candidate[3] < 1)) return null;
    if (candidate[3] === 1) background = candidate;
  }
  const values = [luminance(foreground), luminance(background ?? [255, 255, 255])];
  return (Math.max(...values) + 0.05) / (Math.min(...values) + 0.05);
}

function description(element) {
  const className = element.classList[0];
  return element.localName + (element.id ? '#' + element.id : className ? '.' + className : '');
}

function inspect(frame, width) {
  const doc = frame.contentDocument;
  const view = frame.contentWindow;
  const issues = [];
  const viewport = doc.documentElement.clientWidth;
  const overflow = doc.documentElement.scrollWidth - viewport;
  if (overflow > 1) {
    const elements = [...doc.body.querySelectorAll('*')].filter(el => {
      const rect = el.getBoundingClientRect();
      return rect.width && (rect.right > viewport + 1 || rect.left < -1);
    });
    const culprit = elements.find(el => !elements.includes(el.parentElement));
    issues.push({
      title: 'بیرون‌زدگی افقی صفحه',
      element: culprit ? description(culprit) : 'html',
      detail: digits.format(overflow) + ' پیکسل اسکرول افقی در صفحه دیده شد.',
      fix: 'عرض ثابت را بررسی کن و در صورت امکان از max-width: 100% استفاده کن.'
    });
  }

  for (const element of doc.body.querySelectorAll('*')) {
    if (element.closest('[inert], [aria-hidden="true"]') || !element.getClientRects().length) continue;
    const style = view.getComputedStyle(element);
    if (style.visibility !== 'visible') continue;
    if (element.matches('input:not([type=hidden],[type=submit],[type=reset],[type=button],[type=image]), select, textarea')) {
      const labelledBy = (element.getAttribute('aria-labelledby') ?? '').trim().split(/\s+/);
      const hasLabel = labelledBy.some(id => doc.getElementById(id)?.textContent.trim()) ||
        element.getAttribute('aria-label')?.trim() ||
        [...element.labels].some(label => label.textContent.trim()) ||
        element.getAttribute('title')?.trim();
      if (!hasLabel) issues.push({
        title: 'ورودی بدون برچسب مشخص',
        element: description(element),
        detail: 'برای این ورودی برچسب متنی یا نام صریح پیدا نشد.',
        fix: 'به ورودی یک id یکتا بده و یک label با for همسان اضافه کن.'
      });
    }
    if (![...element.childNodes].some(node => node.nodeType === 3 && node.textContent.trim())) continue;
    const ratio = contrast(element, style, view);
    const large = parseFloat(style.fontSize) >= 24 ||
      (parseFloat(style.fontSize) >= 18.67 && Number(style.fontWeight) >= 700);
    const threshold = large ? 3 : 4.5;
    if (ratio !== null && ratio < threshold) issues.push({
      title: 'کنتراست پایین متن',
      element: description(element),
      detail: 'نسبت اندازه‌گیری‌شده ' + digits.format(ratio) + ' به ۱ است. حد بررسی ' + digits.format(threshold) + ' به ۱ است.',
      fix: 'رنگ متن یا پس‌زمینه را تغییر بده و دوباره بررسی کن.'
    });
  }
  return { width, viewport, issues };
}

async function measure(markup, width) {
  const frame = document.createElement('iframe');
  frame.setAttribute('sandbox', 'allow-same-origin');
  frame.title = 'محیط بررسی';
  frame.style.width = width + 'px';
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Preview timed out')), 5000);
      frame.addEventListener('load', () => {
        clearTimeout(timer);
        resolve();
      }, { once: true });
      frame.srcdoc = markup;
      measurement.append(frame);
    });
    return inspect(frame, width);
  } finally {
    frame.remove();
  }
}

function add(parent, tag, content) {
  const element = document.createElement(tag);
  element.textContent = content;
  parent.append(element);
  return element;
}

function render(report) {
  for (const { width, issues } of report.views) {
    const card = add(results, 'article', '');
    card.className = 'card';
    add(card, 'h2', (width < 700 ? 'موبایل' : 'دسکتاپ') + ' · ' + digits.format(width) + ' پیکسل');
    add(card, 'p', issues.length ? digits.format(issues.length) + ' یافته' : 'در این سه بررسی موردی پیدا نشد.');
    for (const issue of issues) {
      const row = add(card, 'div', '');
      row.className = 'issue';
      add(row, 'h3', issue.title);
      add(row, 'code', issue.element);
      add(row, 'p', issue.detail);
      add(row, 'p', issue.fix);
    }
  }
}

async function run(html) {
  if (!html.trim() || submit.disabled) return;
  submit.disabled = true;
  download.disabled = true;
  results.replaceChildren();
  status.textContent = 'در حال بررسی…';
  try {
    const markup = sandboxMarkup(html);
    const views = await Promise.all([390, 1280].map(width => measure(markup, width)));
    report = { createdAt: new Date().toISOString(), mode: 'static-html', views };
    render(report);
    download.disabled = false;
    status.textContent = 'بررسی در دو اندازه انجام شد.';
  } catch {
    status.textContent = 'پیش‌نمایش آماده نشد. دوباره امتحان کن.';
  } finally {
    submit.disabled = false;
  }
}

document.querySelector('#audit').addEventListener('submit', event => {
  event.preventDefault();
  run(source.value);
});

for (const [id, markup] of Object.entries({ sample: demo, before, after })) {
  document.querySelector('#' + id).addEventListener('click', () => {
    if (submit.disabled) return;
    source.value = markup;
    run(markup);
  });
}

download.addEventListener('click', () => {
  const url = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'websanj-report.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});
