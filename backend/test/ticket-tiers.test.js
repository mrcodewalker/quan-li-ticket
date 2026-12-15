import assert from 'node:assert/strict';
import test from 'node:test';
import {
  FIXED_VENUE_LOCATION,
  MAX_STADIUM_SEATS,
  computeEffectiveCapacity,
  getZoneTier,
  parseTicketSeat,
  parseZonePrices,
  resolveZonePrice,
  validateAndNormalizeZonePrices,
  ZONE_TIERS
} from '../src/config/ticketTiers.js';
import eventRouter from '../src/routes/eventRoutes.js';
import { pool } from '../src/config/db.js';

test('seat catalogs expand by zone and preserve seat IDs from 10 to 49', () => {
  const seatCounts = {
    'STAGE-V': 40,
    'VIP-A': 48,
    'VIP-B': 48,
    FANZONE: 64,
    PLATINUM: 96,
    'PREM-S': 120
  };
  assert.deepEqual(Object.fromEntries(ZONE_TIERS.map(tier => [tier.code, tier.seatNumbers.length])), seatCounts);

  for (const { code, seatNumbers } of ZONE_TIERS) {
    assert.deepEqual(seatNumbers, Array.from({ length: seatCounts[code] }, (_, i) => String(10 + i)));
  }
});

test('ticket seat parsing supports legacy and three-digit seats', () => {
  assert.deepEqual(parseTicketSeat('STAGE-V49-8F91'), { seatZone: 'STAGE-V', seatNumber: '49' });
  assert.deepEqual(parseTicketSeat('platinum100-abcd'), { seatZone: 'PLATINUM', seatNumber: '100' });
  assert.deepEqual(parseTicketSeat('PREM-S129-ABCD'), { seatZone: 'PREM-S', seatNumber: '129' });
  assert.deepEqual(parseTicketSeat('PREM-S1290-ABCD'), { seatZone: null, seatNumber: null });
  assert.deepEqual(parseTicketSeat('FANZONE-08-3C4A'), { seatZone: null, seatNumber: null });
});

test('zone lookup preserves normalization and the Standard fallback', () => {
  assert.equal(getZoneTier(' vip-a ').code, 'VIP-A');
  assert.equal(getZoneTier().code, 'PREM-S');
  assert.equal(getZoneTier('UNKNOWN').code, 'PREM-S');
});

test('parseZonePrices and resolveZonePrice prefer custom zone price over multiplier fallback', () => {
  const custom = parseZonePrices('{"stage-v": 500000, "VIP-A": 350000, "UNKNOWN": 99999, "VIP-B": -10}');
  assert.deepEqual(custom, { 'STAGE-V': 500000, 'VIP-A': 350000 });

  const ev = { ticket_price: 100000, zone_prices: '{"STAGE-V": 500000, "VIP-A": 350000}' };
  assert.equal(resolveZonePrice(ev, 'STAGE-V'), 500000);
  assert.equal(resolveZonePrice(ev, 'VIP-A'), 350000);
  assert.equal(resolveZonePrice(ev, 'VIP-B'), 130000);
  assert.equal(resolveZonePrice(ev, 'PREM-S'), 100000);
});

test('validateAndNormalizeZonePrices rejects unknown zones or non-positive amounts', () => {
  assert.equal(validateAndNormalizeZonePrices({ BAD_ZONE: 10000 }).ok, false);
  assert.equal(validateAndNormalizeZonePrices({ 'VIP-A': 0 }).ok, false);
  assert.equal(validateAndNormalizeZonePrices({ 'VIP-A': -500 }).ok, false);

  const valid = validateAndNormalizeZonePrices({ 'stage-v': 450000, 'PREM-S': 150000 });
  assert.equal(valid.ok, true);
  assert.deepEqual(valid.zonePrices, { 'STAGE-V': 450000, 'PREM-S': 150000 });
});

test('PUT /:id/pricing enforces ownership and updates zone_prices', async () => {
  const pricingHandler = eventRouter.stack
    .find(layer => layer.route?.path === '/:id/pricing')
    .route.stack.at(-1).handle;

  const originalExecute = pool.execute;
  const executed = [];
  pool.execute = async (sql, params = []) => {
    executed.push({ sql, params });
    if (/SELECT id, organizer_id/i.test(sql)) {
      return [[{ id: 'ev-1', organizer_id: 'org-owner', ticket_price: 2000, zone_prices: null }]];
    }
    return [{ affectedRows: 1 }];
  };

  try {
    let forbiddenRes;
    await pricingHandler(
      { params: { id: 'ev-1' }, user: { id: 'other-org', role: 'ORGANIZER' }, body: { zonePrices: { 'VIP-A': 50000 } }, headers: {} },
      { status(code) { this.statusCode = code; return this; }, json(b) { forbiddenRes = { status: this.statusCode, body: b }; } }
    );
    assert.equal(forbiddenRes.status, 403);

    let okRes;
    await pricingHandler(
      {
        params: { id: 'ev-1' },
        user: { id: 'org-owner', role: 'ORGANIZER' },
        body: { zonePrices: { 'STAGE-V': 600000, 'VIP-A': 400000, 'PREM-S': 120000 } },
        headers: {}
      },
      { status(code) { this.statusCode = code; return this; }, json(b) { okRes = { status: this.statusCode || 200, body: b }; } }
    );
    assert.equal(okRes.status, 200);
    assert.equal(okRes.body.success, true);
    assert.equal(okRes.body.data.ticketPrice, 120000);
    assert.deepEqual(okRes.body.data.zonePrices, { 'STAGE-V': 600000, 'VIP-A': 400000, 'PREM-S': 120000 });
    assert.equal(okRes.body.data.zones.find(z => z.code === 'STAGE-V').price, 600000);
    assert.equal(okRes.body.data.zones.find(z => z.code === 'STAGE-V').isCustomPrice, true);
    assert.equal(okRes.body.data.zones.find(z => z.code === 'VIP-B').price, 156000);
    assert.equal(okRes.body.data.zones.find(z => z.code === 'VIP-B').isCustomPrice, false);
    assert.ok(executed.some(q => /UPDATE events SET ticket_price = \?, zone_prices = \?/i.test(q.sql)));
  } finally {
    pool.execute = originalExecute;
  }
});

