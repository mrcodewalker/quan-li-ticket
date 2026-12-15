import express from 'express';
import jwt from 'jsonwebtoken';
import { v4 as uuidv4 } from 'uuid';
import { pool } from '../config/db.js';
import { authenticateToken, authorizeRoles, getClientInfo } from '../middlewares/authMiddleware.js';
import { logSecurityEvent } from '../services/auditService.js';
import {
  ZONE_TIERS,
  MAX_ACTIVE_TICKETS_PER_EVENT,
  MAX_STADIUM_SEATS,
  FIXED_VENUE_LOCATION,
  computeTierPrice,
  computeEffectiveCapacity,
  parseTicketSeat,
  parseZonePrices,
  resolveZonePrice,
  validateAndNormalizeZonePrices
} from '../config/ticketTiers.js';

const router = express.Router();

export async function ensureEventColumns() {
  try {
    await pool.execute('ALTER TABLE events ADD COLUMN zone_prices TEXT NULL');
  } catch (err) {
    if (err.code !== 'ER_DUP_FIELDNAME' && err.errno !== 1060) {
      console.warn('[Events] Event column migration warning:', err.message);
    }
  }

  // Chuẩn hóa dữ liệu cũ nếu sự kiện có total_tickets / available_tickets vượt quá sức chứa sân (416 ghế)
  try {
    await pool.execute(
      `UPDATE events e
       SET total_tickets = LEAST(total_tickets, ?),
           available_tickets = GREATEST(0, LEAST(
             available_tickets,
             LEAST(total_tickets, ?) - (
               (SELECT COUNT(*) FROM tickets t WHERE t.event_id = e.id AND t.status IN ('ACTIVE', 'USED'))
               + (SELECT COUNT(*) FROM orders o WHERE o.event_id = e.id AND o.status = 'PENDING' AND o.expires_at > NOW())
             )
           ))
       WHERE total_tickets > ? OR available_tickets > ?`,
      [MAX_STADIUM_SEATS, MAX_STADIUM_SEATS, MAX_STADIUM_SEATS, MAX_STADIUM_SEATS]
    );
  } catch (err) {
    console.warn('[Events] Capacity normalization warning:', err.message);
  }

  // Đồng bộ toàn bộ sự kiện về 1 sân cố định duy nhất khớp mô hình 3D 416 ghế
  try {
    await pool.execute(
      `UPDATE events SET location = ? WHERE location IS NULL OR location <> ?`,
      [FIXED_VENUE_LOCATION, FIXED_VENUE_LOCATION]
    );
  } catch (err) {
    console.warn('[Events] Fixed location normalization warning:', err.message);
  }
}

function withParsedZonePrices(eventRow) {
  if (!eventRow) return eventRow;
  const occupiedCount = Number(eventRow.occupied_count || 0);
  const effectiveCap = computeEffectiveCapacity(eventRow, occupiedCount);
  const { occupied_count: _ignored, ...rest } = eventRow;
  return {
    ...rest,
    total_tickets: effectiveCap.totalTickets,
    available_tickets: effectiveCap.availableTickets,
    max_stadium_seats: MAX_STADIUM_SEATS,
    zone_prices: parseZonePrices(eventRow.zone_prices)
  };
}

function parseOptionalInt(value, min, max) {
  if (value === undefined || value === null || value === '' || String(value).toUpperCase() === 'ALL') {
    return null;
  }
  const parsed = Number.parseInt(String(value), 10);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    return null;
  }
  return parsed;
}

function normalizeVenueLocation(location) {
  const trimmed = String(location || '').trim();
  return trimmed || 'Chưa cập nhật địa điểm';
}

function roundPercent(part, total) {
  if (!total || total <= 0 || !part || part <= 0) return 0;
  return Number(((part / total) * 100).toFixed(1));
}

/**
 * Lấy danh sách tất cả sự kiện mở bán
 */
router.get('/', async (req, res) => {
  try {
    const [events] = await pool.execute(`
      SELECT e.id, e.title, e.description, e.location, e.start_time, e.end_time,
             e.total_tickets, e.available_tickets, e.ticket_price, e.zone_prices, e.status, e.created_at,
             u.full_name as organizer_name,
             (
               (SELECT COUNT(*) FROM tickets t WHERE t.event_id = e.id AND t.status IN ('ACTIVE', 'USED'))
               + (SELECT COUNT(*) FROM orders o WHERE o.event_id = e.id AND o.status = 'PENDING' AND o.expires_at > NOW())
             ) AS occupied_count
      FROM events e
      LEFT JOIN users u ON e.organizer_id = u.id
      ORDER BY e.start_time ASC
    `);

    res.json({
      success: true,
      data: events.map(withParsedZonePrices)
    });
  } catch (error) {
    console.error('[Events] Fetch error:', error);
    res.status(500).json({ success: false, error: 'Internal server error.' });
  }
});

/**
 * Dashboard tổng hợp cho Ban Tổ Chức (RBAC: ORGANIZER, ADMIN)
 * GET /api/events/organizer/dashboard
 */
