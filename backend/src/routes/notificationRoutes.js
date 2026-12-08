import express from 'express';
import { pool } from '../config/db.js';
import { authenticateToken } from '../middlewares/authMiddleware.js';
import { createRateLimiter } from '../middlewares/securityMiddleware.js';

const router = express.Router();

const notifRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 60,
  keyPrefix: 'notifications'
});

/**
 * Lấy danh sách thông báo giao dịch & bảo mật của người dùng hiện tại
 * GET /api/notifications
 */
router.get('/', authenticateToken, notifRateLimiter, async (req, res) => {
  try {
    const [rows] = await pool.execute(
      `SELECT id, type, title, message, is_read, metadata, created_at
       FROM user_notifications
       WHERE user_id = ?
       ORDER BY created_at DESC
       LIMIT 40`,
      [req.user.id]
    );

    const [unreadRows] = await pool.execute(
      `SELECT COUNT(*) as unreadCount
       FROM user_notifications
       WHERE user_id = ? AND is_read = 0`,
      [req.user.id]
    );

    const items = rows.map(r => {
      let parsedMeta = null;
      if (r.metadata) {
        try {
          parsedMeta = typeof r.metadata === 'string' ? JSON.parse(r.metadata) : r.metadata;
        } catch (_) {
          parsedMeta = null;
        }
      }
      return {
        id: r.id,
        type: r.type,
        title: r.title,
        message: r.message,
        isRead: Boolean(r.is_read),
        metadata: parsedMeta,
        createdAt: r.created_at
      };
    });

    res.json({
      success: true,
      data: {
        unreadCount: Number(unreadRows[0]?.unreadCount || 0),
        notifications: items
      }
    });
  } catch (err) {
    console.error('[Notifications] Fetch error:', err);
    res.status(500).json({ success: false, error: 'Internal server error.' });
  }
});

/**
 * Đánh dấu đã đọc một thông báo
 * POST /api/notifications/:id/read
 */
router.post('/:id/read', authenticateToken, async (req, res) => {
  const { id } = req.params;
  try {
    await pool.execute(
      'UPDATE user_notifications SET is_read = 1 WHERE id = ? AND user_id = ?',
      [id, req.user.id]
    );
    res.json({ success: true, message: 'Notification marked as read.' });
  } catch (err) {
    console.error('[Notifications] Mark read error:', err);
    res.status(500).json({ success: false, error: 'Internal server error.' });
  }
});

/**
 * Đánh dấu đã đọc toàn bộ thông báo
 * POST /api/notifications/read-all
 */
router.post('/read-all', authenticateToken, async (req, res) => {
  try {
    await pool.execute(
      'UPDATE user_notifications SET is_read = 1 WHERE user_id = ? AND is_read = 0',
      [req.user.id]
    );
    res.json({ success: true, message: 'All notifications marked as read.' });
  } catch (err) {
    console.error('[Notifications] Mark all read error:', err);
    res.status(500).json({ success: false, error: 'Internal server error.' });
  }
});

export default router;
