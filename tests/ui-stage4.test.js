import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import postcss from 'postcss';

const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const layers = ['base', 'home', 'table', 'commerce', 'overlays'];
const order = ['tokens.css', ...layers.map(name => `styles/${name}.css`)];
const sheets = order.map(file => ({file, root: postcss.parse(read('src/' + file))}));
const normalize = text => text.replace(/\s+/g, '');

// Resolve the source-order declarations for an exact selector. This exercises
// component media branches, not browser pixel layout or computed specificity.
function matches(query, width, height, forcedColors = 'none') {
  return query.split(',').some(branch => [...branch.matchAll(/\(([^)]+)\)/g)].every(([, condition]) => {
    const [feature, value] = condition.split(':').map(s => s.trim());
    if (feature === 'orientation') return value === (width > height ? 'landscape' : 'portrait');
    if (feature === 'max-width') return width <= parseFloat(value);
    if (feature === 'min-width') return width >= parseFloat(value);
    if (feature === 'max-height') return height <= parseFloat(value);
    if (/^width > /.test(feature)) return width > parseFloat(feature.slice(8));
    if (feature === 'prefers-reduced-motion') return false;
    if (feature === 'forced-colors') return value === forcedColors;
    throw new Error('Unhandled media condition: ' + condition);
  }));
}
function declarations(selector, viewport) {
  const result = {};
  for (const {root} of sheets) root.walkRules(rule => {
    if (normalize(rule.selector) !== normalize(selector)) return;
    for (let parent = rule.parent; parent; parent = parent.parent) {
      if (parent.type === 'atrule' && parent.name === 'media' && !matches(parent.params, ...viewport)) return;
    }
    rule.walkDecls(d => { result[d.prop] = d.value; });
  });
  return result;
}

test('UI uses the nine font steps and standard weights, with a scalable rename input', () => {
  const steps = new Set([11,12,13,14,16,18,20,24,32].flatMap(n => [n+'px',`var(--font-size-${n})`]));
  for (const {file, root} of sheets) {
    root.walkDecls('font-size', d => {
      const scalableInput = d.parent.selector === '#rename-input' && d.value === 'max(1rem, 1em)';
      assert.ok(steps.has(d.value) || d.value === 'inherit' || scalableInput, `${file}: ${d.parent.selector} ${d.value}`);
    });
    root.walkDecls('font-weight', d => assert.ok(/^(?:[4-8]00|var\(--font-weight-[4-8]00\))$/.test(d.value), `${file}: ${d.value}`));
    root.walkDecls('font', d => assert.equal(d.value, 'inherit', 'shorthand cannot hide another font scale'));
  }
  assert.equal(declarations('.chat-report', [390,844])['font-size'], 'var(--font-size-12)');
  assert.equal(declarations('.chat-preview span', [390,844])['font-size'], '12px');
  assert.equal(declarations('#rename-input', [390,844])['font-size'], 'max(1rem, 1em)');
  assert.equal(declarations('#rename-input', [390,844])['min-height'], '44px');
  assert.equal(declarations('.hand-limit-alert', [390,844])['font-size'], 'var(--font-size-11)');
});