router.get('/organizer/dashboard', authenticateToken, authorizeRoles('ORGANIZER', 'ADMIN'), async (req, res) => {
  try {
    const isAdmin = req.user.role === 'ADMIN';
    const organizerFilter = isAdmin ? '' : ' AND e.organizer_id = ?';
    const organizerParams = isAdmin ? [] : [req.user.id];
    const [revRows] = await pool.execute(
      `SELECT COALESCE(SUM(amount), 0) as totalRevenue, COUNT(*) as paidOrders
       FROM orders o JOIN events e ON e.id = o.event_id
       WHERE o.status = 'PAID'${organizerFilter}`,
      organizerParams
    );
    const [eventRevenueRows] = await pool.execute(
      `SELECT e.id AS eventId, e.title AS title,
              COALESCE(SUM(o.amount), 0) AS revenue, COUNT(o.id) AS paidOrders
       FROM events e
       LEFT JOIN orders o ON o.event_id = e.id AND o.status = 'PAID'
       WHERE 1 = 1${organizerFilter}
       GROUP BY e.id, e.title
       ORDER BY revenue DESC, e.title ASC`,
      organizerParams
    );
    const eventRevenue = eventRevenueRows.map(row => ({
      eventId: row.eventId,
      title: row.title,
      revenue: Number(row.revenue || 0),
      paidOrders: Number(row.paidOrders || 0)
    }));
    const [todayRows] = await pool.execute("SELECT DATE_FORMAT(CURDATE(), '%Y-%m-%d') AS today");
    const [dailyRows] = await pool.execute(
      `SELECT DATE_FORMAT(o.paid_at, '%Y-%m-%d') AS day,
              COALESCE(SUM(o.amount), 0) AS revenue, COUNT(*) AS paidOrders
       FROM orders o JOIN events e ON e.id = o.event_id
       WHERE o.status = 'PAID'
         AND o.paid_at >= CURDATE() - INTERVAL 6 DAY
         AND o.paid_at < CURDATE() + INTERVAL 1 DAY${organizerFilter}
       GROUP BY DATE_FORMAT(o.paid_at, '%Y-%m-%d')
       ORDER BY day`,
      organizerParams
    );
    const today = todayRows[0].today;
    const revenueByDay = new Map(dailyRows.map(row => [row.day, row]));
    const dailyRevenue = Array.from({ length: 7 }, (_, index) => {
      const date = new Date(`${today}T00:00:00Z`);
      date.setUTCDate(date.getUTCDate() - 6 + index);
      const day = date.toISOString().slice(0, 10);
      const row = revenueByDay.get(day);
      return {
        day,
        revenue: Number(row?.revenue || 0),
        paidOrders: Number(row?.paidOrders || 0)
      };
    });
    const [tktRows] = await pool.execute(
      `SELECT
         COUNT(*) as totalIssued,
         SUM(CASE WHEN t.status = 'ACTIVE' THEN 1 ELSE 0 END) as activeTickets,
         SUM(CASE WHEN t.status = 'USED' THEN 1 ELSE 0 END) as checkedInTickets,
         SUM(CASE WHEN t.status = 'REVOKED' THEN 1 ELSE 0 END) as revokedTickets
       FROM tickets t JOIN events e ON e.id = t.event_id
       WHERE 1 = 1${organizerFilter}`,
      organizerParams
    );
    const [alertRows] = isAdmin ? await pool.execute(
      `SELECT COUNT(*) as securityAlerts
       FROM security_audit_logs
       WHERE severity IN ('CRITICAL', 'HIGH', 'WARNING')`
    ) : [[{ securityAlerts: 0 }]];
    const [events] = await pool.execute(
      `SELECT e.id, e.title, e.location, e.start_time, e.total_tickets, e.available_tickets,
              e.ticket_price, e.zone_prices, e.status,
              (SELECT COUNT(*) FROM tickets t WHERE t.event_id = e.id) as issued_count,
              (SELECT COUNT(*) FROM tickets t WHERE t.event_id = e.id AND t.status = 'USED') as used_count,
              (
                (SELECT COUNT(*) FROM tickets t WHERE t.event_id = e.id AND t.status IN ('ACTIVE', 'USED'))
                + (SELECT COUNT(*) FROM orders o WHERE o.event_id = e.id AND o.status = 'PENDING' AND o.expires_at > NOW())
              ) AS occupied_count
       FROM events e
       WHERE 1 = 1${organizerFilter}
       ORDER BY e.start_time ASC`,
      organizerParams
    );
    const [recentTickets] = await pool.execute(
      `SELECT t.id, t.ticket_code, t.status, t.issued_at,
              e.title as event_title, u.full_name as owner_name, u.email as owner_email
       FROM tickets t
       JOIN events e ON t.event_id = e.id
       JOIN users u ON t.current_owner_id = u.id
       WHERE 1 = 1${organizerFilter}
       ORDER BY t.issued_at DESC
       LIMIT 25`,
      organizerParams
    );

    // Mask email để bảo vệ PII khách hàng trên bảng quản trị
    const maskedTickets = recentTickets.map(t => {
      const parts = String(t.owner_email || '').split('@');
      const maskedEmail = parts.length === 2
        ? `${parts[0].slice(0, 3)}***@${parts[1]}`
        : '***';
      return {
        ...t,
        owner_email: maskedEmail
      };
    });

    res.json({
      success: true,
      data: {
        summary: {
          totalRevenue: Number(revRows[0]?.totalRevenue || 0),
          paidOrders: Number(revRows[0]?.paidOrders || 0),
          totalIssued: Number(tktRows[0]?.totalIssued || 0),
          activeTickets: Number(tktRows[0]?.activeTickets || 0),
          checkedInTickets: Number(tktRows[0]?.checkedInTickets || 0),
          revokedTickets: Number(tktRows[0]?.revokedTickets || 0),
          securityAlerts: Number(alertRows[0]?.securityAlerts || 0)
        },
        eventRevenue,
        dailyRevenue,
        events: events.map(withParsedZonePrices),
        recentTickets: maskedTickets
      }
    });
  } catch (error) {
    console.error('[Events] Organizer dashboard error:', error);
    res.status(500).json({ success: false, error: 'Internal server error.' });
  }
});

