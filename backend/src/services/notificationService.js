import { v4 as uuidv4 } from 'uuid';
import { pool } from '../config/db.js';

export async function ensureNotificationsTable() {
  try {
    await pool.execute(`
      CREATE TABLE IF NOT EXISTS user_notifications (
        id VARCHAR(36) PRIMARY KEY,
        user_id VARCHAR(36) NOT NULL,
        type VARCHAR(32) NOT NULL DEFAULT 'SYSTEM',
        title VARCHAR(180) NOT NULL,
        message TEXT NOT NULL,
        is_read TINYINT(1) NOT NULL DEFAULT 0,
        metadata JSON NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_notif_user_created (user_id, created_at),
        INDEX idx_notif_user_unread (user_id, is_read)
      )
    `);
  } catch (err) {
    console.warn('[Notifications] Could not auto-create user_notifications table:', err.message);
  }
}

/**
 * Ghi nhận thông báo mới vào hộp thư người dùng để đồng bộ lên In-App Notification Center
 * và đẩy thông báo thanh trạng thái hệ thống (Android System Notification).
 */
export async function createUserNotification({
  userId,
  type = 'SYSTEM',
  title,
  message,
  metadata = null
}) {
  if (!userId || !title || !message) return null;
  const id = uuidv4();
  try {
    await pool.execute(
      `INSERT INTO user_notifications (id, user_id, type, title, message, is_read, metadata)
       VALUES (?, ?, ?, ?, ?, 0, ?)`,
      [id, userId, type, title, message, metadata ? JSON.stringify(metadata) : null]
    );
    return id;
  } catch (err) {
    console.warn('[Notifications] Insert warning:', err.message);
    return null;
  }
}
