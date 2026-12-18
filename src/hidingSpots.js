import { bayToWorld } from './island.js';

const SPOT_DEFS = [
  // ======================== VÙNG THẤP (12 chỗ: id 1..12) ========================
  // 1 nhà chính trên bãi cát + đảo phụ, cầu gỗ, cầu tàu, cụm dù/đá
  { id: 1, u: 8.8, v: 12.2, zone: 'low', isHouse: true, floorOffset: 0.42, label: 'Trong Nhà nghỉ chân ven cầu tàu' },
  { id: 2, u: -18.5, v: 41.5, zone: 'low', label: 'Bờ cát đảo phụ trái' },
  { id: 3, u: -11.5, v: 44.5, zone: 'low', label: 'Đầu cầu treo đảo trái' },
  { id: 4, u: 6.5, v: 46.5, zone: 'low', label: 'Cụm đá đảo phụ giữa' },
  { id: 5, u: -28.0, v: 15.2, zone: 'low', label: 'Đầu cầu tàu phía tây' },
  { id: 6, u: 14.5, v: 16.0, zone: 'low', label: 'Dưới đầu cầu tàu trung tâm' },
  { id: 7, u: -18.0, v: 14.5, zone: 'low', label: 'Cụm dù che bãi cát tây' },
  { id: 8, u: -5.8, v: 14.8, zone: 'low', label: 'Cụm ghế dài bãi cát giữa' },
  { id: 9, u: 17.2, v: 14.8, zone: 'low', label: 'Cạnh giá ván lướt sóng' },
  { id: 10, u: 26.5, v: 16.2, zone: 'low', label: 'Đầu cầu gỗ nối đảo phải' },
  { id: 11, u: 45.0, v: 29.0, zone: 'low', label: 'Bờ cát đảo phụ phải' },
  { id: 12, u: 65.5, v: 31.5, zone: 'low', label: 'Cồn cát đảo ngoài cùng phải' },

  // ======================== VÙNG GIỮA (16 chỗ: id 13..28) ========================
  // 12 chỗ bên trong/hiên 2 cụm làng chân đồi & chân Hải đăng (isHouse: true) + 4 bụi rậm/rặng dừa
  { id: 13, u: -33.0, v: -2.5, zone: 'mid', isHouse: true, floorOffset: 0.16, label: 'Trong nhà tiki cụm chân đồi trái' },
  { id: 14, u: -33.6, v: -1.4, zone: 'mid', isHouse: true, floorOffset: 0.16, label: 'Hiên trước nhà tiki cụm trái' },
  { id: 15, u: -23.5, v: -5.7, zone: 'mid', isHouse: true, floorOffset: 0.65, label: 'Trong bungalow xanh cụm trái' },
  { id: 16, u: -23.0, v: -4.4, zone: 'mid', isHouse: true, floorOffset: 0.65, label: 'Hiên bungalow xanh cụm trái' },
  { id: 17, u: -16.0, v: -1.8, zone: 'mid', isHouse: true, floorOffset: 0.45, label: 'Trong chòi gỗ cụm chân đồi trái' },
  { id: 18, u: -15.4, v: -3.2, zone: 'mid', isHouse: true, label: 'Sau chòi gỗ cụm chân đồi trái' },
  { id: 19, u: 19.5, v: -2.4, zone: 'mid', isHouse: true, floorOffset: 0.65, label: 'Trong bungalow đỏ cụm phải' },
  { id: 20, u: 20.1, v: -1.2, zone: 'mid', isHouse: true, floorOffset: 0.65, label: 'Hiên bungalow đỏ cụm phải' },
  { id: 21, u: 28.5, v: -5.2, zone: 'mid', isHouse: true, floorOffset: 0.16, label: 'Trong nhà tiki cụm chân đồi phải' },
  { id: 22, u: 29.2, v: -4.0, zone: 'mid', isHouse: true, floorOffset: 0.16, label: 'Hiên nhà tiki cụm chân đồi phải' },
  { id: 23, u: 36.5, v: -1.4, zone: 'mid', isHouse: true, floorOffset: 0.65, label: 'Trong bungalow vàng cụm phải' },
  { id: 24, u: 47.5, v: 9.8, zone: 'mid', isHouse: true, label: 'Chân Hải đăng mỏm đá phải' },
  { id: 25, u: -16.5, v: 46.5, zone: 'mid', label: 'Chân Hải đăng đảo phụ trái' },
  { id: 26, u: -8.0, v: 3.5, zone: 'mid', label: 'Dưới tán rừng dừa trung tâm tây' },
  { id: 27, u: 0.5, v: 1.5, zone: 'mid', label: 'Bụi rậm chân đồi trung tâm' },
  { id: 28, u: 9.5, v: 2.8, zone: 'mid', label: 'Rặng dừa bãi trung tâm đông' },

  // ======================== VÙNG CAO (10 chỗ: id 29..38) ========================
  // 7 chỗ trong/cạnh các công trình đồi cao (isHouse: true) + 3 sống núi/mỏm đá cao
  { id: 29, u: 3.5, v: -14.5, zone: 'high', isHouse: true, floorOffset: 0.45, label: 'Trong chân Tháp canh trên đồi' },
  { id: 30, u: -50.0, v: -11.5, zone: 'high', isHouse: true, floorOffset: 0.16, label: 'Trong chòi tiki mũi đá trái' },
  { id: 31, u: -26.5, v: -20.5, zone: 'high', isHouse: true, floorOffset: 0.45, label: 'Trong nhà gỗ đồi cao tây' },
  { id: 32, u: -7.5, v: -22.7, zone: 'high', isHouse: true, floorOffset: 0.65, label: 'Trong bungalow đồi cao trung tâm' },
  { id: 33, u: 27.5, v: -20.0, zone: 'high', isHouse: true, floorOffset: 0.45, label: 'Trong nhà gỗ đồi cao đông' },
  { id: 34, u: -13.0, v: -25.2, zone: 'high', isHouse: true, label: 'Cửa Cối xay gió đồi tây' },
  { id: 35, u: 18.0, v: -26.2, zone: 'high', isHouse: true, label: 'Cửa Cối xay gió đồi đông' },
  { id: 36, u: 0.0, v: -34.0, zone: 'high', label: 'Sống núi cỏ xanh cao nhất' },
  { id: 37, u: -38.0, v: -31.0, zone: 'high', label: 'Mỏm đá cao đỉnh đồi tây bắc' },
  { id: 38, u: 44.0, v: -25.0, zone: 'high', label: 'Mỏm đá cao đồi đông bắc' },
];