/**
 * Thống kê doanh thu chi tiết theo tháng, năm, từng sân (địa điểm) và từng sự kiện
 * GET /api/events/organizer/revenue-analytics?year=2026&month=12&location=...
 */
router.get('/organizer/revenue-analytics', authenticateToken, authorizeRoles('ORGANIZER', 'ADMIN'), async (req, res) => {
  try {
    const isAdmin = req.user.role === 'ADMIN';
    const organizerFilter = isAdmin ? '' : ' AND e.organizer_id = ?';
    const organizerParams = isAdmin ? [] : [req.user.id];

    const [nowRows] = await pool.execute(
      'SELECT YEAR(CURDATE()) AS currentYear, MONTH(CURDATE()) AS currentMonth'
    );
    const currentYear = Number(nowRows[0]?.currentYear || new Date().getUTCFullYear());
    const currentMonth = Number(nowRows[0]?.currentMonth || (new Date().getUTCMonth() + 1));

    const requestedYear = parseOptionalInt(req.query?.year, 2000, 2100);
    const selectedYear = requestedYear ?? currentYear;
    const selectedMonth = parseOptionalInt(req.query?.month, 1, 12);
    const rawLocation = typeof req.query?.location === 'string' ? req.query.location.trim() : '';
    const selectedLocation = rawLocation && rawLocation.toUpperCase() !== 'ALL' ? rawLocation : null;

    const locationFilter = selectedLocation ? ' AND TRIM(e.location) = ?' : '';
    const locationParams = selectedLocation ? [selectedLocation] : [];
    const scopedFilter = `${organizerFilter}${locationFilter}`;
    const scopedParams = [...organizerParams, ...locationParams];
    const paidAtExpr = 'COALESCE(o.paid_at, o.created_at)';

    const [yearListRows] = await pool.execute(
      `SELECT DISTINCT YEAR(${paidAtExpr}) AS year
       FROM orders o
       JOIN events e ON e.id = o.event_id
       WHERE o.status = 'PAID'${organizerFilter}
       ORDER BY year DESC`,
      organizerParams
    );

    const availableYears = [...new Set([
      currentYear,
      selectedYear,
      ...yearListRows.map(r => Number(r.year)).filter(y => Number.isInteger(y) && y >= 2000)
    ])].sort((a, b) => b - a);
    const sortedYearsAsc = [...availableYears].sort((a, b) => a - b);

    const isMonthlyFilter = selectedMonth !== null;
    const currentPeriodSql = isMonthlyFilter
      ? `YEAR(${paidAtExpr}) = ? AND MONTH(${paidAtExpr}) = ?`
      : `YEAR(${paidAtExpr}) = ?`;
    const currentPeriodParams = isMonthlyFilter ? [selectedYear, selectedMonth] : [selectedYear];

    const prevYear = isMonthlyFilter && selectedMonth === 1 ? selectedYear - 1 : (isMonthlyFilter ? selectedYear : selectedYear - 1);
    const prevMonth = isMonthlyFilter ? (selectedMonth === 1 ? 12 : selectedMonth - 1) : null;
    const prevPeriodSql = isMonthlyFilter
      ? `YEAR(${paidAtExpr}) = ? AND MONTH(${paidAtExpr}) = ?`
      : `YEAR(${paidAtExpr}) = ?`;
    const prevPeriodParams = isMonthlyFilter ? [prevYear, prevMonth] : [prevYear];

    const [overviewRows] = await pool.execute(
      `SELECT
         COALESCE(SUM(o.amount), 0) AS allTimeRevenue,
         COUNT(*) AS allTimeOrders,
         COALESCE(SUM(CASE WHEN ${currentPeriodSql} THEN o.amount ELSE 0 END), 0) AS totalRevenue,
         COALESCE(SUM(CASE WHEN ${currentPeriodSql} THEN 1 ELSE 0 END), 0) AS paidOrders,
         COALESCE(SUM(CASE WHEN ${prevPeriodSql} THEN o.amount ELSE 0 END), 0) AS previousPeriodRevenue,
         COALESCE(SUM(CASE WHEN ${prevPeriodSql} THEN 1 ELSE 0 END), 0) AS previousPeriodOrders
       FROM orders o
       JOIN events e ON e.id = o.event_id
       WHERE o.status = 'PAID'${scopedFilter}`,
      [...currentPeriodParams, ...currentPeriodParams, ...prevPeriodParams, ...prevPeriodParams, ...scopedParams]
    );

    const ov = overviewRows[0] || {};
    const totalRevenue = Number(ov.totalRevenue || 0);
    const paidOrders = Number(ov.paidOrders || 0);
    const previousPeriodRevenue = Number(ov.previousPeriodRevenue || 0);
    const previousPeriodOrders = Number(ov.previousPeriodOrders || 0);
    const growthPercent = previousPeriodRevenue > 0
      ? Number((((totalRevenue - previousPeriodRevenue) / previousPeriodRevenue) * 100).toFixed(1))
      : null;

    const [yearlyRows] = await pool.execute(
      `SELECT YEAR(${paidAtExpr}) AS year,
              COALESCE(SUM(o.amount), 0) AS revenue,
              COUNT(*) AS paidOrders
       FROM orders o
       JOIN events e ON e.id = o.event_id
       WHERE o.status = 'PAID'${scopedFilter}
       GROUP BY YEAR(${paidAtExpr})
       ORDER BY year ASC`,
      scopedParams
    );
    const yearlyMap = new Map(yearlyRows.map(r => [Number(r.year), r]));
    const yearlyRevenue = sortedYearsAsc.map(year => {
      const row = yearlyMap.get(year);
      const rev = Number(row?.revenue || 0);
      const orders = Number(row?.paidOrders || 0);
      return {
        year,
        revenue: rev,
        paidOrders: orders,
        avgOrderValue: orders > 0 ? Math.round(rev / orders) : 0
      };
    });

    const [monthlyRows] = await pool.execute(
      `SELECT MONTH(${paidAtExpr}) AS month,
              COALESCE(SUM(o.amount), 0) AS revenue,
              COUNT(*) AS paidOrders
       FROM orders o
       JOIN events e ON e.id = o.event_id
       WHERE o.status = 'PAID'
         AND YEAR(${paidAtExpr}) = ?${scopedFilter}
       GROUP BY MONTH(${paidAtExpr})
       ORDER BY month ASC`,
      [selectedYear, ...scopedParams]
    );
    const monthlyMap = new Map(monthlyRows.map(r => [Number(r.month), r]));
    const monthlyRevenue = Array.from({ length: 12 }, (_, idx) => {
      const month = idx + 1;
      const row = monthlyMap.get(month);
      const rev = Number(row?.revenue || 0);
      const orders = Number(row?.paidOrders || 0);
      return {
        month,
        label: `T${month}`,
        year: selectedYear,
        revenue: rev,
        paidOrders: orders,
        avgOrderValue: orders > 0 ? Math.round(rev / orders) : 0
      };
    });

    let dailyRevenue = [];
    if (isMonthlyFilter) {
      const [dailyRows] = await pool.execute(
        `SELECT DATE_FORMAT(${paidAtExpr}, '%Y-%m-%d') AS day,
                DAY(${paidAtExpr}) AS dayOfMonth,
                COALESCE(SUM(o.amount), 0) AS revenue,
                COUNT(*) AS paidOrders
         FROM orders o
         JOIN events e ON e.id = o.event_id
         WHERE o.status = 'PAID'
           AND YEAR(${paidAtExpr}) = ?
           AND MONTH(${paidAtExpr}) = ?${scopedFilter}
         GROUP BY DATE_FORMAT(${paidAtExpr}, '%Y-%m-%d'), DAY(${paidAtExpr})
         ORDER BY dayOfMonth ASC`,
        [selectedYear, selectedMonth, ...scopedParams]
      );
      const dailyMap = new Map(dailyRows.map(r => [Number(r.dayOfMonth), r]));
      const daysInMonth = new Date(Date.UTC(selectedYear, selectedMonth, 0)).getUTCDate();
      dailyRevenue = Array.from({ length: daysInMonth }, (_, idx) => {
        const dayOfMonth = idx + 1;
        const dd = String(dayOfMonth).padStart(2, '0');
        const mm = String(selectedMonth).padStart(2, '0');
        const row = dailyMap.get(dayOfMonth);
        return {
          day: `${selectedYear}-${mm}-${dd}`,
          dayOfMonth,
          revenue: Number(row?.revenue || 0),
          paidOrders: Number(row?.paidOrders || 0)
        };
      });
    }

    const [eventSummaryRows] = await pool.execute(
      `SELECT e.id AS eventId,
              e.title AS title,
              e.location AS location,
              e.status AS status,
              COALESCE(SUM(CASE WHEN ${currentPeriodSql} THEN o.amount ELSE 0 END), 0) AS revenue,
              COALESCE(SUM(CASE WHEN ${currentPeriodSql} THEN 1 ELSE 0 END), 0) AS paidOrders
       FROM events e
       LEFT JOIN orders o ON o.event_id = e.id AND o.status = 'PAID'
       WHERE 1 = 1${organizerFilter}
       GROUP BY e.id, e.title, e.location, e.status
       ORDER BY revenue DESC, e.title ASC`,
      [...currentPeriodParams, ...currentPeriodParams, ...organizerParams]
    );

    const [eventMonthlyRows] = await pool.execute(
      `SELECT e.id AS eventId,
              e.location AS location,
              MONTH(${paidAtExpr}) AS month,
              COALESCE(SUM(o.amount), 0) AS revenue,
              COUNT(*) AS paidOrders
       FROM orders o
       JOIN events e ON e.id = o.event_id
       WHERE o.status = 'PAID'
         AND YEAR(${paidAtExpr}) = ?${organizerFilter}
       GROUP BY e.id, e.location, MONTH(${paidAtExpr})
       ORDER BY month ASC`,
      [selectedYear, ...organizerParams]
    );

    const [eventYearlyRows] = await pool.execute(
      `SELECT e.id AS eventId,
              e.location AS location,
              YEAR(${paidAtExpr}) AS year,
              COALESCE(SUM(o.amount), 0) AS revenue,
              COUNT(*) AS paidOrders
       FROM orders o
       JOIN events e ON e.id = o.event_id
       WHERE o.status = 'PAID'${organizerFilter}
       GROUP BY e.id, e.location, YEAR(${paidAtExpr})
       ORDER BY year ASC`,
      organizerParams
    );

    const eventMonthlyIndex = new Map();
    const venueMonthlyIndex = new Map();
    for (const row of eventMonthlyRows) {
      const m = Number(row.month);
      const rev = Number(row.revenue || 0);
      const orders = Number(row.paidOrders || 0);
      const loc = normalizeVenueLocation(row.location);

      if (!eventMonthlyIndex.has(row.eventId)) eventMonthlyIndex.set(row.eventId, new Map());
      eventMonthlyIndex.get(row.eventId).set(m, { revenue: rev, paidOrders: orders });

      if (!venueMonthlyIndex.has(loc)) venueMonthlyIndex.set(loc, new Map());
      const prevVenueMonth = venueMonthlyIndex.get(loc).get(m) || { revenue: 0, paidOrders: 0 };
      venueMonthlyIndex.get(loc).set(m, {
        revenue: prevVenueMonth.revenue + rev,
        paidOrders: prevVenueMonth.paidOrders + orders
      });
    }

    const eventYearlyIndex = new Map();
    const venueYearlyIndex = new Map();
    for (const row of eventYearlyRows) {
      const y = Number(row.year);
      const rev = Number(row.revenue || 0);
      const orders = Number(row.paidOrders || 0);
      const loc = normalizeVenueLocation(row.location);

      if (!eventYearlyIndex.has(row.eventId)) eventYearlyIndex.set(row.eventId, new Map());
      eventYearlyIndex.get(row.eventId).set(y, { revenue: rev, paidOrders: orders });

      if (!venueYearlyIndex.has(loc)) venueYearlyIndex.set(loc, new Map());
      const prevVenueYear = venueYearlyIndex.get(loc).get(y) || { revenue: 0, paidOrders: 0 };
      venueYearlyIndex.get(loc).set(y, {
        revenue: prevVenueYear.revenue + rev,
        paidOrders: prevVenueYear.paidOrders + orders
      });
    }

    const buildMonthlyBreakdown = (monthMap) =>
      Array.from({ length: 12 }, (_, idx) => {
        const month = idx + 1;
        const entry = monthMap?.get(month);
        const rev = Number(entry?.revenue || 0);
        const orders = Number(entry?.paidOrders || 0);
        return {
          month,
          label: `T${month}`,
          year: selectedYear,
          revenue: rev,
          paidOrders: orders,
          avgOrderValue: orders > 0 ? Math.round(rev / orders) : 0
        };
      });

    const buildYearlyBreakdown = (yearMap) =>
      sortedYearsAsc.map(year => {
        const entry = yearMap?.get(year);
        const rev = Number(entry?.revenue || 0);
        const orders = Number(entry?.paidOrders || 0);
        return {
          year,
          revenue: rev,
          paidOrders: orders,
          avgOrderValue: orders > 0 ? Math.round(rev / orders) : 0
        };
      });

    const venueMap = new Map();
    let allVenuesPeriodRevenue = 0;
    for (const row of eventSummaryRows) {
      const loc = normalizeVenueLocation(row.location);
      const rev = Number(row.revenue || 0);
      const orders = Number(row.paidOrders || 0);
      allVenuesPeriodRevenue += rev;
      if (!venueMap.has(loc)) {
        venueMap.set(loc, { location: loc, revenue: 0, paidOrders: 0, eventCount: 0 });
      }
      const acc = venueMap.get(loc);
      acc.revenue += rev;
      acc.paidOrders += orders;
      acc.eventCount += 1;
    }

    const venueRevenue = [...venueMap.values()]
      .sort((a, b) => (b.revenue - a.revenue) || a.location.localeCompare(b.location))
      .map(v => ({
        location: v.location,
        revenue: v.revenue,
        paidOrders: v.paidOrders,
        eventCount: v.eventCount,
        sharePercent: roundPercent(v.revenue, allVenuesPeriodRevenue),
        avgOrderValue: v.paidOrders > 0 ? Math.round(v.revenue / v.paidOrders) : 0,
        monthlyBreakdown: buildMonthlyBreakdown(venueMonthlyIndex.get(v.location)),
        yearlyBreakdown: buildYearlyBreakdown(venueYearlyIndex.get(v.location))
      }));

    const scopedEventRows = selectedLocation
      ? eventSummaryRows.filter(row => normalizeVenueLocation(row.location) === selectedLocation)
      : eventSummaryRows;

    const eventRevenue = scopedEventRows.map(row => {
      const rev = Number(row.revenue || 0);
      const orders = Number(row.paidOrders || 0);
      return {
        eventId: row.eventId,
        title: row.title,
        location: normalizeVenueLocation(row.location),
        status: row.status || 'UPCOMING',
        revenue: rev,
        paidOrders: orders,
        sharePercent: roundPercent(rev, totalRevenue),
        avgOrderValue: orders > 0 ? Math.round(rev / orders) : 0,
        monthlyBreakdown: buildMonthlyBreakdown(eventMonthlyIndex.get(row.eventId)),
        yearlyBreakdown: buildYearlyBreakdown(eventYearlyIndex.get(row.eventId))
      };
    });

    const [zoneRows] = await pool.execute(
      `SELECT COALESCE(NULLIF(TRIM(o.seat_zone), ''), 'STANDARD') AS zone,
              COALESCE(SUM(o.amount), 0) AS revenue,
              COUNT(*) AS paidOrders
       FROM orders o
       JOIN events e ON e.id = o.event_id
       WHERE o.status = 'PAID'
         AND ${currentPeriodSql}${scopedFilter}
       GROUP BY COALESCE(NULLIF(TRIM(o.seat_zone), ''), 'STANDARD')
       ORDER BY revenue DESC, zone ASC`,
      [...currentPeriodParams, ...scopedParams]
    );
    const zoneRevenue = zoneRows.map(row => {
      const rev = Number(row.revenue || 0);
      return {
        zone: row.zone,
        revenue: rev,
        paidOrders: Number(row.paidOrders || 0),
        sharePercent: roundPercent(rev, totalRevenue)
      };
    });

    const topVenue = venueRevenue.find(v => v.revenue > 0) || null;
    const topEvent = eventRevenue.find(ev => ev.revenue > 0) || null;

    res.json({
      success: true,
      data: {
        selectedYear,
        selectedMonth,
        selectedLocation,
        currentYear,
        currentMonth,
        availableYears,
        overview: {
          totalRevenue,
          paidOrders,
          ticketsSold: paidOrders,
          avgOrderValue: paidOrders > 0 ? Math.round(totalRevenue / paidOrders) : 0,
          allTimeRevenue: Number(ov.allTimeRevenue || 0),
          allTimeOrders: Number(ov.allTimeOrders || 0),
          previousPeriodRevenue,
          previousPeriodOrders,
          growthPercent,
          bestVenue: topVenue ? {
            location: topVenue.location,
            revenue: topVenue.revenue,
            paidOrders: topVenue.paidOrders
          } : null,
          bestEvent: topEvent ? {
            eventId: topEvent.eventId,
            title: topEvent.title,
            location: topEvent.location,
            revenue: topEvent.revenue,
            paidOrders: topEvent.paidOrders
          } : null
        },
        yearlyRevenue,
        monthlyRevenue,
        dailyRevenue,
        venueRevenue,
        eventRevenue,
        zoneRevenue
      }
    });
  } catch (error) {
    console.error('[Events] Organizer revenue analytics error:', error);
    res.status(500).json({ success: false, error: 'Internal server error.' });
  }
});

