import assert from 'node:assert/strict';
import test from 'node:test';
import router from '../src/routes/eventRoutes.js';
import { pool } from '../src/config/db.js';

const dashboardHandler = router.stack
  .find(layer => layer.route?.path === '/organizer/dashboard')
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
