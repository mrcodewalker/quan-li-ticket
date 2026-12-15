export const MAX_ACTIVE_TICKETS_PER_EVENT = 6;

function createSeatNumbers(count) {
  return Array.from({ length: count }, (_, i) => String(10 + i));
}

export const ZONE_TIERS = [
  {
    code: 'STAGE-V',
    name: 'Stage View 360°',
    multiplier: 1.5,
    seatNumbers: createSeatNumbers(40),
    perks: 'Sát sân khấu trung tâm · Lối đi ưu tiên · Check-in TEE'
  },
  {
    code: 'VIP-A',
    name: 'VIP Khu A',
    multiplier: 1.4,
    seatNumbers: createSeatNumbers(48),
    perks: 'Góc nhìn chính diện · Khu vực ngồi riêng · Quà tặng sự kiện'
  },
  {
    code: 'VIP-B',
    name: 'VIP Khu B',
    multiplier: 1.3,
    seatNumbers: createSeatNumbers(48),
    perks: 'Cánh phải sân khấu · Ghế đánh số cố định'
  },
  {
    code: 'PLATINUM',
    name: 'Platinum Lounge',
    multiplier: 1.2,
    seatNumbers: createSeatNumbers(96),
    perks: 'Khán đài nâng cao · Tầm nhìn toàn cảnh'
  },
  {
    code: 'FANZONE',
    name: 'Fanzone Sôi động',
    multiplier: 1.1,
    seatNumbers: createSeatNumbers(64),
    perks: 'Khu vực tương tác gần sân khấu'
  },
  {
    code: 'PREM-S',
    name: 'Standard Tiêu chuẩn',
    multiplier: 1.0,
    seatNumbers: createSeatNumbers(120),
    perks: 'Vé tiêu chuẩn · Đầy đủ bảo mật ECDSA & TOTP 30s'
  }
];

export function getZoneTier(zoneCode) {
  const normalized = String(zoneCode || '').trim().toUpperCase();
  return ZONE_TIERS.find(t => t.code === normalized) || ZONE_TIERS[ZONE_TIERS.length - 1];
}

export function computeTierPrice(basePrice, multiplier) {
  const raw = Number(basePrice || 0) * Number(multiplier || 1);
  return Math.round(raw / 100) * 100;
}

export const MAX_STADIUM_SEATS = ZONE_TIERS.reduce((sum, tier) => sum + tier.seatNumbers.length, 0);

export const FIXED_VENUE_LOCATION = 'SVĐ SecureTicket Arena 360°, Hà Nội';

/**
 * Chuẩn hóa sức chứa & số vé còn lại thực tế theo cả hạn mức sự kiện và trần ghế của sân (416 ghế)
 */
export function computeEffectiveCapacity(event, occupiedCount = 0) {
  const rawTotal = Math.max(0, Number(event?.total_tickets ?? event?.totalTickets ?? 0));
  const rawAvailable = Math.max(0, Number(event?.available_tickets ?? event?.availableTickets ?? 0));
  const occupied = Math.max(0, Number(occupiedCount || 0));
  const totalTickets = Math.min(rawTotal, MAX_STADIUM_SEATS);
  const seatsRemaining = Math.max(0, MAX_STADIUM_SEATS - occupied);
  const availableTickets = Math.max(0, Math.min(rawAvailable, seatsRemaining, totalTickets));
  return {
    totalTickets,
    availableTickets,
    maxStadiumSeats: MAX_STADIUM_SEATS
  };
}

const VALID_ZONE_CODES = new Set(ZONE_TIERS.map(t => t.code));

/**
 * Parse chuỗi JSON hoặc object `zone_prices` từ MySQL thành map { [zoneCode]: price } hợp lệ
 */
export function parseZonePrices(rawZonePrices) {
  if (!rawZonePrices) return null;
  let obj = rawZonePrices;
  if (typeof rawZonePrices === 'string') {
    const trimmed = rawZonePrices.trim();
    if (!trimmed) return null;
    try {
      obj = JSON.parse(trimmed);
    } catch {
      return null;
    }
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;

  const result = {};
  for (const [rawCode, rawPrice] of Object.entries(obj)) {
    const code = String(rawCode || '').trim().toUpperCase();
    if (!VALID_ZONE_CODES.has(code)) continue;
    const price = Number(rawPrice);
    if (Number.isFinite(price) && price > 0) {
      result[code] = Math.round(price);
    }
  }
  return Object.keys(result).length > 0 ? result : null;
}

/**
 * Trả về giá bán của 1 hạng vé/khu vực: ưu tiên giá chủ sân tự chỉnh (`zone_prices`),
 * nếu chưa cấu hình riêng cho khu vực đó thì fallback về giá gốc * hệ số.
 */
export function resolveZonePrice(event, tierOrCode) {
  const tier = typeof tierOrCode === 'string' ? getZoneTier(tierOrCode) : (tierOrCode || getZoneTier());
  const customMap = parseZonePrices(event?.zone_prices ?? event?.zonePrices);
  if (customMap && Number.isFinite(customMap[tier.code]) && customMap[tier.code] > 0) {
    return customMap[tier.code];
  }
  return computeTierPrice(event?.ticket_price ?? event?.ticketPrice ?? 0, tier.multiplier);
}

/**
 * Kiểm tra & chuẩn hóa payload `zonePrices` từ Organizer/Admin khi tạo hoặc cập nhật giá sự kiện
 */
export function validateAndNormalizeZonePrices(rawInput) {
  if (rawInput === undefined || rawInput === null) {
    return { ok: true, zonePrices: null };
  }
  if (typeof rawInput !== 'object' || Array.isArray(rawInput)) {
    return { ok: false, error: 'zonePrices phải là object ánh xạ mã khu vực sang giá tiền (VND).' };
  }
  const entries = Object.entries(rawInput);
  if (entries.length === 0) {
    return { ok: true, zonePrices: null };
  }

  const normalized = {};
  for (const [rawCode, rawVal] of entries) {
    const code = String(rawCode || '').trim().toUpperCase();
    if (!VALID_ZONE_CODES.has(code)) {
      return { ok: false, error: `Mã khu vực '${rawCode}' không hợp lệ.` };
    }
    if (rawVal === null || rawVal === undefined || rawVal === '') continue;
    const price = Number(rawVal);
    if (!Number.isFinite(price) || price <= 0) {
      return { ok: false, error: `Giá của khu vực ${code} phải lớn hơn 0.` };
    }
    normalized[code] = Math.round(price);
  }
  return {
    ok: true,
    zonePrices: Object.keys(normalized).length > 0 ? normalized : null
  };
}

/**
 * Tách zone và seatNumber từ ticket_code dạng "VIP-A12-8F91" hoặc "PREM-S129-ABCD"
 */
export function parseTicketSeat(ticketCode) {
  if (!ticketCode) return { seatZone: null, seatNumber: null };
  const upper = String(ticketCode).toUpperCase();
  for (const tier of ZONE_TIERS) {
    if (upper.startsWith(tier.code)) {
      const rest = upper.slice(tier.code.length);
      const match = rest.match(/^(\d{2,3})-/);
      if (match) {
        return { seatZone: tier.code, seatNumber: match[1] };
      }
    }
  }
  return { seatZone: null, seatNumber: null };
}