/**
 * Nhật ký An ninh SIEM cho Ban Tổ Chức (RBAC: ORGANIZER, ADMIN)
 * GET /api/events/organizer/audit-logs
 */
router.get('/organizer/audit-logs', authenticateToken, authorizeRoles('ORGANIZER', 'ADMIN'), async (req, res) => {
  try {
    const [logs] = await pool.execute(
      `SELECT id, user_id, action, severity, ip_address, details, created_at
       FROM security_audit_logs
       ORDER BY created_at DESC
       LIMIT 40`
    );
    res.json({ success: true, data: logs });
  } catch (error) {
    console.error('[Events] Audit logs error:', error);
    res.status(500).json({ success: false, error: 'Internal server error.' });
  }
});

/**
 * Cập nhật trạng thái đóng/mở bán sự kiện (RBAC: ORGANIZER, ADMIN)
 * PUT /api/events/:id/status
 */
router.put('/:id/status', authenticateToken, authorizeRoles('ORGANIZER', 'ADMIN'), async (req, res) => {
  const { id } = req.params;
  const { status } = req.body || {};
  const { ip, userAgent } = getClientInfo(req);

  if (!['UPCOMING', 'ONGOING', 'COMPLETED', 'CANCELLED'].includes(status)) {
    return res.status(400).json({ success: false, error: 'Invalid event status.' });
  }

  try {
    await pool.execute('UPDATE events SET status = ? WHERE id = ?', [status, id]);
    await logSecurityEvent({
      userId: req.user.id,
      action: 'EVENT_STATUS_UPDATED',
      severity: 'INFO',
      ipAddress: ip,
      userAgent,
      details: { eventId: id, status }
    });
    res.json({ success: true, message: `Đã cập nhật trạng thái sự kiện sang ${status}.` });
  } catch (error) {
    console.error('[Events] Update status error:', error);
    res.status(500).json({ success: false, error: 'Internal server error.' });
  }
});