test('MAX_STADIUM_SEATS is 416 and computeEffectiveCapacity clamps excess tickets to physical seats', () => {
  assert.equal(MAX_STADIUM_SEATS, 416);

  // Event legacy có total_tickets = 1000, available_tickets = 800, đã bán/giữ 400 -> chỉ còn 16 ghế thực tế
  const legacyFull = computeEffectiveCapacity({ total_tickets: 1000, available_tickets: 800 }, 400);
  assert.equal(legacyFull.totalTickets, 416);
  assert.equal(legacyFull.availableTickets, 16);

  // Khi 416 ghế đều kín dù available_tickets còn dương -> availableTickets = 0
  const cappedZero = computeEffectiveCapacity({ total_tickets: 1000, available_tickets: 584 }, 416);
  assert.equal(cappedZero.availableTickets, 0);

  // Khi event giới hạn 300 vé và đã hết available_tickets = 0 -> availableTickets = 0
  const quotaSoldOut = computeEffectiveCapacity({ total_tickets: 300, available_tickets: 0 }, 300);
  assert.equal(quotaSoldOut.totalTickets, 300);
  assert.equal(quotaSoldOut.availableTickets, 0);
});

test('POST /api/events rejects totalTickets exceeding MAX_STADIUM_SEATS (416)', async () => {
  const createHandler = eventRouter.stack
    .find(layer => layer.route?.path === '/' && layer.route.methods.post)
    .route.stack.at(-1).handle;

  let overRes;
  await createHandler(
    {
      user: { id: 'org-1', role: 'ORGANIZER' },
      body: {
        title: 'Overflow Event',
        location: 'SVĐ Mỹ Đình',
        startTime: '2026-12-30T19:00:00',
        endTime: '2026-12-30T23:00:00',
        totalTickets: 417,
        ticketPrice: 2000
      },
      headers: {}
    },
    { status(code) { this.statusCode = code; return this; }, json(b) { overRes = { status: this.statusCode, body: b }; } }
  );
  assert.equal(overRes.status, 400);
  assert.match(overRes.body.error, /416/);
});

test('POST /api/events forces FIXED_VENUE_LOCATION regardless of client location input', async () => {
  const createHandler = eventRouter.stack
    .find(layer => layer.route?.path === '/' && layer.route.methods.post)
    .route.stack.at(-1).handle;

  const originalExecute = pool.execute;
  const executed = [];
  pool.execute = async (sql, params = []) => {
    executed.push({ sql, params });
    return [{ affectedRows: 1 }];
  };

  try {
    let okRes;
    await createHandler(
      {
        user: { id: 'org-1', role: 'ORGANIZER' },
        body: {
          title: 'Arena Night 2026',
          location: 'Some Arbitrary Place',
          startTime: '2026-12-30T19:00:00',
          endTime: '2026-12-30T23:00:00',
          totalTickets: 300,
          ticketPrice: 2000
        },
        headers: {}
      },
      { status(code) { this.statusCode = code; return this; }, json(b) { okRes = { status: this.statusCode, body: b }; } }
    );
    assert.equal(okRes.status, 201);
    assert.equal(okRes.body.data.location, FIXED_VENUE_LOCATION);
    const insertCall = executed.find(c => /INSERT INTO events/i.test(c.sql));
    assert.ok(insertCall);
    assert.equal(insertCall.params[3], FIXED_VENUE_LOCATION);
  } finally {
    pool.execute = originalExecute;
  }
});

test('GET /:id/booking-context caps per-zone availableSeats by effective event availability', async () => {
  const contextHandler = eventRouter.stack
    .find(layer => layer.route?.path === '/:id/booking-context')
    .route.stack.at(-1).handle;

  const originalExecute = pool.execute;
  pool.execute = async (sql) => {
    if (/FROM events e/i.test(sql)) {
      return [[{ id: 'ev-cap', title: 'Small Cap', ticket_price: 2000, total_tickets: 300, available_tickets: 5, zone_prices: null }]];
    }
    if (/FROM tickets/i.test(sql)) return [[]];
    if (/FROM orders/i.test(sql)) return [[]];
    return [[]];
  };

  try {
    let resBody;
    await contextHandler(
      { params: { id: 'ev-cap' }, headers: {} },
      { status() { return this; }, json(b) { resBody = b; } }
    );
    assert.equal(resBody.success, true);
    assert.equal(resBody.data.maxStadiumSeats, 416);
    assert.equal(resBody.data.event.available_tickets, 5);
    assert.ok(resBody.data.zones.every(z => z.availableSeats <= 5));
  } finally {
    pool.execute = originalExecute;
  }
});
