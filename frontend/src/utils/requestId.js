// Ids that make a create request idempotent. The client picks one id per thing the user means to create
// and sends it again with every resend of that same thing (a double click, a retry after an error or a lost
// answer), so the server stores it once and answers the resend with what it already has.

export const newRequestId = () => {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  // randomUUID needs a secure context; getRandomValues does not
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
};

/**
 * The id for sending `parts` (the values that make it the same thing: a file, its note, a text and its
 * targets): the id of the last send while that one is still unconfirmed and its parts are the same, a new
 * one otherwise. Call `ref.current = null` once the server has confirmed the send.
 */
export const requestIdFor = (ref, parts) => {
  const pending = ref.current;
  const same = pending && pending.parts.length === parts.length && pending.parts.every((p, i) => p === parts[i]);
  if (!same) {
    ref.current = { parts, id: newRequestId() };
  }
  return ref.current.id;
};
