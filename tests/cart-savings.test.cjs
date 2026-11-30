// Test-only dependency; no storefront packages are installed.
// npm install --prefix /tmp/sr-savings-tests --no-save liquidjs@10.31.0
// NODE_PATH=/tmp/sr-savings-tests/node_modules node --test tests/cart-savings.test.cjs
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { Liquid } = require('liquidjs');

// Run against the actual Liquid snippets. Shopify-only presentation tags and money
// filters are stubbed; monetary arithmetic stays in Shopify's integer money units.
function renderer(globals) {
  const liquid = new Liquid({ root: path.resolve(__dirname, '../snippets'), extname: '.liquid', globals });
  for (const name of ['doc', 'stylesheet']) {
    liquid.registerTag(name, {
      parse(token, tokens) {
        const stream = this.liquid.parser.parseStream(tokens);
        stream.on(`tag:end${name}`, () => stream.stop()).start();
      },
      render() { return ''; },
    });
  }
  liquid.registerFilter('money', (value) => `money:${value}`);
  liquid.registerFilter('money_with_currency', (value) => `currency:${value}`);
  liquid.registerFilter('t', (key, ...args) => {
    const amountArg = args.find((arg) => Array.isArray(arg) && arg[0] === 'amount');
    return amountArg ? `${key} ${amountArg[1]}` : key;
  });
  return liquid;
}

function line({ price = 800000, compare = 1000000, quantity = 1, discounts = [], tariff } = {}) {
  const variant = { id: 123, price, compare_at_price: compare };
  return {
    quantity, original_price: price, original_line_price: price * quantity,
    variant,
    discount_allocations: discounts.map((amount) => ({ amount })),
    product: {
      id: 456, price, price_min: price, price_max: price,
      compare_at_price: compare, compare_at_price_min: compare, compare_at_price_max: compare,
      variants: [variant], collections: [],
      metafields: { wcp_set_prices: { wcp_set_prices: tariff === undefined ? '' : `member--123-${tariff}` } },
    },
  };
}
function wholesale({ percent = 20, disabled = false, rule = '0', excluded = '' } = {}) {
  return {
    customer: { tags: ['member'] },
    shop: { metafields: {
      wcp_status: { wcp_status: disabled ? 'disabled' : 'enabled' },
      wcp_active_discounts: { wcp_active_discounts: `member-${percent}` },
      wcp_discountgroup: { [`member-${percent}`]: 'entire' },
      wcp_excludeItems: { [`member-${percent}`]: excluded },
      wcp_net: { DiscountPriceRule: rule },
    } },
  };
}
async function savings(items, globals = {}) {
  return renderer({ cart: { items }, settings: {}, customer: null, ...globals }).renderFile('cart-savings');
}
async function expectSavings(items, expected, globals) {
  const html = await savings(items, globals);
  if (expected === 0) assert.equal(html.trim(), '');
  else assert.match(html, new RegExp(`>money:${expected}</span>`));
}

test('empty cart and a full-price cart have no savings row', async () => {
  await expectSavings([], 0);
  await expectSavings([line({ compare: null })], 0);
  await expectSavings([line({ compare: 700000 })], 0);
});
test('compare-at sale scales with quantity and removal', async () => {
  await expectSavings([line()], 200000);
  await expectSavings([line({ quantity: 3 })], 600000);
  await expectSavings([], 0);
});
test('line and cart allocations combine once with the compare-at sale', async () => {
  await expectSavings([line({ quantity: 2, discounts: [200000, 70000] })], 670000);
});
test('adding and removing a code preserves the compare-at savings', async () => {
  await expectSavings([line({ discounts: [100000] })], 300000);
  await expectSavings([line()], 200000);
});
test('discounts without compare-at and free merchandise', async () => {
  await expectSavings([line({ compare: null, discounts: [100000] })], 100000);
  await expectSavings([line({ discounts: [800000] })], 1000000);
});
test('mixed lines and allocation rounding use exact integer amounts', async () => {
  await expectSavings([line({ discounts: [33333] }), line({ compare: null, discounts: [33334] })], 266667);
});
test('customer tariff replaces the public price: 8000 to 7000 saves 1000', async () => {
  await expectSavings([line({ price: 1000000, tariff: 800000, discounts: [300000] })], 100000, wholesale());
});
test('a fixed customer tariff remains the reference when retail sale is lower', async () => {
  await expectSavings([line({ price: 700000, tariff: 800000 })], 100000, wholesale());
});
test('the customer tariff benefit alone is not advertised as savings', async () => {
  await expectSavings([line({ price: 1000000, tariff: 800000, discounts: [200000] })], 0, wholesale());
});
test('percentage tariffs follow the existing compare-at pricing rule', async () => {
  await expectSavings([line({ price: 1000000, discounts: [300000] })], 100000, wholesale());
});
test('percentage tariffs follow the current-price rule when configured', async () => {
  await expectSavings([line({ price: 900000, discounts: [280000] })], 100000, wholesale({ rule: '1' }));
});
test('excluded products retain public comparison pricing', async () => {
  await expectSavings([line()], 200000, wholesale({ excluded: 'product,456' }));
});
test('disabled WCP and unmatched customers retain public pricing', async () => {
  await expectSavings([line()], 200000, wholesale({ disabled: true }));
  await expectSavings([line()], 200000, { ...wholesale(), customer: { tags: ['other'] } });
});
test('native customer pricing uses the contextual comparison supplied by Shopify', async () => {
  await expectSavings([line({ price: 700000, compare: 800000 })], 100000, { customer: { 'b2b?': true } });
});
test('a line above its tariff cannot cancel savings on a different line', async () => {
  await expectSavings([
    line({ price: 1000000, tariff: 800000 }),
    line({ price: 1000000, tariff: 800000, discounts: [300000] }),
  ], 100000, wholesale());
});
test('currency code setting selects the same money filter as the total', async () => {
  const html = await savings([line()], { settings: { currency_code_enabled_cart_total: true } });
  assert.match(html, />currency:200000<\/span>/);
});
test('normal WCP variant output remains capped while reference-only output is uncapped', async () => {
  const globals = wholesale();
  const liquid = renderer(globals);
  const args = {
    wcp_variant: { id: 123, price: 700000, compare_at_price: 1000000 },
    wcp_discount_value: 0.8, v_discount_tag: 'member',
    set_prices_array: ['member--123-800000'], wpd_is_render: 'yes',
  };
  assert.equal((await liquid.renderFile('wcp_variant', args)).trim(), '700000|1000000');
  assert.equal((await liquid.renderFile('wcp_variant', { ...args, reference_price_only: true })).trim(), '800000');
});
