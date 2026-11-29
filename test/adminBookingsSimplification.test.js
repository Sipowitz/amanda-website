import { Buffer } from 'node:buffer';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import React from 'react';
import { act, create } from 'react-test-renderer';
import { rolldown } from 'rolldown';

const require = createRequire(import.meta.url);
const bundle = await rolldown({
  input: new URL('../src/pages/admin/AdminBookings.jsx', import.meta.url).pathname,
  platform: 'node',
  plugins: [{
    name: 'admin-test-boundaries',
    resolveId(source) {
      if (source.endsWith('/adminService')) return '\0service';
      if (source.includes('/contexts/')) return '\0contexts';
      if (source === 'react-router-dom') return '\0router';
      if (source === 'react' || source.startsWith('react/')) {
        return { id: pathToFileURL(require.resolve(source)).href, external: true };
      }
    },
    load(id) {
      if (id === '\0service') return `
        export const getAdminBookings = async () => globalThis.adminTest.bookings;
        export const getAdminBookingPricing = async () => globalThis.adminTest.pricing || [];
        export const updateBookingStatus = async (...args) => globalThis.adminTest.calls.push(args);
        export const setBookingTestClassification = async (...args) => globalThis.adminTest.classificationCalls.push(args);
        export const updateBookingPayment = async () => {};
        export const cancelBooking = async () => {};
      `;
      if (id === '\0contexts') return `
        export const useAdminAuth = () => ({logout: async () => {}});
        export const useToast = () => ({success() {}, error(message) { throw Error(message); }});
        export const useConfirm = () => async (options) => {
          globalThis.adminTest.confirmations.push(options);
          return globalThis.adminTest.confirmResult;
        };
      `;
      if (id === '\0router') return `
        export const useLocation = () => globalThis.adminTest.location;
        export const useNavigate = () => globalThis.adminTest.navigate;
      `;
    },
  }],
});
const { output } = await bundle.generate({ format: 'esm' });
await bundle.close();
const { default: AdminBookings } = await import(`data:text/javascript;base64,${Buffer.from(output[0].code).toString('base64')}`);
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const booking = (id, overrides = {}) => ({
  id, customer_name: id, customer_email: `${id}@example.test`,
  service_name_snapshot: 'Private Reading', service_booking_mode_snapshot: 'timed',
  service_payment_flow_snapshot: 'direct_payment', status: 'confirmed',
  payment_status: 'paid', payment_method: 'square', payment_provider: 'square',
  payment_attempt_status: 'completed', amount_due: 85, amount_paid: 85,
  payment_reference: 'payment-reference', paid_at: '2026-09-07T12:00:00Z',
  created_at: '2026-09-07T12:00:00Z',
  availability_slots: {slot_date: '2020-01-01', slot_time: '10:00'},
  ...overrides,
});
function text(node) {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  return (node.children || []).map(text).join('');
}
const button = (root, label) => root.findAllByType('button').find((b) => text(b) === label);
async function mount(t, bookings, filter, pricing = []) {
  globalThis.adminTest = {
    bookings, pricing, calls: [], classificationCalls: [], confirmations: [], confirmResult: true,
    location: {pathname: '/admin/bookings', state: {filter}},
    navigate() { globalThis.adminTest.location = {pathname: '/admin/bookings', state: {}}; },
  };
  let renderer;
  await act(async () => { renderer = create(React.createElement(AdminBookings)); });
  t.after(async () => { await act(async () => renderer.unmount()); });
  return renderer.root;
}
async function expand(root, name) {
  const card = root.findAllByType('article').find((a) => a.findAllByType('p').some((p) => text(p) === name));
  assert.ok(card, `Card exists: ${name}`);
  await act(async () => card.findAllByType('button')[0].props.onClick());
  return card;
}

