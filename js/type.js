// Smooth typing: while a text box has focus, its text is drawn by an overlay
// so new letters can settle in and the caret can glide instead of jumping.
// The real input stays underneath and keeps doing all the work (typing,
// selection, paste, IME, autofill); only its painted text and caret are hidden.

const TEXTY = 'input:not([type]),input[type=text],input[type=search],input[type=email],input[type=url],textarea';
const COPY = ['fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'letterSpacing', 'lineHeight', 'textAlign', 'textTransform', 'wordSpacing', 'textIndent',
  'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth', 'boxSizing', 'tabSize'];
const esc = s => s.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

let cur = null;

function attach(el, onKey) {
  if (cur?.el === el) return;
  detach();
  const cs = getComputedStyle(el);
  const color = cs.color, area = el.tagName === 'TEXTAREA';
  const mir = document.createElement('div');
  mir.className = 'st-mir'; mir.setAttribute('aria-hidden', 'true');
  for (const k of COPY) mir.style[k] = cs[k];
  mir.style.color = color;
  mir.style.whiteSpace = area ? 'pre-wrap' : 'pre';
  mir.style.overflowWrap = area ? 'break-word' : 'normal';
  if (!area) { mir.style.display = 'flex'; mir.style.alignItems = 'center'; }
  mir.innerHTML = '<div class="st-txt"></div><i class="st-car"></i>';
  el.after(mir);
  const txt = mir.firstChild, car = mir.lastChild;
  let prev = el.value, raf = 0, lastEnd = -1, lastStart = -1;

  const place = () => {
    const op = mir.offsetParent || document.body;
    const r = el.getBoundingClientRect(), o = op.getBoundingClientRect();
    Object.assign(mir.style, {
      left: r.left - o.left - op.clientLeft + op.scrollLeft + 'px', top: r.top - o.top - op.clientTop + op.scrollTop + 'px',
      width: r.width + 'px', height: r.height + 'px',
    });
    // textareas lose width to a scrollbar; match the real text width
    if (area) txt.style.width = el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) + 'px';
  };

  const draw = (typed) => {
    const v = el.value;
    let a = 0; while (a < v.length && a < prev.length && v[a] === prev[a]) a++;
    let b = 0; while (b < v.length - a && b < prev.length - a && v[v.length - 1 - b] === prev[prev.length - 1 - b]) b++;
    const added = typed && v.length >= prev.length ? v.slice(a, v.length - b) : '';
    const end = el.selectionEnd ?? v.length, start = el.selectionStart ?? end;
    // text with a marker at the caret; fresh letters get the settle-in animation
    const fresh = added && added.length <= 24 && !calm() ? [a, a + added.length] : [0, 0];
    let html = '';
    const seg = (s, e) => { if (s >= e) return; if (e <= fresh[0] || s >= fresh[1]) html += esc(v.slice(s, e)); else {
      const fs = Math.max(s, fresh[0]), fe = Math.min(e, fresh[1]);
      html += esc(v.slice(s, fs)) + [...v.slice(fs, fe)].map(ch => ch === '\n' ? '\n' : `<span class="st-n">${esc(ch)}</span>`).join('') + esc(v.slice(fe, e));
    } };
    seg(0, end); html += '<span class="st-m">\u200b</span>'; seg(end, v.length);
    if (area && v.endsWith('\n')) html += ' ';
    txt.innerHTML = html;
    prev = v; lastEnd = end; lastStart = start;
    sync(start !== end, !!added);
  };

  const sync = (sel, bump) => {
    txt.style.transform = `translate(${-el.scrollLeft}px,${-el.scrollTop}px)`;
    const m = txt.querySelector('.st-m');
    if (!m) return;
    const lh = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.3;
    const x = m.offsetLeft + txt.offsetLeft - el.scrollLeft, y = m.offsetTop + txt.offsetTop - el.scrollTop;
    const h = Math.min(lh, parseFloat(cs.fontSize) * 1.35);
    car.style.height = h + 'px';
    car.style.transform = `translate(${x}px,${y + (m.offsetHeight - h) / 2}px)`;
    car.classList.toggle('hide', sel);
    if (bump) { car.classList.remove('bump'); void car.offsetWidth; car.classList.add('bump'); }
  };

  const onInput = e => { draw(true); if (e.inputType?.startsWith('insert') && onKey) onKey(); };
  const onSel = () => { if (document.activeElement === el) { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => { if (el.value !== prev || el.selectionEnd !== lastEnd) draw(false); else if (el.selectionStart !== lastStart) { lastStart = el.selectionStart; sync(el.selectionStart !== el.selectionEnd, false); } }); } };
  const onScroll = () => sync(el.selectionStart !== el.selectionEnd, false);
  const onLayout = () => { place(); onScroll(); };
  el.addEventListener('input', onInput);
  el.addEventListener('scroll', onScroll);
  document.addEventListener('selectionchange', onSel);
  addEventListener('resize', onLayout);
  addEventListener('scroll', onLayout, true);
  const ro = new ResizeObserver(onLayout); ro.observe(el);

  place();
  el.classList.add('st-on');
  draw(false);
  cur = {
    el, update: () => { place(); if (el.value !== prev) draw(false); else onScroll(); },
    off() {
      el.removeEventListener('input', onInput); el.removeEventListener('scroll', onScroll);
      document.removeEventListener('selectionchange', onSel);
      removeEventListener('resize', onLayout); removeEventListener('scroll', onLayout, true);
      ro.disconnect(); cancelAnimationFrame(raf);
      el.classList.remove('st-on'); mir.remove();
    },
  };
}

function detach() { cur?.off(); cur = null; }

// Turn it on for the whole page. onKey runs for each typed letter (sound).
export function smoothTyping(onKey) {
  document.addEventListener('focusin', e => {
    const el = e.target;
    if (el.matches?.(TEXTY) && !el.readOnly && !el.disabled && !el.closest('[data-no-smooth]')) attach(el, onKey);
  });
  document.addEventListener('focusout', e => { if (cur && e.target === cur.el) detach(); });
  // value set from code (quick-add clearing, autofill) does not fire input
  setInterval(() => { if (cur && cur.el.isConnected && document.activeElement === cur.el) { const m = cur.el.nextElementSibling; if (m?.classList.contains('st-mir')) cur.update(); } else if (cur && !cur.el.isConnected) detach(); }, 400);
}