/**
 * Cập nhật bảng giá vé theo từng khu vực/hạng vé hoặc giá gốc (RBAC: ORGANIZER, ADMIN)
 * PUT /api/events/:id/pricing
 */
router.put('/:id/pricing', authenticateToken, authorizeRoles('ORGANIZER', 'ADMIN'), async (req, res) => {
  const { id } = req.params;
  const { ticketPrice, zonePrices } = req.body || {};
  const { ip, userAgent } = getClientInfo(req);

  const parsedZonesResult = validateAndNormalizeZonePrices(zonePrices);
  if (!parsedZonesResult.ok) {
    return res.status(400).json({ success: false, error: parsedZonesResult.error });
  }

  let explicitBasePrice = null;
  if (ticketPrice !== undefined && ticketPrice !== null && ticketPrice !== '') {
    const num = Number(ticketPrice);
    if (!Number.isFinite(num) || num <= 0) {
      return res.status(400).json({ success: false, error: 'Giá vé gốc phải lớn hơn 0.' });
    }
    explicitBasePrice = Math.round(num);
  }

  const normalizedZonePrices = parsedZonesResult.zonePrices;
  if (explicitBasePrice === null && !normalizedZonePrices) {
    return res.status(400).json({
      success: false,
      error: 'Vui lòng cung cấp giá gốc hoặc bảng giá riêng cho ít nhất một khu vực.'
    });
  }

  try {
    const [existingRows] = await pool.execute(
      'SELECT id, organizer_id, ticket_price, zone_prices FROM events WHERE id = ?',
      [id]
    );
    if (existingRows.length === 0) {
      return res.status(404).json({ success: false, error: 'Event not found.' });
    }

    const existing = existingRows[0];
    if (req.user.role !== 'ADMIN' && existing.organizer_id !== req.user.id) {
      return res.status(403).json({ success: false, error: 'Bạn không có quyền chỉnh giá sự kiện này.' });
    }

    const nextBasePrice = explicitBasePrice !== null
      ? explicitBasePrice
      : (normalizedZonePrices['PREM-S'] || Math.min(...Object.values(normalizedZonePrices)));
    const serializedZonePrices = normalizedZonePrices ? JSON.stringify(normalizedZonePrices) : null;

    await pool.execute(
      'UPDATE events SET ticket_price = ?, zone_prices = ? WHERE id = ?',
      [nextBasePrice, serializedZonePrices, id]
    );

    await logSecurityEvent({
      userId: req.user.id,
      action: 'EVENT_PRICING_UPDATED',
      severity: 'INFO',
      ipAddress: ip,
      userAgent,
      details: { eventId: id, ticketPrice: nextBasePrice, zonePrices: normalizedZonePrices }
    });

    const updatedEvent = { ticket_price: nextBasePrice, zone_prices: normalizedZonePrices };
    const zones = ZONE_TIERS.map(tier => ({
      code: tier.code,
      name: tier.name,
      multiplier: tier.multiplier,
      price: resolveZonePrice(updatedEvent, tier),
      isCustomPrice: Boolean(normalizedZonePrices && normalizedZonePrices[tier.code])
    }));

    res.json({
      success: true,
      message: 'Đã cập nhật bảng giá sự kiện thành công.',
      data: {
        eventId: id,
        ticketPrice: nextBasePrice,
        zonePrices: normalizedZonePrices,
        zones
      }
    });
  } catch (error) {
    console.error('[Events] Update pricing error:', error);
    res.status(500).json({ success: false, error: 'Internal server error.' });
  }
});

