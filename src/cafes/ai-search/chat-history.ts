import { foldPlace } from './ai-search-location';
import { canAnswerCoffeeChat, workSetting } from './chat-scope';
import { districtFollowUp } from './catalog-filters';

type Summary = {
  question?: unknown;
  answer?: unknown;
  filters?: { name?: unknown };
  cafes?: unknown[];
  cafeIds?: unknown[];
};

function readSummary(raw?: string): Summary | null {
  try {
    const value: unknown = raw ? JSON.parse(raw) : null;
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Summary) : null;
  } catch {
    return null;
  }
}

const ordinalWords = ['nhat', 'hai', 'ba', 'tu', 'nam'];
const englishOrdinals = ['first', 'second', 'third', 'fourth', 'fifth'];

export function cafeOrdinal(query: string): number | undefined {
  const reference = foldPlace(query)
    .trim()
    .replace(/[?!.]+$/, '')
    .replace(/[,;]+/g, ' ')
    .replace(
      /\s+(?:luc nay|ban dau|trong danh sach (?:luc nay|dau tien)|from the (?:earlier|first) list)(?=\s|$)/,
      '',
    )
    .replace(/\s+/g, ' ');
  const ordinal = reference.match(
    /^(?:(?:con |cho minh xem |quay lai |xem lai )?quan (?:thu )?|(?:what about |show me |go back to )?the )(dau tien|nhat|hai|ba|tu|nam|[1-5](?:st|nd|rd|th)?|first|second|third|fourth|fifth)(?:\s+(?:thi sao|one|cafe|(?:mo|dong) cua (?:luc |vao )?may gio|o dau|dia chi))?$/,
  )?.[1];
  if (!ordinal) return;
  if (/^[1-5]/.test(ordinal)) return Number(ordinal[0]) - 1;
  if (ordinal === 'dau tien') return 0;
  return Math.max(ordinalWords.indexOf(ordinal), englishOrdinals.indexOf(ordinal));
}

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

export function rememberedCafe(query: string, context?: string, history?: string[]) {
  const text = foldPlace(query)
    .trim()
    .replace(/[?!.]+$/, '');
  const source = [...(history ?? []), context].reverse();
  for (const raw of source) {
    const turn = readSummary(raw);
    if (!Array.isArray(turn?.cafes)) continue;
    const index = turn.cafes.findIndex((name) => {
      if (typeof name !== 'string' || name.length < 3) return false;
      const prefix = foldPlace(name) + ' ';
      if (!text.startsWith(prefix)) return false;
      return /^(?:o dau|dia chi o dau|mo cua may gio|dong cua may gio|gia (?:bao nhieu|the nao)|co khong gian nao hop (?:de )?doc sach)$/.test(
        text.slice(prefix.length),
      );
    });
    const name = turn.cafes[index];
    if (typeof name !== 'string') continue;
    const id = turn.cafeIds?.[index];
    return {
      name,
      id: typeof id === 'string' && uuid.test(id) ? id : undefined,
      preference: text.endsWith('doc sach') ? 'phù hợp đọc sách' : null,
    };
  }
}

export function referencedCafeId(
  query: string,
  context?: string,
  history?: string[],
): string | undefined {
  const ordinal = cafeOrdinal(query);
  if (ordinal === undefined) return rememberedCafe(query, context, history)?.id;
  const ids = readSummary(context)?.cafeIds;
  const id = Array.isArray(ids) ? ids[ordinal] : null;
  return typeof id === 'string' && uuid.test(id) ? id : undefined;
}

export function selectCafeContext(query: string, context?: string, history?: string[]) {
  if (!history?.length) return context;
  const source = [...history, ...(context ? [context] : [])];
  const text = foldPlace(query).trim();
  const ordinal = cafeOrdinal(query);
  if (ordinal !== undefined) {
    const lists = source.filter((raw) => {
      const summary = readSummary(raw);
      return !summary?.filters?.name && Array.isArray(summary?.cafes) && summary.cafes.length > 0;
    });
    return /\b(?:ban dau|danh sach dau tien|first list)\b/.test(text)
      ? (lists[0] ?? context)
      : (lists.at(-1) ?? context);
  }
  if (readSummary(context)?.filters) return context;
  if (
    workSetting(query) ||
    districtFollowUp(query) ||
    /^(?:con|the con|what about|how about)\s+(?:duoi|tren|co o cam|dang mo|under|over)\b|^(?:trong (?:may |so |cac |nhung )?quan|among those cafes)\b/.test(
      text,
    )
  ) {
    return source.reverse().find((raw) => !!readSummary(raw)?.filters) ?? context;
  }
  if (!readSummary(context)?.answer && /\b(?:do|nay|vay|that|it|this)\b/.test(text)) {
    return source.reverse().find((raw) => canAnswerCoffeeChat(query, raw)) ?? context;
  }
  return context;
}

const shortText = (value: unknown, limit: number) =>
  typeof value === 'string' ? value.slice(0, limit) : undefined;

export function cafeHistoryPrompt(query: string, context?: string, history?: string[]) {
  if (!context && !history?.length) return '';
  const turn = readSummary(context);
  const active = turn && {
    question: shortText(turn.question, 120),
    answer: shortText(turn.answer, 350),
    filters:
      turn.filters &&
      Object.fromEntries(
        Object.entries(turn.filters).filter(
          ([key, value]) =>
            key !== 'streetLookup' &&
            value != null &&
            value !== false &&
            value !== '' &&
            (!Array.isArray(value) || value.length > 0),
        ),
      ),
    cafes: Array.isArray(turn.cafes) && turn.cafes.length ? turn.cafes : undefined,
  };
  const text = foldPlace(query);
  const earlier = (history ?? [])
    .filter((raw) => raw !== context)
    .flatMap((raw) => {
      const turn = readSummary(raw);
      if (!turn) return [];
      const names = Array.isArray(turn.cafes)
        ? turn.cafes.filter((name): name is string => typeof name === 'string' && name.length > 2)
        : [];
      const mentioned = names.find((name) => text.includes(foldPlace(name)));
      const cafes = mentioned ? [mentioned, ...names.filter((name) => name !== mentioned)] : names;
      return [
        {
          relevant: !!mentioned,
          summary: {
            question: shortText(turn.question, 80),
            answer: shortText(turn.answer, 75),
            cafes: cafes.slice(0, 2).map((name) => name.slice(0, 45)),
          },
        },
      ];
    })
    .reverse()
    .sort((a, b) => Number(b.relevant) - Number(a.relevant))
    .slice(0, 2)
    .map(({ summary }) => summary)
    .reverse();

  return [
    earlier.length ? `Earlier: ${JSON.stringify(earlier)}` : '',
    active ? `Active: ${JSON.stringify(active)}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}