test('All plus four lifecycle filters, with Confirmed as the default, work correctly', async (t) => {
  const root = await mount(t, [booking('Overdue'), booking('Memo', {
    service_name_snapshot: 'Voice Memo Reading', service_booking_mode_snapshot: 'untimed', availability_slots: null,
  }), booking('Finished', {status: 'completed'})]);
  assert.deepEqual(root.findAllByType('button').map(text).filter((s) => ['All', 'Confirmed', 'Completed', 'No-show', 'Cancelled'].includes(s)), ['All', 'Confirmed', 'Completed', 'No-show', 'Cancelled']);
  assert.match(text(root), /Overdue/);
  assert.match(text(root), /Memo/);
  assert.doesNotMatch(text(root), /Finished|New Booking|Payment Due|Pending Payment|Upcoming/);
  await act(async () => button(root, 'All').props.onClick());
  assert.match(text(root), /Overdue|Memo|Finished/);
  await act(async () => button(root, 'Completed').props.onClick());
  assert.match(text(root), /Finished/);
  assert.doesNotMatch(text(root), /Overdue/);
});

test('All keeps search and hides unfinished direct-payment records', async (t) => {
  const root = await mount(t, [
    booking('Confirmed Amanda'),
    booking('Completed Amanda', { status: 'completed' }),
    booking('No Show Amanda', { status: 'no_show' }),
    booking('Cancelled Amanda', { status: 'cancelled' }),
    booking('Unfinished Checkout', { status: 'pending_payment', payment_attempt_status: 'reserved', payment_status: 'unpaid' }),
  ]);
  await act(async () => button(root, 'All').props.onClick());
  assert.match(text(root), /Confirmed Amanda|Completed Amanda|No Show Amanda|Cancelled Amanda/);
  assert.doesNotMatch(text(root), /Unfinished Checkout/);
  const search = root.findAllByType('input').find((input) => input.props.type === 'search');
  await act(async () => search.props.onChange({ target: { value: 'No Show' } }));
  assert.match(text(root), /No Show Amanda/);
  assert.doesNotMatch(text(root), /Confirmed Amanda|Completed Amanda|Cancelled Amanda/);
});

test('obsolete navigation filters normalize to Confirmed and unfinished direct bookings stay hidden', async (t) => {
  const hidden = [
    {status: 'pending_payment'}, {status: 'payment_expired'}, {status: 'pending'},
    {payment_attempt_status: 'processing'}, {payment_attempt_status: 'unknown'},
    {payment_status: 'unpaid'}, {status: 'cancelled', payment_attempt_status: 'cancelled', payment_status: 'unpaid'},
  ].map((fields, index) => booking(`Hidden-${index}`, fields));
  const root = await mount(t, [booking('Genuine'), ...hidden], 'payment_due');
  assert.match(text(root), /Genuine/);
  assert.doesNotMatch(text(root), /Hidden-/);
  for (const label of ['Completed', 'No-show', 'Cancelled', 'Confirmed']) {
    await act(async () => button(root, label).props.onClick());
    assert.doesNotMatch(text(root), /Hidden-/);
  }
});

test('settled card has secondary receipt details, guarded completion and timed no-show only', async (t) => {
  const root = await mount(t, [booking('Timed'), booking('Memo', {
    service_booking_mode_snapshot: 'untimed', availability_slots: null,
  })]);
  assert.doesNotMatch(text(root), /Paid|\$85|payment-reference/);
  const timed = await expand(root, 'Timed');
  assert.match(text(timed), /Amount: \$85.00/);
  assert.match(text(timed), /payment-reference|Paid on:/);
  assert.doesNotMatch(text(timed), /Paid via Square|Provider-confirmed|Due:|Requested|Timeline|Manage payment|Save Payment/);
  const labels = timed.findAllByType('button').map(text);
  assert.ok(labels.includes('Mark completed'));
  assert.ok(labels.includes('Mark no-show'));
  for (const label of ['Cancel', 'Confirm', 'Pending']) assert.ok(!labels.includes(label));
  await act(async () => button(timed, 'Mark completed').props.onClick());
  assert.deepEqual(globalThis.adminTest.calls, [['Timed', 'completed']]);
  await act(async () => button(timed, 'Mark no-show').props.onClick());
  assert.deepEqual(globalThis.adminTest.calls[1], ['Timed', 'no_show']);
  const memo = await expand(root, 'Memo');
  assert.ok(button(memo, 'Mark completed'));
  assert.equal(button(memo, 'Mark no-show'), undefined);
});