export const HOUSE_SPOT_IDS = SPOT_DEFS.filter((s) => s.isHouse).map((s) => s.id);

/**
 * Generates and validates the 38 hiding spots (12 low, 16 mid, 10 high, 20 house spots)
 * grounded directly onto the final rendered bay terrain & house decks.
 */
export function createHidingSpots(getExactMeshHeight) {
  const spots = SPOT_DEFS.map((def) => {
    const wp = bayToWorld(def.u, def.v);
    const groundY = getExactMeshHeight(wp.x, wp.z);
    if (groundY < 0.2) {
      console.warn(`[hidingSpots] Spot #${def.id} (${def.label}) has low y=${groundY.toFixed(2)}m`);
    }
    const y = Math.max(0.25, groundY) + (def.floorOffset || 0);
    return {
      id: def.id,
      zone: def.zone,
      isHouse: Boolean(def.isHouse),
      label: def.label,
      position: {
        x: Number(wp.x.toFixed(3)),
        y: Number(y.toFixed(3)),
        z: Number(wp.z.toFixed(3)),
      },
    };
  });

  const counts = { low: 0, mid: 0, high: 0 };
  for (const s of spots) counts[s.zone]++;
  if (spots.length !== 38 || counts.low !== 12 || counts.mid !== 16 || counts.high !== 10) {
    throw new Error(
      `[hidingSpots] Invalid zone counts: total=${spots.length}, low=${counts.low}, mid=${counts.mid}, high=${counts.high}`
    );
  }

  return spots;
}
