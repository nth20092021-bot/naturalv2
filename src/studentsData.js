import { HOUSE_SPOT_IDS } from './hidingSpots.js';

export const HAIR_COLORS = {
  black: { hex: 0x18181c, label: 'Đen' },
  brown: { hex: 0x7a4826, label: 'Nâu' },
  blonde: { hex: 0xe6be60, label: 'Vàng' },
};

export const MALE_STUDENTS = [
  'Khải Hoàn',
  'Hoàng Nhân',
  'Hoàng Phúc',
  'Hoàng Quân',
  'Minh Triết',
];

export const FEMALE_STUDENTS = [
  'Thiên Ái',
  'Hải Anh',
  'Minh Anh',
  'Minh Châu',
  'Diễm Chi',
  'Se Kinl',
  'Nhã Kỳ',
  'Bảo Linh',
  'Trúc Linh',
  'Gia Mẫn',
  'Bảo Nghi',
  'Ánh Ngọc',
  'Thiên Ngọc',
  'Tâm Như',
  'Thảo Như',
  'Phúc Ni',
  'Ngọc Thuận',
  'Anh Thư',
  'Minh Thư',
  'Bảo Thy',
  'Phương Trang',
  'Thanh Vy',
  'Tường Vy',
  'Thanh Xuân',
];

function shuffleArray(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/**
 * Generates 29 students with hardcoded 5 male / 24 female roster
 * and exact 70/20/10 hair distribution (20 black, 6 brown, 3 blonde).
 */
export function createStudentsData() {
  const hairPool = shuffleArray([
    ...Array(20).fill('black'),
    ...Array(6).fill('brown'),
    ...Array(3).fill('blonde'),
  ]);

  // Prioritize running into houses/buildings first (20 house spots), fill remaining 9 students with outdoor spots
  const houseSet = new Set(HOUSE_SPOT_IDS);
  const houseSpots = shuffleArray([...HOUSE_SPOT_IDS]);
  const outdoorSpots = shuffleArray(
    Array.from({ length: 38 }, (_, i) => i + 1).filter((id) => !houseSet.has(id))
  );
  const spotPool = shuffleArray([...houseSpots, ...outdoorSpots].slice(0, 29));

  const roster = shuffleArray([
    ...MALE_STUDENTS.map((name) => ({ name, gender: 'male' })),
    ...FEMALE_STUDENTS.map((name) => ({ name, gender: 'female' })),
  ]);

  const students = roster.map((entry, idx) => {
    const hairType = hairPool[idx];
    return {
      id: idx + 1,
      name: entry.name,
      gender: entry.gender,
      hairType,
      hairColor: HAIR_COLORS[hairType].hex,
      spotId: spotPool[idx],
    };
  });

  // Assert exact counts
  const maleCount = students.filter((s) => s.gender === 'male').length;
  const femaleCount = students.filter((s) => s.gender === 'female').length;
  const blackCount = students.filter((s) => s.hairType === 'black').length;
  const brownCount = students.filter((s) => s.hairType === 'brown').length;
  const blondeCount = students.filter((s) => s.hairType === 'blonde').length;
  if (
    students.length !== 29 ||
    maleCount !== 5 ||
    femaleCount !== 24 ||
    blackCount !== 20 ||
    brownCount !== 6 ||
    blondeCount !== 3
  ) {
    throw new Error('[studentsData] Invalid roster or hair distribution.');
  }

  return students;
}

export const STUDENTS_DATA = createStudentsData();
