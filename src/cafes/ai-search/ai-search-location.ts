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
