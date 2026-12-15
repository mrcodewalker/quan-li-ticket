import assert from 'node:assert/strict';
import test from 'node:test';
import router from '../src/routes/eventRoutes.js';
import { pool } from '../src/config/db.js';

const dashboardHandler = router.stack
  .find(layer => layer.route?.path === '/organizer/dashboard')
  .route.stack.at(-1).handle;

const analyticsHandler = router.stack
  .find(layer => layer.route?.path === '/organizer/revenue-analytics')
  .route.stack.at(-1).handle;

async function loadDashboard(role) {
  const calls = [];
  const originalExecute = pool.execute;
  pool.execute = async (sql, params = []) => {
    calls.push({ sql, params });
    if (/as totalRevenue/i.test(sql)) return [[{ totalRevenue: 500, paidOrders: 2 }]];
    if (/AS eventId/i.test(sql)) return [[
      { eventId: 'event-1', title: 'Sự kiện có doanh thu', revenue: '500.00', paidOrders: 2 },
      { eventId: 'event-2', title: 'Sự kiện chưa bán vé', revenue: '0.00', paidOrders: 0 }
    ]];
    if (/as today/i.test(sql)) return [[{ today: '2026-12-09' }]];
    if (/as day,/i.test(sql)) return [[{ day: '2026-12-08', revenue: 200, paidOrders: 1 }]];
    if (/as totalIssued/i.test(sql)) return [[{ totalIssued: 2, activeTickets: 2 }]];
    if (/as securityAlerts/i.test(sql)) return [[{ securityAlerts: 3 }]];
    return [[]];
  };

  let response;
  try {
    await dashboardHandler(
      { user: { id: 'organizer-1', role } },
      { json(body) { response = body; } }
    );
  } finally {
    pool.execute = originalExecute;
  }
  return { response, calls };
}

test('organizer revenue and dashboard rows are scoped to owned events', async () => {
  const { response, calls } = await loadDashboard('ORGANIZER');
  assert.equal(response.success, true);
  assert.equal(response.data.summary.totalRevenue, 500);
  assert.equal(response.data.summary.securityAlerts, 0);
  assert.deepEqual(response.data.eventRevenue, [
    { eventId: 'event-1', title: 'Sự kiện có doanh thu', revenue: 500, paidOrders: 2 },
    { eventId: 'event-2', title: 'Sự kiện chưa bán vé', revenue: 0, paidOrders: 0 }
  ]);
  assert.equal(response.data.eventRevenue.reduce((sum, event) => sum + event.revenue, 0), response.data.summary.totalRevenue);
  assert.equal(response.data.dailyRevenue.length, 7);
  assert.deepEqual(response.data.dailyRevenue.at(-2), {
    day: '2026-12-08', revenue: 200, paidOrders: 1
  });
  assert.deepEqual(response.data.dailyRevenue.at(-1), {
    day: '2026-12-09', revenue: 0, paidOrders: 0
  });
  assert.equal(calls.length, 7);
  for (const { sql, params } of calls.filter(call => call.params.length)) {
    assert.match(sql, /e\.organizer_id = \?/);
    assert.deepEqual(params, ['organizer-1']);
  }
  assert.equal(calls.filter(call => call.params.length).length, 6);
  assert.match(calls.find(call => /AS eventId/i.test(call.sql)).sql, /LEFT JOIN orders o ON o\.event_id = e\.id AND o\.status = 'PAID'/);
  assert.match(calls.find(call => /AS day,/i.test(call.sql)).sql, /GROUP BY DATE_FORMAT\(o\.paid_at, '%Y-%m-%d'\)/);
  assert.match(calls.find(call => /as totalIssued/i.test(call.sql)).sql, /t\.status = 'ACTIVE'/);
});

test('admin revenue includes every event', async () => {
  const { response, calls } = await loadDashboard('ADMIN');
  assert.equal(response.success, true);
  assert.equal(response.data.summary.securityAlerts, 3);
  assert.equal(calls.length, 8);
  assert.ok(calls.every(call => !call.sql.includes('e.organizer_id = ?')));
});

