// Everything a bot message says, message text and card together, for the tests.
export function said(message) {
  const cards = (message?.embeds ?? []).map((e) => e.toJSON?.() ?? e);
  return [message?.content, ...cards.flatMap((e) => [e.title, e.description, ...(e.fields ?? []).flatMap((f) => [f.name, f.value]), e.footer?.text])].filter(Boolean).join("\n");
}