/**
 * Lấy ngữ cảnh đặt vé & sơ đồ ghế thời gian thực (6 Zone Tiers + ghế đã bán/đang giữ + hạn mức X/6)
 * GET /api/events/:id/booking-context
 */
router.get('/:id/booking-context', async (req, res) => {
  const { id } = req.params;

  // Optional auth parsing: nếu client gửi Bearer token hợp lệ thì trả về hạn mức cá nhân;
  // nếu token hết hạn trả 401 để OkHttp TokenAuthenticator tự động refresh
  let authUserId = null;
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];
  if (token && process.env.JWT_SECRET) {
    try {
      const decoded = jwt.verify(token, process.env.JWT_SECRET);
      authUserId = decoded?.id || null;
    } catch (err) {
      return res.status(401).json({ success: false, error: 'Invalid or expired access token.' });
    }
  }

  try {
    const [eventRows] = await pool.execute(
      `SELECT e.*, u.full_name as organizer_name
       FROM events e
       LEFT JOIN users u ON e.organizer_id = u.id
       WHERE e.id = ?`,
      [id]
    );

    if (eventRows.length === 0) {
      return res.status(404).json({ success: false, error: 'Event not found.' });
    }

    const event = eventRows[0];

    const [ticketRows] = await pool.execute(
      `SELECT ticket_code FROM tickets WHERE event_id = ? AND status IN ('ACTIVE', 'USED')`,
      [id]
    );

    const [pendingOrderRows] = await pool.execute(
      `SELECT seat_zone, seat_number FROM orders
       WHERE event_id = ? AND status = 'PENDING' AND expires_at > NOW() AND seat_zone IS NOT NULL AND seat_number IS NOT NULL`,
      [id]
    );

    const soldSeats = [];
    const soldSet = new Set();
    for (const row of ticketRows) {
      const parsed = parseTicketSeat(row.ticket_code);
      if (parsed.seatZone && parsed.seatNumber) {
        const key = `${parsed.seatZone}${parsed.seatNumber}`;
        if (!soldSet.has(key)) {
          soldSet.add(key);
          soldSeats.push(key);
        }
      }
    }

    const heldSeats = [];
    const heldSet = new Set();
    for (const row of pendingOrderRows) {
      const key = `${String(row.seat_zone).toUpperCase()}${row.seat_number}`;
      if (!soldSet.has(key) && !heldSet.has(key)) {
        heldSet.add(key);
        heldSeats.push(key);
      }
    }

    let userActiveTickets = 0;
    let userPendingOrders = 0;
    if (authUserId) {
      const [tktCnt] = await pool.execute(
        `SELECT COUNT(*) as cnt FROM tickets WHERE current_owner_id = ? AND event_id = ? AND status = 'ACTIVE'`,
        [authUserId, id]
      );
      const [ordCnt] = await pool.execute(
        `SELECT COUNT(*) as cnt FROM orders WHERE user_id = ? AND event_id = ? AND status = 'PENDING' AND expires_at > NOW()`,
        [authUserId, id]
      );
      userActiveTickets = Number(tktCnt[0]?.cnt || 0);
      userPendingOrders = Number(ordCnt[0]?.cnt || 0);
    }

    const totalOccupied = Math.max(soldSet.size + heldSet.size, ticketRows.length + pendingOrderRows.length);
    const effectiveCap = computeEffectiveCapacity(event, totalOccupied);
    const eventForResponse = withParsedZonePrices({
      ...event,
      occupied_count: totalOccupied
    });

    const customZonePrices = parseZonePrices(event.zone_prices);
    const zones = ZONE_TIERS.map(tier => {
      const { seatNumbers } = tier;
      let takenInZone = 0;
      for (const seat of seatNumbers) {
        const key = `${tier.code}${seat}`;
        if (soldSet.has(key) || heldSet.has(key)) {
          takenInZone++;
        }
      }
      const zoneRemaining = Math.max(0, seatNumbers.length - takenInZone);
      return {
        code: tier.code,
        name: tier.name,
        multiplier: tier.multiplier,
        price: resolveZonePrice(event, tier),
        isCustomPrice: Boolean(customZonePrices && customZonePrices[tier.code]),
        perks: tier.perks,
        totalSeats: seatNumbers.length,
        availableSeats: Math.min(zoneRemaining, effectiveCap.availableTickets),
        seatNumbers
      };
    });

    res.json({
      success: true,
      data: {
        event: eventForResponse,
        maxStadiumSeats: MAX_STADIUM_SEATS,
        maxTicketsPerEvent: MAX_ACTIVE_TICKETS_PER_EVENT,
        userActiveTickets,
        userPendingOrders,
        userTotalActive: userActiveTickets + userPendingOrders,
        zones,
        soldSeats,
        heldSeats
      }
    });
  } catch (error) {
    console.error('[Events] Booking context error:', error);
    res.status(500).json({ success: false, error: 'Internal server error.' });
  }
});

