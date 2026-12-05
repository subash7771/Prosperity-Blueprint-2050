const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const page = fs.readFileSync(path.join(root, 'public/organic-farm-blueprint.html'), 'utf8');

function calculator() {
  const elements = {
    'calc-region': { value: 'hills' },
    'calc-structure': { value: 'gi' },
    'calc-subsidy': { valueAsNumber: 0 },
    'grant-error': { textContent: '' },
    'res-capex': {},
    'res-rev': {},
    'res-profit': {},
    'res-payback': {}
  };
  const document = {
    getElementById: id => elements[id],
    body: { classList: { contains: () => false } }
  };
  const script = page.match(/<script>([\s\S]*?)<\/script>/)[1];
  const context = vm.createContext({ document });
  vm.runInContext(script, context);
  return { elements, calculate: () => context.calculateROI() };
}

test('calculator subtracts a confirmed grant amount from the selected setup cost', () => {
  const { elements, calculate } = calculator();
  elements['calc-structure'].value = 'bamboo';
  elements['calc-region'].value = 'terai';
  elements['calc-subsidy'].valueAsNumber = 100000;
  calculate();
  assert.equal(elements['res-capex'].innerText, 'NPR 4,65,000');
  assert.equal(elements['res-profit'].innerText, 'NPR 6,80,000');
  assert.equal(elements['res-payback'].innerText, '0.68 Years');
});

test('calculator rejects missing, negative and excessive grant amounts', () => {
  const { elements, calculate } = calculator();
  for (const grant of [NaN, -1, 765001]) {
    elements['calc-subsidy'].valueAsNumber = grant;
    calculate();
    assert.match(elements['grant-error'].textContent, /between zero/);
    assert.equal(elements['res-capex'].textContent, '—');
    assert.equal(elements['res-payback'].textContent, '—');
  }
});

test('site links to the standalone page and the page has no fake inquiry submission', () => {
  const legacy = fs.readFileSync(path.join(root, 'public/legacy-site.html'), 'utf8');
  assert.match(legacy, /href="\/organic-farm-blueprint\.html"/);
  assert.match(page, /href="https:\/\/wa\.me\/41786682760\?/);
  assert.doesNotMatch(page, /<form\b|inquiry has been recorded/i);
});

test('Sectors menu links to the farm page without treating its URL as a section selector', () => {
  const legacy = fs.readFileSync(path.join(root, 'public/legacy-site.html'), 'utf8');
  const menu = legacy.match(/<ul class="dropdown-menu" id="nav-sectors">([\s\S]*?)<\/ul>/)[1];
  assert.match(menu, /href="#agri"[\s\S]*?href="\/organic-farm-blueprint\.html"/);

  const handler = legacy.match(/links\.forEach\(link => link\.addEventListener\('click', \(\) => \{[\s\S]*?\n\}\)\);/)[0];
  let clicked;
  const link = {
    addEventListener: (event, callback) => { clicked = callback; },
    getAttribute: () => '/organic-farm-blueprint.html'
  };
  vm.runInNewContext(handler, {
    links: [link],
    closeNav() {},
    dropdowns: [],
    closeDropdown() {},
    document: { querySelector: () => { throw new Error('URL is not a CSS selector'); } }
  });
  assert.doesNotThrow(() => clicked());
});
