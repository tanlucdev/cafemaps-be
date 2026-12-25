import { requestCafeEmbeddings } from './inference';

const dimensions = 1024;

export async function embedCafeText(input: string[], timeout = 2500) {
  const embeddings = await requestCafeEmbeddings(input, timeout);
  if (
    !Array.isArray(embeddings) ||
    embeddings.length !== input.length ||
    !embeddings.every(
      (embedding) =>
        Array.isArray(embedding) &&
        embedding.length === dimensions &&
        embedding.every(Number.isFinite) &&
        embedding.some((value) => value !== 0),
    )
  )
    throw new Error('Invalid cafe embeddings');
  return embeddings;
}
export async function embedCafePreference(preference: string) {
  const query = `Instruct: Given a cafe visitor's preferences, retrieve relevant cafe profiles.\nQuery: ${preference}`;
  const [vector] = await embedCafeText([query]);
  return vector;
}