/**
 * Lấy chi tiết một sự kiện
 */
router.get('/:id', async (req, res) => {
  const { id } = req.params;
  try {
    const [rows] = await pool.execute(
      `SELECT e.*, u.full_name as organizer_name, u.email as organizer_email,
              (
                (SELECT COUNT(*) FROM tickets t WHERE t.event_id = e.id AND t.status IN ('ACTIVE', 'USED'))
                + (SELECT COUNT(*) FROM orders o WHERE o.event_id = e.id AND o.status = 'PENDING' AND o.expires_at > NOW())
              ) AS occupied_count
       FROM events e
       LEFT JOIN users u ON e.organizer_id = u.id
       WHERE e.id = ?`,
      [id]
    );

    if (rows.length === 0) {
      return res.status(404).json({ success: false, error: 'Event not found.' });
    }

    res.json({
      success: true,
      data: withParsedZonePrices(rows[0])
    });
  } catch (error) {
    console.error('[Events] Get event error:', error);
    res.status(500).json({ success: false, error: 'Internal server error.' });
  }
});

/**
 * Tạo sự kiện mới (Chỉ dành cho ORGANIZER hoặc ADMIN)
 */
router.post('/', authenticateToken, authorizeRoles('ORGANIZER', 'ADMIN'), async (req, res) => {
  const { title, description, startTime, endTime, totalTickets, ticketPrice, zonePrices } = req.body;
  const { ip, userAgent } = getClientInfo(req);

  if (!title || !startTime || !endTime) {
    return res.status(400).json({ success: false, error: 'Title, startTime and endTime are required.' });
  }
  const fixedLocation = FIXED_VENUE_LOCATION;

  const parsedZonesResult = validateAndNormalizeZonePrices(zonePrices);
  if (!parsedZonesResult.ok) {
    return res.status(400).json({ success: false, error: parsedZonesResult.error });
  }
  const normalizedZonePrices = parsedZonesResult.zonePrices;

  const eventId = uuidv4();
  const rawTickets = totalTickets === undefined || totalTickets === null || totalTickets === ''
    ? 100
    : Number(totalTickets);
  if (!Number.isInteger(rawTickets) || rawTickets < 1 || rawTickets > MAX_STADIUM_SEATS) {
    return res.status(400).json({
      success: false,
      error: `Tổng số vé phải từ 1 đến ${MAX_STADIUM_SEATS} (sức chứa tối đa của sân).`
    });
  }
  const ticketCount = rawTickets;
  const rawPrice = parseFloat(ticketPrice);
  const price = Number.isFinite(rawPrice) && rawPrice > 0
    ? Math.round(rawPrice)
    : (normalizedZonePrices ? (normalizedZonePrices['PREM-S'] || Math.min(...Object.values(normalizedZonePrices))) : 0.00);
  const serializedZonePrices = normalizedZonePrices ? JSON.stringify(normalizedZonePrices) : null;

  try {
    await pool.execute(
      `INSERT INTO events (id, title, description, location, start_time, end_time, organizer_id, total_tickets, available_tickets, ticket_price, zone_prices)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [eventId, title, description || '', fixedLocation, new Date(startTime), new Date(endTime), req.user.id, ticketCount, ticketCount, price, serializedZonePrices]
    );

    await logSecurityEvent({
      userId: req.user.id,
      action: 'EVENT_CREATED',
      severity: 'INFO',
      ipAddress: ip,
      userAgent,
      details: { eventId, title, location: fixedLocation, totalTickets: ticketCount, price, zonePrices: normalizedZonePrices }
    });

    res.status(201).json({
      success: true,
      message: 'Event created successfully.',
      data: { eventId, title, location: fixedLocation, totalTickets: ticketCount, ticketPrice: price, zonePrices: normalizedZonePrices }
    });
  } catch (error) {
    console.error('[Events] Create event error:', error);
    res.status(500).json({ success: false, error: 'Internal server error.' });
  }
});

export default router;

