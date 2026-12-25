const accentGroups = [
  'àáảãạăằắẳẵặâầấẩẫậ',
  'èéẻẽẹêềếểễệ',
  'ìíỉĩị',
  'òóỏõọôồốổỗộơờớởỡợ',
  'ùúủũụưừứửữự',
  'ỳýỷỹỵ',
  'đ',
];
export const accentCharacters = accentGroups.join('');
export const plainCharacters = accentGroups
  .map((group, index) => 'aeiouyd'[index].repeat(group.length))
  .join('');

export function foldPlace(value: string) {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/đ/g, 'd');
}

const personalPlace =
  /^(?:toi|minh|em|day|cho (?:toi|minh|em)|vi tri (?:cua )?(?:toi|minh|em)|me|here|my (?:current )?location)(?=$|[\s.,?!])/;

export function userLocationRequested(query: string) {
  return /\b(?:near(?:by)?|around|gan|quanh)\s+(?:toi|minh|em|day|cho (?:toi|minh|em)|vi tri (?:cua )?(?:toi|minh|em)|me|here|my (?:current )?location)(?=$|[\s.,?!])/.test(
    foldPlace(query),
  );
}

export function namedPlace(query: string): string | null {
  const tail = query.match(/(?:^|\s)(?:g[ầa]n|quanh|near|around)\s+([^,;?!]+)/iu)?.[1];
  if (!tail || personalPlace.test(foldPlace(tail)) || /^nhat(?:\s|$)/.test(foldPlace(tail)))
    return null;
  const place = tail
    .split(
      /\s+(?:(?:có )?giá(?: nước)?|dưới|trên|mở cửa|đang mở|under|within|không|thì sao|yên tĩnh|quiet|có|ở quận|ở phường)(?=\s|$)/iu,
    )[0]
    .replace(/^(?:đường|phố|khu vực|street)\s+/iu, '')
    .trim();
  return place.length >= 2 && place.length <= 120 ? place : null;
}

export function previousSearchUsedGps(context?: string) {
  if (!context) return false;
  try {
    return JSON.parse(context)?.filters?.nearMe === true;
  } catch {
    return false;
  }
}

const hcmSuffix = /[,\s]+(?:(?:thanh pho|tp\.?)\s*)?(?:ho chi minh(?: city)?|h\.?\s*c\.?\s*m\.?|sai gon)$/;

const streetAliases = new Map([
  ['2 ba trung', 'Hai Bà Trưng'],
  ['hai ba trung', 'Hai Bà Trưng'],
  ['cach mang thang 8', 'Cách Mạng Tháng 8'],
  ['cach mang thang tam', 'Cách Mạng Tháng 8'],
  ['cmt8', 'Cách Mạng Tháng 8'],
]);

export function simpleAddressQuery(query: string) {
  if (streetSearchRadius(query)) query = withoutStreetRadius(query);
  const text = foldPlace(query).trim().replace(/[?!.]+$/, '');
  const streetQuestion = text.match(
    /^(?:(?:vay|the|con) )?(?:(?:co quan (?:ca phe )?nao|tim quan(?: ca phe)?|quan nao) )?(?:gan|quanh) (?:(duong|pho) )?(.+?)(?: khong| thi sao)?$/,
  );
  const location = streetQuestion?.[2] ?? text;
  const citySuffix = location.match(hcmSuffix);
  if (!streetQuestion && !citySuffix) return null;
  const street = location.replace(hcmSuffix, '').replace(/^(?:duong|pho) /, '').trim();
  const alias = streetAliases.get(street);
  if (
    (!alias && !streetQuestion?.[1] && !/^(?:duong|pho) /.test(location)) ||
    !/^[\p{L}\d][\p{L}\d .'-]{1,79}$/u.test(street) ||
    /\b(?:quan|phuong|huyen|gia|duoi|tren|yen tinh|lam viec|hoc bai|doc sach|o cam|dang mo|mo cua|co|va|hay|hoac|km)\b/.test(street)
  ) return null;
  const original = namedPlace(query)?.replace(/[,\s]+(?:TP\.?\s*)?(?:Hồ Chí Minh|HCM|Sài Gòn)$/iu, '');
  return { place: alias ?? original ?? street, city: citySuffix ? 'Hồ Chí Minh' : null, street: !!streetQuestion };
}

export function resolveSearchLocation(
  query: string,
  context: string | undefined,
  filters: { district: string | null; name: string | null; place: string | null; nearMe: boolean },
) {
  const explicitPlace = namedPlace(streetSearchRadius(query) ? withoutStreetRadius(query) : query);
  const requestedGps = userLocationRequested(query);
  const samePlace = (value: string | null) =>
    typeof value === 'string' && explicitPlace && foldPlace(value) === foldPlace(explicitPlace);
  const place = explicitPlace
    ? ([filters.place, filters.district, filters.name].find(samePlace) ?? explicitPlace)
    : requestedGps ? null : filters.place;
  if (typeof place !== 'string' || !place.trim() || place.trim().length > 120) {
    filters.place = null;
    filters.nearMe = requestedGps || (filters.nearMe && previousSearchUsedGps(context));
    return;
  }

  const administrative = /^(?:quan|phuong|huyen|district|ward)\s+\S/u.test(foldPlace(place));
  if (administrative) filters.district = explicitPlace ? place : (filters.district ?? place);
  else if (explicitPlace && (!filters.district ||
    !foldPlace(query).includes(foldPlace(filters.district)) || samePlace(filters.district))) {
    filters.district = null;
  }
  if (!administrative && samePlace(filters.name)) filters.name = null;
  filters.place = administrative ? null : (streetAliases.get(foldPlace(place)) ?? place.trim());
  filters.nearMe = false;
}

const distancePhrase = /\b(?:trong(?: ban kinh)? |within )?(\d+(?:[.,]\d+)?)\s*(km|m)\b/iu;

export function streetSearchRadius(query: string) {
  const text = foldPlace(query);
  const distance = text.match(distancePhrase);
  if (!distance) return null;
  const km = Number(distance[1].replace(',', '.')) / (distance[2] === 'm' ? 1000 : 1);
  return km >= 0.1 && km <= 50 ? km : null;
}

export function withoutStreetRadius(query: string) {
  return query
    .replace(/\b(?:trong(?: bán kính)?|within)\s+(?=\d)/iu, '')
    .replace(/\b\d+(?:[.,]\d+)?\s*(?:km|m)\b\s*/iu, '')
    .replace(/\s+/g, ' ').trim();
}
