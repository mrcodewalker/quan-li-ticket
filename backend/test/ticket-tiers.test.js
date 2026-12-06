import assert from 'node:assert/strict';
import test from 'node:test';
import { getZoneTier, parseTicketSeat, ZONE_TIERS } from '../src/config/ticketTiers.js';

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