async function loadAnalytics(role, query = {}) {
  const calls = [];
  const originalExecute = pool.execute;
  pool.execute = async (sql, params = []) => {
    calls.push({ sql, params });
    if (/AS currentYear/i.test(sql)) {
      return [[{ currentYear: 2026, currentMonth: 12 }]];
    }
    if (/SELECT DISTINCT YEAR/i.test(sql)) {
      return [[{ year: 2026 }, { year: 2025 }]];
    }
    if (/AS allTimeRevenue/i.test(sql)) {
      return [[{
        allTimeRevenue: '1500000.00',
        allTimeOrders: 5,
        totalRevenue: '1000000.00',
        paidOrders: 3,
        previousPeriodRevenue: '500000.00',
        previousPeriodOrders: 2
      }]];
    }
    if (/GROUP BY YEAR\(COALESCE\(o\.paid_at, o\.created_at\)\)/i.test(sql) && !/e\.id AS eventId/i.test(sql)) {
      return [[
        { year: 2025, revenue: '500000.00', paidOrders: 2 },
        { year: 2026, revenue: '1000000.00', paidOrders: 3 }
      ]];
    }
    if (/GROUP BY MONTH\(COALESCE\(o\.paid_at, o\.created_at\)\)/i.test(sql) && !/e\.id AS eventId/i.test(sql)) {
      return [[
        { month: 11, revenue: '400000.00', paidOrders: 1 },
        { month: 12, revenue: '600000.00', paidOrders: 2 }
      ]];
    }
    if (/AS dayOfMonth/i.test(sql)) {
      return [[
        { day: '2026-12-05', dayOfMonth: 5, revenue: '200000.00', paidOrders: 1 },
        { day: '2026-12-15', dayOfMonth: 15, revenue: '400000.00', paidOrders: 1 }
      ]];
    }
    if (/e\.id AS eventId,\s*e\.title AS title/i.test(sql)) {
      return [[
        { eventId: 'ev-1', title: 'Concert A', location: 'SVĐ Mỹ Đình', status: 'UPCOMING', revenue: '700000.00', paidOrders: 2 },
        { eventId: 'ev-2', title: 'Concert B', location: 'SVĐ Mỹ Đình', status: 'ONGOING', revenue: '300000.00', paidOrders: 1 },
        { eventId: 'ev-3', title: 'Show C', location: 'SVĐ Hàng Đẫy', status: 'UPCOMING', revenue: '0.00', paidOrders: 0 }
      ]];
    }
    if (/e\.id AS eventId,\s*e\.location AS location,\s*MONTH/i.test(sql)) {
      return [[
        { eventId: 'ev-1', location: 'SVĐ Mỹ Đình', month: 11, revenue: '400000.00', paidOrders: 1 },
        { eventId: 'ev-1', location: 'SVĐ Mỹ Đình', month: 12, revenue: '300000.00', paidOrders: 1 },
        { eventId: 'ev-2', location: 'SVĐ Mỹ Đình', month: 12, revenue: '300000.00', paidOrders: 1 }
      ]];
    }
    if (/e\.id AS eventId,\s*e\.location AS location,\s*YEAR/i.test(sql)) {
      return [[
        { eventId: 'ev-1', location: 'SVĐ Mỹ Đình', year: 2025, revenue: '500000.00', paidOrders: 2 },
        { eventId: 'ev-1', location: 'SVĐ Mỹ Đình', year: 2026, revenue: '700000.00', paidOrders: 2 },
        { eventId: 'ev-2', location: 'SVĐ Mỹ Đình', year: 2026, revenue: '300000.00', paidOrders: 1 }
      ]];
    }
    if (/AS zone,/i.test(sql)) {
      return [[
        { zone: 'VIP-A', revenue: '700000.00', paidOrders: 2 },
        { zone: 'PREM-S', revenue: '300000.00', paidOrders: 1 }
      ]];
    }
    return [[]];
  };

  let response;
  try {
    await analyticsHandler(
      { user: { id: 'organizer-1', role }, query },
      { json(body) { response = body; } }
    );
  } finally {
    pool.execute = originalExecute;
  }
  return { response, calls };
}

test('revenue analytics aggregates yearly, monthly, venue, event, and zone breakdowns scoped to organizer', async () => {
  const { response, calls } = await loadAnalytics('ORGANIZER', { year: '2026' });
  assert.equal(response.success, true);
  const d = response.data;
  assert.equal(d.selectedYear, 2026);
  assert.equal(d.selectedMonth, null);
  assert.deepEqual(d.availableYears, [2026, 2025]);
  assert.equal(d.overview.totalRevenue, 1000000);
  assert.equal(d.overview.growthPercent, 100);
  assert.equal(d.overview.allTimeRevenue, 1500000);
  assert.equal(d.overview.bestVenue.location, 'SVĐ Mỹ Đình');
  assert.equal(d.overview.bestEvent.title, 'Concert A');

  assert.equal(d.yearlyRevenue.length, 2);
  assert.equal(d.monthlyRevenue.length, 12);
  assert.equal(d.monthlyRevenue[10].revenue, 400000);
  assert.equal(d.monthlyRevenue[11].revenue, 600000);
  assert.equal(d.dailyRevenue.length, 0);

  assert.equal(d.venueRevenue.length, 2);
  assert.equal(d.venueRevenue[0].location, 'SVĐ Mỹ Đình');
  assert.equal(d.venueRevenue[0].revenue, 1000000);
  assert.equal(d.venueRevenue[0].eventCount, 2);
  assert.equal(d.venueRevenue[0].sharePercent, 100);
  assert.equal(d.venueRevenue[0].monthlyBreakdown[11].revenue, 600000);
  assert.equal(d.venueRevenue[0].yearlyBreakdown[0].revenue, 500000);
  assert.equal(d.venueRevenue[0].yearlyBreakdown[1].revenue, 1000000);

  assert.equal(d.eventRevenue.length, 3);
  assert.equal(d.zoneRevenue.length, 2);

  for (const call of calls.filter(c => !/AS currentYear/i.test(c.sql))) {
    assert.match(call.sql, /e\.organizer_id = \?/);
    assert.ok(call.params.includes('organizer-1'));
  }
});

test('revenue analytics supports month drill-down and venue filter without hiding other venues', async () => {
  const { response, calls } = await loadAnalytics('ADMIN', {
    year: '2026',
    month: '12',
    location: 'SVĐ Mỹ Đình'
  });
  assert.equal(response.success, true);
  const d = response.data;
  assert.equal(d.selectedMonth, 12);
  assert.equal(d.selectedLocation, 'SVĐ Mỹ Đình');
  assert.equal(d.dailyRevenue.length, 31);
  assert.equal(d.dailyRevenue[4].revenue, 200000);
  assert.equal(d.dailyRevenue[14].revenue, 400000);
  assert.equal(d.venueRevenue.length, 2);
  assert.equal(d.eventRevenue.length, 2);
  assert.ok(d.eventRevenue.every(ev => ev.location === 'SVĐ Mỹ Đình'));
  assert.ok(calls.every(c => !c.sql.includes('e.organizer_id = ?')));
  assert.ok(calls.some(c => c.sql.includes('TRIM(e.location) = ?') && c.params.includes('SVĐ Mỹ Đình')));
});
