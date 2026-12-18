interface Person {
  id: string;
  name: string;
}

/**
 * Who the text right after an @ refers to, by the same rules as the server: a full name wins, and a
 * first name alone means everyone who has it.
 */
export function mentionAfterAt<T extends Person>(rest: string, people: T[]): { length: number; people: T[] } | null {
  const text = rest.toLowerCase();
  const named = people.filter((person) => {
    const name = person.name.toLowerCase();
    return text.startsWith(name) && !/^[\p{L}\p{N}_]/u.test(text.slice(name.length));
  });
  if (named.length) {
    const length = Math.max(...named.map((person) => person.name.length));
    return { length, people: named.filter((person) => person.name.length === length) };
  }
  const word = /^[\p{L}\p{N}_.-]+/u.exec(text)?.[0].replace(/[.-]+$/, '');
  if (!word) return null;
  const first = people.filter((person) => person.name.split(/\s+/)[0]!.toLowerCase() === word);
  return first.length ? { length: word.length, people: first } : null;
}
