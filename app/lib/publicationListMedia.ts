// List clients can request a media dictionary so repeated legacy inline images travel once.
const reference = "~tgn-media:";

export function publicationListResponse(payload: object, options?: ResponseInit) {
  const index = new Map<string, number>();
  const packed = JSON.stringify(payload, (_, value: unknown) => {
    if (typeof value !== "string") return value;
    if (value.startsWith(reference)) return reference + value;
    if (!value.startsWith("data:image/")) return value;
    let id = index.get(value);
    if (id === undefined) {
      id = index.size;
      index.set(value, id);
    }
    return reference + id;
  });
  return new Response('{"media":' + JSON.stringify(Array.from(index.keys())) + ',"payload":' + packed + '}', {
    ...options, headers: { ...options?.headers, "Content-Type": "application/json" }
  });
}

export function unpackPublicationList<T>(response: { media?: string[]; payload?: T } | T): T {
  const envelope = response as { media?: string[]; payload?: T };
  if (!Array.isArray(envelope.media) || !envelope.payload) return response as T;
  const media = envelope.media;
  return JSON.parse(JSON.stringify(envelope.payload), (_, value) => {
    if (typeof value !== "string" || !value.startsWith(reference)) return value;
    const suffix = value.slice(reference.length);
    return suffix.startsWith(reference) ? suffix : media[Number(suffix)];
  }) as T;
}
