/* @ds-bundle: {"format":4,"namespace":"Kautions","components":[{"name":"Button"},{"name":"Badge"},{"name":"Icon"},{"name":"Money"},{"name":"Seal"},{"name":"SplitBar"},{"name":"EvidenceCompare"},{"name":"Timeline"},{"name":"AppBar"},{"name":"Banner"},{"name":"Card"},{"name":"Field"},{"name":"Select"},{"name":"Tabs"},{"name":"Stepper"},{"name":"Slider"},{"name":"DataTable"}]} */
(function () {
  var React = window.React;
  var h = React.createElement;

  function cx() {
    return Array.prototype.filter.call(arguments, Boolean).join(' ');
  }

  // One grid (24), one stroke (1.5), round caps and joins.
  var ICONS = {
    seal: ['M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6z', 'M9 12l2 2 4-4'],
    lock: ['M5 11h14v9.5H5z', 'M8 11V8a4 4 0 0 1 8 0v3'],
    split: ['M3.5 12H10', 'M10 12l5-6h5.5', 'M10 12l5 6h5.5'],
    scale: ['M12 4v16', 'M7 20h10', 'M5 8h14', 'M5 8l-3 6.5h6z', 'M19 8l-3 6.5h6z'],
    camera: ['M3.5 8h4L9 5.5h6L16.5 8h4v11.5h-17z', 'M9 13.5a3 3 0 1 0 6 0a3 3 0 1 0-6 0'],
    clock: ['M4 12a8 8 0 1 0 16 0a8 8 0 1 0-16 0', 'M12 8v4l2.5 2'],
    alert: ['M12 4l9 16H3z', 'M12 10v4', 'M12 17.25v.01'],
    check: ['M5 12.5l4.5 4.5L19 7.5'],
    close: ['M6 6l12 12', 'M18 6L6 18'],
    plus: ['M12 5v14', 'M5 12h14'],
    minus: ['M5 12h14'],
    'arrow-right': ['M5 12h14', 'M13 6l6 6-6 6'],
    'chevron-right': ['M9.5 5.5l6.5 6.5-6.5 6.5'],
    offline: ['M7 18.5h9.5a4 4 0 0 0 1-7.9A5.5 5.5 0 0 0 6.6 9.6 4.5 4.5 0 0 0 7 18.5z', 'M3.5 3.5l17 17'],
    retake: ['M20 11a8 8 0 1 0-2.3 6', 'M20 5v6h-6'],
    home: ['M4 11l8-7 8 7', 'M6 9.5V20h12V9.5', 'M10 20v-5h4v5'],
    user: ['M8.5 8a3.5 3.5 0 1 0 7 0a3.5 3.5 0 1 0-7 0', 'M5 20a7 7 0 0 1 14 0'],
    key: ['M4 15a4 4 0 1 0 8 0a4 4 0 1 0-8 0', 'M11 12l8.5-8.5', 'M16 7l2.5 2.5'],
    file: ['M7 3h7l4 4v14H7z', 'M14 3v4h4', 'M10 13h5', 'M10 17h5'],
    hash: ['M9.5 4L7.5 20', 'M16.5 4l-2 16', 'M5 9h15', 'M4 15h15'],
    eye: ['M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z', 'M9.5 12a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0-5 0'],
    message: ['M4 5h16v11H9.5L4 20z'],
    search: ['M4.5 11a6.5 6.5 0 1 0 13 0a6.5 6.5 0 1 0-13 0', 'M16 16l4 4'],
    globe: ['M4 12a8 8 0 1 0 16 0a8 8 0 1 0-16 0', 'M4 12h16', 'M12 4c2.4 2.3 3.5 5 3.5 8s-1.1 5.7-3.5 8c-2.4-2.3-3.5-5-3.5-8s1.1-5.7 3.5-8z'],
    sun: ['M8 12a4 4 0 1 0 8 0a4 4 0 1 0-8 0', 'M12 2.5v2', 'M12 19.5v2', 'M2.5 12h2', 'M19.5 12h2', 'M5.3 5.3l1.4 1.4', 'M17.3 17.3l1.4 1.4', 'M18.7 5.3l-1.4 1.4', 'M6.7 17.3l-1.4 1.4'],
    moon: ['M20.5 13.2A8.5 8.5 0 1 1 10.8 3.5a7 7 0 0 0 9.7 9.7z']
  };
  var DIRECTIONAL = { 'arrow-right': 1, 'chevron-right': 1, retake: 1 };

  function Icon(p) {
    var paths = ICONS[p.name] || [];
    var size = p.size || 20;
    var a11y = p.label ? { role: 'img', 'aria-label': p.label } : { 'aria-hidden': 'true' };
    return h(
      'svg',
      Object.assign(
        {
          width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
          strokeWidth: p.strokeWidth || 1.5, strokeLinecap: 'round', strokeLinejoin: 'round', focusable: 'false',
          className: cx('k-icon', DIRECTIONAL[p.name] && 'k-icon--dir', p.className)
        },
        a11y
      ),
      paths.map(function (d, i) { return h('path', { key: i, d: d }); })
    );
  }
  Icon.names = Object.keys(ICONS);

  function Button(p) {
    var variant = p.variant || 'primary';
    var size = p.size || 'md';
    return h(
      'button',
      {
        type: p.type || 'button', disabled: p.disabled, onClick: p.onClick, 'aria-label': p['aria-label'],
        className: cx('k-btn', 'k-btn--' + variant, 'k-btn--' + size, p.full && 'k-btn--full', !p.children && 'k-btn--icon', p.className)
      },
      p.icon ? h(Icon, { name: p.icon, size: size === 'lg' ? 20 : 18 }) : null,
      p.children ? h('span', null, p.children) : null,
      p.iconAfter ? h(Icon, { name: p.iconAfter, size: 18 }) : null
    );
  }

  var TONE_ICON = { positive: 'check', caution: 'clock', danger: 'alert' };
  function Badge(p) {
    var tone = p.tone || 'neutral';
    var icon = p.icon === null ? null : p.icon || TONE_ICON[tone];
    return h('span', { className: cx('k-badge', 'k-badge--' + tone, p.className) }, icon ? h(Icon, { name: icon, size: 14, strokeWidth: 2 }) : null, p.children);
  }

  function formatMoney(minor, currency, locale, fractions) {
    var digits = new Intl.NumberFormat(locale, { style: 'currency', currency: currency }).resolvedOptions().maximumFractionDigits;
    var major = minor / Math.pow(10, digits);
    var frac = fractions === 'always' ? digits : fractions === 'never' ? 0 : Math.round(major) === major ? 0 : digits;
    return new Intl.NumberFormat(locale, { style: 'currency', currency: currency, minimumFractionDigits: frac, maximumFractionDigits: frac }).format(major);
  }

  function Money(p) {
    var text = formatMoney(p.amount || 0, p.currency || 'NGN', p.locale || 'en-NG', p.fractions || 'auto');
    if (p.signed && p.amount > 0) text = '+' + text;
    return h('span', { className: cx('k-money', 'k-money--' + (p.size || 'md'), p.tone && 'k-money--' + p.tone, p.className) }, text);
  }

  var SEAL = { sealed: ['seal', 'Sealed'], queued: ['clock', 'Saved on this phone'], uploading: ['clock', 'Uploading'], rejected: ['alert', 'Rejected'] };
  function shortHash(x) {
    return x && x.length > 12 ? x.slice(0, 4) + '…' + x.slice(-4) : x;
  }
  function Seal(p) {
    var state = p.state || 'sealed';
    var s = SEAL[state];
    return h(
      'span',
      { className: cx('k-seal', 'k-seal--' + state, p.className), title: p.hash ? 'sha256 ' + p.hash : undefined },
      h(Icon, { name: s[0], size: 14, strokeWidth: 2 }),
      h('span', { className: 'k-seal__word' }, p.label || s[1]),
      p.hash && state !== 'rejected' ? h('span', { className: 'k-seal__hash' }, shortHash(p.hash)) : null,
      p.time ? h('span', { className: 'k-seal__time' }, p.time) : null
    );
  }

  function SplitBar(p) {
    var cur = p.currency || 'NGN';
    var loc = p.locale || 'en-NG';
    var l = p.leftAmount || 0;
    var r = p.rightAmount || 0;
    var both = l + r === 0;
    var lt = p.leftTone || 'returned';
    var rt = p.rightTone || 'held';
    return h(
      'div',
      { className: cx('k-split', p.animate && 'k-split--animate', p.className) },
      h(
        'div',
        { className: 'k-split__bar', role: 'img', 'aria-label': (p.leftLabel || '') + ' ' + formatMoney(l, cur, loc) + ', ' + (p.rightLabel || '') + ' ' + formatMoney(r, cur, loc) },
        h('div', { className: 'k-split__seg k-split__seg--' + lt, style: { flexGrow: both ? 1 : l } }),
        h('div', { className: 'k-split__seg k-split__seg--' + rt, style: { flexGrow: both ? 1 : r } }, rt === 'held' ? h(Icon, { name: 'lock', size: 16 }) : null)
      ),
      h(
        'div',
        { className: 'k-split__legend' },
        h('div', { className: 'k-split__item' }, h(Money, { amount: l, currency: cur, locale: loc, size: p.size || 'lg', className: 'k-split__amt--' + lt }), h('span', { className: 'k-split__label' }, p.leftLabel)),
        h('div', { className: 'k-split__item k-split__item--end' }, h(Money, { amount: r, currency: cur, locale: loc, size: p.size || 'lg', className: 'k-split__amt--' + rt }), h('span', { className: 'k-split__label' }, p.rightLabel))
      )
    );
  }

  function EvidencePanel(side, label) {
    side = side || {};
    return h(
      'figure',
      { className: 'k-stage__panel' },
      h('figcaption', { className: 'k-stage__head' }, h('span', null, label), side.time ? h('span', { className: 'k-stage__time' }, side.time) : null),
      h('div', { className: 'k-stage__media' }, side.src ? h('img', { src: side.src, alt: side.alt || label }) : h('span', null, side.placeholder || 'No capture')),
      h(Seal, { state: side.state || (side.hash ? 'sealed' : 'queued'), hash: side.hash, label: side.sealLabel })
    );
  }
  function EvidenceCompare(p) {
    return h(
      'section',
      { className: cx('k-stage', p.className), 'aria-label': (p.area ? p.area + ': ' : '') + 'evidence comparison' },
      p.area ? h('div', { className: 'k-stage__area' }, p.area) : null,
      p.note
        ? h('div', { className: 'k-stage__note', role: 'note' }, h(Icon, { name: 'alert', size: 18 }), h('div', null, h('strong', null, p.noteTitle || 'Noted at check-in: '), p.note))
        : null,
      h('div', { className: cx('k-stage__grid', p.single && 'k-stage__grid--single') }, EvidencePanel(p.before, p.beforeLabel || 'Check-in'), p.single ? null : EvidencePanel(p.after, p.afterLabel || 'Check-out'))
    );
  }

  var STATE_WORD = { done: 'Completed: ', current: 'Current step: ', upcoming: 'Upcoming: ', blocked: 'Blocked: ' };
  function Timeline(p) {
    var steps = p.steps || [];
    return h(
      'ol',
      { className: cx('k-timeline', 'k-timeline--' + (p.orientation || 'horizontal'), p.className) },
      steps.map(function (s, i) {
        var state = s.state || 'upcoming';
        return h(
          'li',
          { key: i, className: 'k-timeline__step k-timeline__step--' + state, 'aria-current': state === 'current' ? 'step' : undefined },
          h('span', { className: 'k-timeline__mark', 'aria-hidden': 'true' }),
          h('div', { className: 'k-timeline__text' }, h('span', { className: 'k-sr' }, STATE_WORD[state]), h('span', { className: 'k-timeline__label' }, s.label), s.detail ? h('span', { className: 'k-timeline__detail' }, s.detail) : null)
        );
      })
    );
  }


  // The Kautions mark, exact from assets/Logos/kautions-mark.svg. Its colours never change with the theme.
  function Mark(size) {
    return h('svg', { width: size, height: size, viewBox: '0 0 64 64', 'aria-hidden': 'true', className: 'k-mark' },
      h('rect', { width: 64, height: 64, rx: 14, fill: '#0b5d3b' }),
      h('path', { d: 'M32 12l16 6v12c0 11-7 19-16 22-9-3-16-11-16-22V18z', fill: 'none', stroke: '#f6f4ef', strokeWidth: 4, strokeLinejoin: 'round' }),
      h('path', { d: 'M25 32l5 5 10-11', fill: 'none', stroke: '#f2c14e', strokeWidth: 4, strokeLinecap: 'round', strokeLinejoin: 'round' }));
  }

  function AppBar(p) {
    var v = p.variant || 'phone';
    return h('header', { className: cx('k-appbar', 'k-appbar--' + v, p.className) },
      h('div', { className: 'k-appbar__brand' }, Mark(v === 'console' ? 24 : 22), h('span', { className: 'k-appbar__word' }, 'Kautions'),
        p.product ? h('span', { className: 'k-appbar__product' }, p.product) : null),
      p.children ? h('div', { className: 'k-appbar__slot' }, p.children) : null);
  }

  var BANNER_ICON = { neutral: 'seal', positive: 'check', caution: 'alert', danger: 'alert', offline: 'offline' };
  function Banner(p) {
    var tone = p.tone || 'neutral';
    return h('div', { className: cx('k-banner', 'k-banner--' + tone, p.className), role: tone === 'danger' ? 'alert' : 'status' },
      h(Icon, { name: p.icon || BANNER_ICON[tone], size: 20 }),
      h('div', { className: 'k-banner__text' },
        p.title ? h('div', { className: 'k-banner__title' }, p.title) : null,
        p.children ? h('div', { className: 'k-banner__body' }, p.children) : null),
      p.aside ? h('div', { className: 'k-banner__aside' }, p.aside) : null);
  }

  function Card(p) {
    var head = p.title || p.aside;
    return h('section', { className: cx('k-card', 'k-card--' + (p.tone || 'default'), 'k-card--pad-' + (p.padding || 'md'), p.className) },
      head ? h('div', { className: 'k-card__head' }, p.title ? h('h3', { className: 'k-card__title' }, p.title) : h('span'), p.aside || null) : null,
      p.children);
  }

  function Field(p) {
    var auto = React.useId();
    var id = p.id || auto;
    var hintId = id + '-hint';
    var ctrl = {
      id: id, className: 'k-field__control', placeholder: p.placeholder, value: p.value, defaultValue: p.defaultValue,
      required: p.required, inputMode: p.inputMode, disabled: p.disabled, readOnly: p.value !== undefined && !p.onChange,
      'aria-invalid': p.error ? 'true' : undefined, 'aria-describedby': p.hint || p.error ? hintId : undefined,
      onChange: p.onChange ? function (e) { p.onChange(e.target.value, e); } : undefined
    };
    return h('div', { className: cx('k-field', p.error && 'k-field--error', p.className) },
      h('label', { className: 'k-field__label', htmlFor: id }, p.label, p.optional ? h('span', { className: 'k-field__opt' }, 'Optional') : null),
      h('div', { className: 'k-field__box' },
        p.prefix ? h('span', { className: 'k-field__affix' }, p.prefix) : null,
        p.multiline ? h('textarea', Object.assign({ rows: p.rows || 3 }, ctrl)) : h('input', Object.assign({ type: p.type || 'text' }, ctrl)),
        p.suffix ? h('span', { className: 'k-field__affix' }, p.suffix) : null),
      p.error || p.hint ? h('div', { id: hintId, className: 'k-field__hint' }, p.error ? h(Icon, { name: 'alert', size: 14, strokeWidth: 2 }) : null, h('span', null, p.error || p.hint)) : null);
  }

  function Select(p) {
    var auto = React.useId();
    var id = p.id || auto;
    var hintId = id + '-hint';
    return h('div', { className: cx('k-field', 'k-select', p.error && 'k-field--error', p.className) },
      h('label', { className: 'k-field__label', htmlFor: id }, p.label, p.optional ? h('span', { className: 'k-field__opt' }, 'Optional') : null),
      h('div', { className: 'k-field__box' }, h('select', {
        id: id, name: p.name, className: 'k-field__control k-select__control', value: p.value, defaultValue: p.defaultValue,
        required: p.required, disabled: p.disabled, 'aria-invalid': p.error ? 'true' : undefined,
        'aria-describedby': p.hint || p.error ? hintId : undefined,
        onChange: p.onChange ? function (e) { p.onChange(e.target.value, e); } : undefined
      }, (p.options || []).map(function (o) { return h('option', { key: o.value, value: o.value, disabled: o.disabled }, o.label); }))),
      p.error || p.hint ? h('div', { id: hintId, className: 'k-field__hint' }, p.error ? h(Icon, { name: 'alert', size: 14, strokeWidth: 2 }) : null, h('span', null, p.error || p.hint)) : null);
  }

  // Controlled when the parent passes value; it also works on its own, so a mock-up stays interactive.
  function useLocal(value, fallback) {
    var s = React.useState(value !== undefined && value !== null ? value : fallback);
    React.useEffect(function () { if (value !== undefined && value !== null) s[1](value); }, [value]);
    return s;
  }

  function Tabs(p) {
    var items = p.items || [];
    var s = useLocal(p.value, items[0] && items[0].value);
    function pick(v) { s[1](v); if (p.onChange) p.onChange(v); }
    function key(e, i) {
      var d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
      if (!d) return;
      e.preventDefault();
      if (getComputedStyle(e.currentTarget).direction === 'rtl') d = -d;
      var n = (i + d + items.length) % items.length;
      pick(items[n].value);
      var tabs = e.currentTarget.parentNode.querySelectorAll('[role="tab"]');
      if (tabs[n]) tabs[n].focus();
    }
    return h('div', { role: 'tablist', 'aria-label': p.label, className: cx('k-tabs', p.className) },
      items.map(function (it, i) {
        var on = it.value === s[0];
        return h('button', {
          key: it.value, type: 'button', role: 'tab', 'aria-selected': on ? 'true' : 'false', tabIndex: on ? 0 : -1,
          className: cx('k-tab', on && 'k-tab--on'), onClick: function () { pick(it.value); }, onKeyDown: function (e) { key(e, i); }
        }, it.label, it.marker ? h('span', { className: 'k-tab__marker', 'aria-hidden': 'true' }) : null,
          it.marker ? h('span', { className: 'k-sr' }, ' (' + (it.markerLabel || 'flagged') + ')') : null);
      }));
  }

  function Stepper(p) {
    var min = p.min != null ? p.min : 0;
    var max = p.max != null ? p.max : 99;
    var s = useLocal(p.value, min);
    var lid = React.useId();
    function set(n) { n = Math.max(min, Math.min(max, n)); s[1](n); if (p.onChange) p.onChange(n); }
    return h('div', { className: cx('k-stepper', p.className) },
      h('div', { className: 'k-stepper__text' }, h('span', { className: 'k-stepper__label', id: lid }, p.label), p.hint ? h('span', { className: 'k-stepper__hint' }, p.hint) : null),
      h('div', { className: 'k-stepper__ctrl', role: 'group', 'aria-labelledby': lid },
        h(Button, { variant: 'secondary', icon: 'minus', 'aria-label': 'Decrease ' + p.label, disabled: s[0] <= min, onClick: function () { set(s[0] - 1); } }),
        h('output', { className: 'k-stepper__value', 'aria-live': 'polite' }, s[0]),
        h(Button, { variant: 'secondary', icon: 'plus', 'aria-label': 'Increase ' + p.label, disabled: s[0] >= max, onClick: function () { set(s[0] + 1); } })));
  }

  function Slider(p) {
    var min = p.min || 0;
    var max = p.max != null ? p.max : 100;
    var s = useLocal(p.value, min);
    var id = React.useId();
    function show(n) { return p.currency ? formatMoney(n, p.currency, p.locale || 'en-NG') : String(n); }
    return h('div', { className: cx('k-slider', p.className) },
      h('div', { className: 'k-slider__head' }, h('label', { htmlFor: id, className: 'k-slider__label' }, p.label), h('output', { htmlFor: id, className: 'k-slider__value' }, show(s[0]))),
      h('input', {
        id: id, type: 'range', min: min, max: max, step: p.step || 1, value: s[0], className: 'k-slider__input',
        'aria-valuetext': show(s[0]), onChange: function (e) { var n = Number(e.target.value); s[1](n); if (p.onChange) p.onChange(n); }
      }),
      p.showRange === false ? null : h('div', { className: 'k-slider__range', 'aria-hidden': 'true' }, h('span', null, show(min)), h('span', null, show(max))));
  }

  function cell(c, r, p) {
    var v = c.render ? c.render(r) : r[c.key];
    if (c.type === 'money') return h(Money, { amount: v, currency: r.currency || p.currency || 'NGN', locale: p.locale || 'en-NG' });
    if (c.type === 'badge') return v ? h(Badge, { tone: v.tone }, v.label) : null;
    return v;
  }
  function DataTable(p) {
    var cols = p.columns || [];
    var rows = p.rows || [];
    return h('div', { className: cx('k-table-wrap', p.className) },
      h('table', { className: cx('k-table', p.dense && 'k-table--dense') },
        p.caption ? h('caption', { className: 'k-sr' }, p.caption) : null,
        h('thead', null, h('tr', null, cols.map(function (c) {
          return h('th', { key: c.key, scope: 'col', className: cx((c.align === 'end' || c.type === 'money') && 'k-table__end'), style: c.width ? { width: c.width } : undefined }, c.label);
        }))),
        h('tbody', null, rows.map(function (r, i) {
          var rid = r.id != null ? r.id : i;
          return h('tr', { key: rid, className: cx(p.selected != null && p.selected === rid && 'k-table__row--on') },
            cols.map(function (c) {
              return h('td', { key: c.key, className: cx((c.align === 'end' || c.type === 'money') && 'k-table__end', c.mono && 'k-table__mono') }, cell(c, r, p));
            }));
        }))));
  }

  window.Kautions = {
    Button: Button, Badge: Badge, Icon: Icon, Money: Money, Seal: Seal,
    SplitBar: SplitBar, EvidenceCompare: EvidenceCompare, Timeline: Timeline,
    AppBar: AppBar, Banner: Banner, Card: Card, Field: Field, Select: Select, Tabs: Tabs, Stepper: Stepper, Slider: Slider, DataTable: DataTable,
    formatMoney: formatMoney
  };
})();
