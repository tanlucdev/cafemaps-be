import { foldPlace } from './ai-search-location';

// ponytail: recognize explicit filter phrases. Let inference handle the rest.
const searchPrefix =
  /^(?:(?:vay|the|con) )?(?:tim(?: giup minh)?|goi y(?: giup minh)?|co|find|show me)?\s*(?:quan(?: ca phe)?(?: nao)?|coffee shops?|cafes?)\b/;
const amount = '(\\d{1,7})\\s*(k|nghin|ngan|vnd|dong)?';
const range = new RegExp(
  `^(?:gia(?: nuoc)? |tu )?${amount}\\s*(?:[-–—]|den|toi)\\s*${amount}(?=$|[ ,;.!?])`,
);
const limit = new RegExp(
  `^(?:gia(?: nuoc)? )?(duoi|toi da|tren|tu|under|up to|from) ${amount}(?=$|[ ,;.!?])`,
);
const districts = [
  'Bình Thạnh',
  'Phú Nhuận',
  'Tân Bình',
  'Tân Phú',
  'Gò Vấp',
  'Bình Tân',
  'Thủ Đức',
  'Bình Chánh',
  'Nhà Bè',
  'Hóc Môn',
  'Củ Chi',
  'Cần Giờ',
];

export function districtFollowUp(query: string) {
  const match = foldPlace(query).trim().match(
    /^(?:(?:the con|vay con|con|the|vay) )?(?:o |tai |in )?(?:(?:quan|district) (\d{1,2})|(?:quan |huyen )?([a-z ]+?))(?: thi sao)?[?!.]*$/,
  );
  if (match?.[1]) return `Quận ${Number(match[1])}`;
  return districts.find((district) => foldPlace(district) === match?.[2]);
}

const vnd = (value: string, unit?: string) =>
  Number(value) * (/^(k|nghin|ngan)$/.test(unit ?? '') ? 1000 : 1);

export function parseCatalogFilters(query: string) {
  const text = foldPlace(query).replace(/\s+/g, ' ').trim();
  if (
    !searchPrefix.test(text) ||
    /\b(?:khong can|khong co|khong o|khong phai|ngoai tru|tru quan|hoac|hay la|without|except|either|or)\b/.test(
      text,
    )
  )
    return null;

  const filters = {
    district: null as string | null,
    nearMe: false,
    priceMin: null as number | null,
    priceMax: null as number | null,
    openNow: false,
    requiresPowerOutlet: false,
    vibes: [] as ('quiet' | 'nature')[],
    purposes: [] as ('work' | 'study')[],
  };
  let remaining = text.replace(searchPrefix, '');
  for (;;) {
    remaining = remaining
      .trim()
      .replace(/^[,;]\s*|^(?:va|and)\s+/i, '')
      .trim();
    const priceRange = remaining.match(range);
    const priceLimit = remaining.match(limit);
    const districtText = remaining.replace(
      /^(?:(?:o|tai|khu vuc|in) )?(?:quan |huyen |district )?/,
      '',
    );
    const district = districts.find((name) =>
      new RegExp(`^${foldPlace(name)}\\b`).test(districtText),
    );
    const numberedDistrict = remaining.match(
      /^(?:(?:o|tai|khu vuc|in) )?(?:quan|district) (\d{1,2})\b/,
    );
    const matches = [
      [
        /^(?:gan (?:toi|minh)|quanh day|near me)\b/,
        () => {
          filters.nearMe = true;
        },
      ],
      [
        /^(?:co )?(?:o cam(?: dien)?|power outlets?)\b/,
        () => {
          filters.requiresPowerOutlet = true;
        },
      ],
      [
        /^(?:dang mo(?: cua)?|open now)\b/,
        () => {
          filters.openNow = true;
        },
      ],
      [
        /^(?:yen tinh|quiet)\b/,
        () => {
          filters.vibes.push('quiet');
        },
      ],
      [
        /^(?:thien nhien|nature)\b/,
        () => {
          filters.vibes.push('nature');
        },
      ],
      [
        /^(?:phu hop |de )?lam viec\b/,
        () => {
          filters.purposes.push('work');
        },
      ],
      [
        /^(?:phu hop |de )?hoc (?:bai|tap)\b/,
        () => {
          filters.purposes.push('study');
        },
      ],
    ] as const;
    if (priceRange && (priceRange[2] || priceRange[4])) {
      filters.priceMin = Math.max(
        filters.priceMin ?? 0,
        vnd(priceRange[1], priceRange[2] ?? priceRange[4]),
      );
      filters.priceMax = Math.min(
        filters.priceMax ?? Infinity,
        vnd(priceRange[3], priceRange[4] ?? priceRange[2]),
      );
      remaining = remaining.slice(priceRange[0].length);
    } else if (priceLimit?.[3]) {
      const price = vnd(priceLimit[2], priceLimit[3]);
      if (['tren', 'tu', 'from'].includes(priceLimit[1]))
        filters.priceMin = Math.max(filters.priceMin ?? 0, price);
      else filters.priceMax = Math.min(filters.priceMax ?? Infinity, price);
      remaining = remaining.slice(priceLimit[0].length);
    } else if (numberedDistrict || district) {
      const value = numberedDistrict ? `Quận ${Number(numberedDistrict[1])}` : district!;
      if (filters.district && filters.district !== value) return null;
      filters.district = value;
      remaining = numberedDistrict
        ? remaining.slice(numberedDistrict[0].length)
        : districtText.slice(foldPlace(district!).length);
    } else {
      const match = matches.find(([pattern]) => pattern.test(remaining));
      if (!match) break;
      match[1]();
      remaining = remaining.replace(match[0], '');
    }
  }

  if (
    !(
      filters.district ||
      filters.nearMe ||
      filters.priceMin !== null ||
      filters.priceMax !== null ||
      filters.openNow ||
      filters.requiresPowerOutlet ||
      filters.vibes.length ||
      filters.purposes.length
    ) ||
    (filters.district && filters.nearMe) ||
    Math.max(filters.priceMin ?? 0, filters.priceMax ?? 0) > 10_000_000 ||
    (filters.priceMin !== null && filters.priceMax !== null && filters.priceMin > filters.priceMax)
  )
    return null;

  const remainder = remaining
    .replace(/(?:^|\s)(?:khong|thi sao)(?=[?!. ]*$)/, '')
    .replace(/[?!. ]+$/, '');
  if (!remainder) return { filters, partial: false, preference: null };
  if (/^(?:phu hop |de |hop )?doc sach$/.test(remainder))
    return { filters, partial: false, preference: 'phù hợp đọc sách' };

  // A partial answer is safe for an unverified ambience preference, not a different location or negated filter.
  const preference =
    /^(?:co )?(?:nang chieu|nhieu cay|khong gian thoang mat|ban (?:ben|canh) cua so|thoang mat|rong rai)(?: de doc sach)?$/;
  return preference.test(remainder) ? { filters, partial: true, preference: null } : null;
}
