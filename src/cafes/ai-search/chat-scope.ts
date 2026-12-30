import { foldPlace, simpleAddressQuery } from './ai-search-location';

export function lacksChatData(query: string, context?: string) {
  const text = foldPlace(query);
  // ponytail: reject known unsupported lookups before inference. Add a data source before supporting them.
  const liveData =
    /\b(?:thoi tiet|du bao thoi tiet|weather|traffic|giao thong|ket qua bong da|live score|ty gia)\b/.test(
      text,
    );
  const cafeSearch = /\b(?:quan|cafes?|coffee shop)\b/.test(text);
  const unsupportedCafeDetails =
    (cafeSearch || Boolean(context)) &&
    (/\b(?:khong co o cam|without (?:a )?power outlets?)\b/.test(text) ||
      /\b(?:mo|dong|open|close)\b.{0,28}\b(?:luc\s+\d{1,2}|\d{1,2}\s*(?:gio|h|am|pm)\b|ngay mai|tomorrow)\b/.test(
        text,
      ));
  const needsPreviousTurn =
    !context &&
    (/\b(?:quan|mon|loai|cach) (?:do|nay|dau tien|thu (?:nhat|hai|ba|tu|nam|\d+))\b|\b(?:those cafes|that drink|the (?:first|second|third) cafe)\b/.test(
      text,
    ) ||
      /^(?:con|the con)\s+(?:duoi|tren)\b/.test(text));
  return liveData || unsupportedCafeDetails || needsPreviousTurn;
}

const coffeeTerms =
  /\b(?:ca phe|coffee|espresso|cold brew|cappuccino|latte|flat white|americano|mocha|macchiato|robusta|arabica|cafe sua|cafe trung|cafe muoi|pha phin|pour[ -]?over|aeropress|brew|rang hat)\b/;

export function canAnswerCoffeeChat(query: string, context?: string) {
  const text = foldPlace(query);
  if (
    /^(?:xin chao|chao|hello|hi|hey|cam on|thank(?:s| you))(?:\s+(?:ban|nhe|nha|nhieu|ai|there|so much))*[!.\s]*$/.test(
      text,
    )
  ) {
    return true;
  }
  if (/\b(?:quan|cafes|coffee shop)\b/.test(text)) return false;
  if (coffeeTerms.test(text)) return true;

  const refersBack = /\b(?:do|nay|vay|the nao|the sao|tai nha|o nha|at home|that|it|this)\b/.test(text);
  if (!context || !refersBack) return false;
  try {
    const previous = JSON.parse(context);
    return typeof previous?.answer === 'string' && coffeeTerms.test(foldPlace(previous.answer));
  } catch {
    return false;
  }
}

export function canSearchCafeCatalog(query: string, context?: string) {
  const text = foldPlace(query);
  if (
    /(?:^|\s)quán(?=$|[\s.,?!])/iu.test(query) ||
    /\b(?:ca phe|cafes?|coffee shops?|coffee|cafeteria|quan nao|tim quan|may quan|bao nhieu quan)\b/.test(
      text,
    )
  )
    return true;
  if (simpleAddressQuery(query) || workSetting(query)) return true;
  if (!context) return false;
  try {
    return !!JSON.parse(context)?.filters;
  } catch {
    return false;
  }
}

export function asksForPowerOutlets(query: string) {
  return /\b(?:o cam|power outlets?|charging sockets?)\b/.test(foldPlace(query));
}

export function isOutletRefinement(query: string) {
  return /^(?:(?:con )?co quan nao |quan nao |con )?(?:co )?(?:o cam|power outlets?|charging sockets?)(?: khong)?[?!.]*$/.test(
    foldPlace(query),
  );
}

export function workSetting(query: string) {
  const text = foldPlace(query)
    .replace(/\blam veic\d{0,2}(?=\s*(?:a)?[?!.]*$)/, 'lam viec')
    .replace(/\s+a(?=[?!.]*$)/, '');
  const address = text.match(/^(?:quan(?: ca phe)?(?: nao)?|tim quan) o (?:duong|pho) (.+?) (?:phu hop |de )?(?:ngoi )?(?:lam viec|hoc bai|hoc tap)[?!.]*$/);
  const place = address?.[1] ?? null;
  if (place && (!/^[a-z][a-z0-9 ]{1,79}$/.test(place) ||
      /\b(?:gia|duoi|tren|quan|phuong|dang mo|hoac|co o cam)\b/.test(place))) return;
  const refinement = place ? text.replace(` o duong ${place}`, '').replace(` o pho ${place}`, '') : text;
  const match = refinement.match(
    /^(?:(?:(?:con )?quan(?: ca phe)?(?: nao)?|co quan nao|tim quan)\s+|(?=(?:phu hop|de|ngoi) ))(?:(rong rai|thoang mat|yen tinh)\s+)?(?:phu hop |de )?(?:ngoi )?(lam viec|hoc bai|hoc tap)(?:\s+o quan (\d{1,2}))?(?:\s+(?:khong|thi sao))?[?!.]*$/,
  );
  if (!match) return;
  return {
    purpose: match[2] === 'lam viec' ? ('work' as const) : ('study' as const),
    preference: { 'rong rai': 'rộng rãi', 'thoang mat': 'thoáng mát', 'yen tinh': 'yên tĩnh' }[
      match[1]
    ],
    district: match[3] ? `Quận ${match[3]}` : null,
    place: place ? query.match(/(?:đường|phố|duong|pho)\s+(.+?)\s+(?:(?:phù hợp|để|ngồi|làm|học|phu hop|de|ngoi|lam|hoc)\s)/iu)?.[1] ?? place : null,
  };
}