test('legacy pending requests retain conditional confirmation and payment controls', async (t) => {
  const root = await mount(t, [booking('Legacy', {
    service_payment_flow_snapshot: null, status: 'pending', payment_status: 'unpaid',
    payment_provider: null, payment_attempt_status: null,
  }), booking('LegacyConfirmed', {service_payment_flow_snapshot: 'payment_link'})]);
  assert.match(text(root), /Legacy requests awaiting confirmation/);
  const legacy = await expand(root, 'Legacy');
  assert.ok(button(legacy, 'Confirm'));
  assert.ok(button(legacy, 'Cancel'));
  await act(async () => button(legacy, 'Manage payment').props.onClick());
  assert.ok(button(legacy, 'Save Payment'));
  await act(async () => button(legacy, 'Confirm').props.onClick());
  assert.deepEqual(globalThis.adminTest.calls, [['Legacy', 'confirmed']]);
  const confirmed = await expand(root, 'LegacyConfirmed');
  assert.ok(button(confirmed, 'Pending'));
});

test('test bookings remain visible, have a TEST badge, and classification is confirmed then reloaded', async (t) => {
  const root = await mount(t, [booking('Real'), booking('Test', {is_test: true})]);
  assert.doesNotMatch(text(root.findAllByType('article').find((card) => text(card).includes('Real'))), /TEST/);
  const testCard = root.findAllByType('article').find((card) => text(card).includes('Test'));
  assert.match(text(testCard), /TEST/);

  const realCard = await expand(root, 'Real');
  assert.ok(button(realCard, 'Mark as test'));
  globalThis.adminTest.confirmResult = false;
  await act(async () => button(realCard, 'Mark as test').props.onClick());
  assert.equal(globalThis.adminTest.classificationCalls.length, 0);
  assert.match(globalThis.adminTest.confirmations.at(-1).message, /remain stored with its payment history/);

  globalThis.adminTest.confirmResult = true;
  await act(async () => button(realCard, 'Mark as test').props.onClick());
  assert.deepEqual(globalThis.adminTest.classificationCalls, [[{bookingId: 'Real', isTest: true}]]);
  const openedTestCard = await expand(root, 'Test');
  assert.ok(button(openedTestCard, 'Mark as real'));
  assert.ok(button(openedTestCard, 'Mark completed'), 'existing workflow actions remain available');
});

test('classification uses the protected admin RPC wrapper rather than a browser table mutation', async () => {
  const service = await readFile(new URL('../src/services/adminService.js', import.meta.url), 'utf8');
  assert.match(service, /setBookingTestClassification/);
  assert.match(service, /rpc\(\s*"set_booking_test_classification"/);
  assert.doesNotMatch(service, /from\("bookings"\)\.update\(\{\s*is_test/);
});


test('fully discounted bookings appear with immutable pricing and can be completed', async (t) => {
  const free = booking('Free', { service_booking_mode_snapshot: 'untimed', availability_slots: null,
    payment_status: 'waived', payment_method: 'complimentary', payment_provider: null,
    payment_attempt_status: null, amount_due: 0, amount_paid: 0, paid_at: null });
  const root = await mount(t, [free, booking('Ordinary')], 'confirmed', [{ booking_id: 'Free',
    original_amount_minor: 3000, discount_amount_minor: 3000, final_amount_minor: 0,
    discount_code_snapshot: 'TEST12', discount_percentage_snapshot: 100, currency: 'USD' }]);
  const card = await expand(root, 'Free');
  assert.match(text(card), /Original price: \$30\.00/);
  assert.match(text(card), /Discount: TEST12 \(100%\)/);
  assert.match(text(card), /Final amount: \$0\.00/);
  assert.doesNotMatch(text(card), /Square-managed|Paid via Square/);
  assert.ok(button(card, 'Mark completed'));
  await act(async () => button(card, 'Mark completed').props.onClick());
  assert.deepEqual(globalThis.adminTest.calls, [['Free', 'completed']]);
});


test('waived records without zero totals or with a payment attempt remain hidden', async (t) => {
  const base = {payment_status: 'waived', payment_method: 'complimentary', payment_provider: null, payment_attempt_status: null, amount_due: 0, amount_paid: 0};
  const root = await mount(t, [booking('Visible', base), booking('Nonzero', {...base, amount_due: 5}), booking('Missing', {...base, amount_paid: null}), booking('Attempt', {...base, payment_provider: 'square', payment_attempt_status: 'processing'})], 'confirmed');
  assert.match(text(root), /Visible/);
  assert.doesNotMatch(text(root), /Nonzero|Missing|Attempt/);
});