test('icons share one sizing/stroke owner and the design records retain 180ms motion', () => {
  const values = declarations(':root', [1440,900]);
  for (const [name, value] of Object.entries({inline:'16px',button:'20px',toolbar:'24px',empty:'40px',stroke:'1.65'}))
    assert.equal(values['--icon-'+name], value);
  const icon = declarations('.icon', [1440,900]);
  assert.equal(icon.width, 'var(--icon-size)');
  assert.equal(icon.height, 'var(--icon-size)');
  assert.equal(icon['stroke-width'], 'var(--icon-stroke)');
  for (const {file, root} of sheets) root.walkRules(rule => {
    if (!/(?:^|\s|[>,])\.icon(?:[:\s,]|$)/.test(rule.selector)) return;
    rule.walkDecls(d => { if (['width','height','stroke-width'].includes(d.prop)) {
      assert.equal(file, 'styles/base.css'); assert.equal(rule.selector, '.icon');
    }});
  });
  assert.match(read('src/icons.js'), /stroke-width="1\.65"/);
  const design = JSON.parse(read('.impeccable/design.json'));
  const cssTokens = rule => Object.fromEntries(rule.nodes.filter(d => d.prop?.startsWith('--')).map(d => [d.prop, d.value]));
  const tokenRules = sheets.find(sheet => sheet.file === 'tokens.css').root.nodes;
  const base = tokenRules.find(node => node.selector === ':root');
  const reducedMotion = tokenRules.find(node => node.params === design.extensions.reducedMotion.query).first;
  assert.deepEqual(design.extensions.tokens, cssTokens(base));
  assert.deepEqual(design.extensions.reducedMotion.tokens, cssTokens(reducedMotion));
  const markdown = read('DESIGN.md');
  const theme = order.slice(1).map(file => read('src/' + file)).join('');
  for (const name of ['--ui-surface', '--ui-control-hover', '--ui-control-active', '--ui-focus']) {
    const value = design.extensions.tokens[name];
    assert.ok(markdown.includes('`' + name + '` | `' + value + '`'), name);
    assert.ok(!theme.includes(name + ':'), name);
  }
  const frontmatterColors = markdown.match(/^colors:\n([\s\S]*?)^typography:/m)[1];
  for (const [, name, color] of frontmatterColors.matchAll(/^  ([\w-]+): "(#[\da-f]{6})"$/gmi)) {
    const token = ['primary','text'].includes(name) ? '--ink' : '--' + name;
    assert.equal(color, design.extensions.tokens[token], 'DESIGN.md colors.' + name);
  }
  const tokenTable = markdown.match(/^## Tokens\n([\s\S]*?)^## /m)[1];
  for (const row of tokenTable.split('\n').filter(line => line.startsWith('|'))) {
    const [, , names, values] = row.split('|');
    const colorTokens = [...names.matchAll(/`(--[\w-]+)`/g)].map(([, name]) => name);
    const colors = [...values.matchAll(/`(#[\da-f]{6})`/gi)].map(([, color]) => color);
    if (colors.length) {
      const expected = colorTokens.map(name => {
        const value = design.extensions.tokens[name];
        const alias = value?.match(/^var\((--[\w-]+)\)$/)?.[1];
        return alias ? design.extensions.tokens[alias] : value;
      });
      assert.deepEqual(colors, expected, names);
    }
  }
  assert.equal(values['--duration-2'], '180ms');
  assert.equal(design.extensions.motion[1].value, '180ms cubic-bezier(.2,.7,.3,1)');
  assert.match(read('DESIGN.md'), /120ms \/ 180ms \/ 240ms/);
});

test('width breakpoints are limited to the documented UI tiers and each layout owns its short landscape rules', () => {
  const owners = [];
  const seen = new Map();
  for (const {file, root} of sheets) root.walkAtRules('media', media => {
    const siblings = seen.get(media.parent) || new Set();
    assert.ok(!siblings.has(media.params), `${file}: duplicate responsive branch ${media.params}`);
    siblings.add(media.params);
    seen.set(media.parent, siblings);
    for (const match of media.params.matchAll(/(?:width:\s*|width\s*>\s*)(\d+)px/g))
      assert.ok([640,950,1190].includes(Number(match[1])), `${file}: ${media.params}`);
    if (/(?:height|orientation)/.test(media.params)) {
      assert.equal(media.params, '(orientation: landscape) and (max-height: 600px)');
      owners.push(file);
    }
  });
  assert.deepEqual(owners, ['styles/home.css', 'styles/table.css', 'styles/commerce.css', 'styles/overlays.css']);
  for (const width of [639,640,641,949,950,951,1189,1190,1191,1440]) {
    assert.equal(matches('(max-width: 640px)', width, 900), width <= 640);
    assert.equal(matches('(max-width: 950px)', width, 900), width <= 950);
    assert.equal(matches('(width > 1190px)', width, 900), width > 1190);
  }
});

test('the CSS entry imports only tokens and the five ordered component layers', () => {
  const entry = postcss.parse(read('src/styles/index.css'));
  assert.equal(entry.first.name, 'layer');
  assert.deepEqual(entry.first.params.split(/,\s*/), layers);
  assert.deepEqual(entry.nodes.slice(1).map(node => [node.name, JSON.parse(node.params)]), [
    ['import', '../tokens.css'],
    ...layers.map(name => ['import', `./${name}.css`]),
  ]);
  for (const [index, {root}] of sheets.slice(1).entries()) {
    assert.deepEqual(root.nodes.filter(node => node.type !== 'comment').map(node => [node.name, node.params]), [
      ['layer', layers[index]],
    ]);
  }
  assert.deepEqual(readdirSync(new URL('../src/', import.meta.url)).filter(file => file.endsWith('.css')), ['tokens.css']);
  assert.deepEqual(readdirSync(new URL('../src/styles/', import.meta.url)).sort(), ['index.css', ...layers.map(n => n + '.css')].sort());
  assert.deepEqual([...read('src/main.js').matchAll(/import\s+['"]([^'"]+\.css)['"]/g)].map(m => m[1]), ['./styles/index.css']);
  assert.doesNotMatch(read('src/ui/root.tsx'), /\.css['"]/);
});

test('layered styles reserve stacking and motion overrides for their tokens and preference', () => {
  const stacking = /^var\(--z-(?:base|sticky|dock|banner|menu|modal|toast)\)$|^calc\(var\(--z-banner\) - 1\)$/;
  let important = 0;
  for (const {file, root} of sheets) {
    root.walkDecls('z-index', d => assert.match(d.value, stacking, `${file}: ${d.parent.selector}`));
    root.walkDecls(d => {
      if (d.important) {
        important++;
        assert.match(d.parent.selector, /^\.reduced-action-motion /);
        assert.ok(['transition', 'animation', 'scroll-behavior'].includes(d.prop));
      }
    });
    root.walkRules(rule => assert.doesNotMatch(rule.selector, /\.home-intro\b|#entry-form\b|\.fixed-nickname\b|\.awards\b/));
  }
  assert.ok(important <= 3, `${important} !important declarations`);
});

test('entry, dock, hand, trade and feedback keep their desktop/portrait/landscape media branches', () => {
  const desktop = [1440,900], phone = [390,844], landscape = [844,390];
  assert.equal(declarations('.at-home #home-welcome h1', desktop)['font-size'], '32px');
  assert.equal(declarations('.at-home #home-welcome h1', landscape)['font-size'], '24px');
  assert.equal(declarations('#home-dock', landscape)['flex-direction'], 'column');
  assert.equal(declarations('#home-dock', landscape).width, 'min(260px, calc(42vw))');
  assert.equal(declarations('#home-dock', phone).width, 'min(440px, calc(100vw - 24px))');
  assert.equal(declarations('.home-actions', phone)['grid-template-columns'], 'repeat(3, minmax(0, 1fr))');
  assert.equal(declarations('#play-dock', phone)['max-width'], '100%');
  assert.equal(declarations('.stage-bottom', phone)['flex-direction'], 'column');
  assert.equal(declarations('.stage-bottom', landscape)['flex-flow'], 'row wrap');
  assert.equal(declarations('.stage-bottom', desktop)['flex-direction'], 'row');
  assert.equal(declarations('.stage-bottom', [950,800])['flex-direction'], 'column');
  assert.equal(declarations('.stage-bottom', [951,800])['flex-direction'], 'row');
  assert.equal(declarations('.playing #player-orbit', phone)['grid-auto-flow'], 'column');
  assert.equal(declarations('.playing #player-orbit', landscape)['grid-template-rows'], 'repeat(3, auto)');
  assert.ok(parseInt(declarations('.orbit-chip', phone).height) <= 30);
  assert.doesNotMatch(read('src/styles/table.css'), /#table\.is-placing #hand/);
  assert.equal(declarations('.exchange', phone).display, 'flex');
  assert.equal(declarations('.exchange', landscape).display, 'grid');
  assert.equal(declarations('.exchange', [844,601]).display, 'flex');
  assert.equal(declarations('.exchange', [600,390]).display, 'flex');
  assert.equal(declarations('.exchange .resource-pick', landscape)['min-height'], '44px');
  assert.match(declarations('#action-feedback', phone).width, /230px/);
  assert.equal(declarations('#action-feedback', landscape).width, '214px');
  assert.equal(declarations('#action-feedback p', landscape)['-webkit-line-clamp'], '2');
  assert.equal(declarations('#turn-banner', landscape).left, '50%');
  assert.equal(declarations('#turn-banner', phone).top, declarations('#stage-tools', phone).top);
  assert.equal(declarations('#stage-tools', landscape).display, 'flex');
});

test('forced colors adds a system highlight outline to turn indicators', () => {
  const selector = '.turn-hub.your-turn';
  assert.equal(declarations(selector, [1440,900]).outline, undefined);
  assert.equal(declarations(selector, [1440,900,'active']).outline, '2px solid Highlight');
});
