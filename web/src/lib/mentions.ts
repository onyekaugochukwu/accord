interface Person {
  id: string;
  name: string;
  username?: string;
}

/**
 * Who the text right after an @ refers to, by the same rules as the server: a username, or a full
 * name that only one person has.
 */
export function mentionAfterAt<T extends Person>(rest: string, people: T[]): { length: number; person: T } | null {
  const text = rest.toLowerCase();
  const named = people.filter((person) => {
    const name = person.name.trim().toLowerCase();
    return /\s/.test(name) && text.startsWith(name) && !/^[\p{L}\p{M}\p{N}_]/u.test(text.slice(name.length));
  });
  const longest = Math.max(0, ...named.map((person) => person.name.trim().length));
  const byName = named.filter((person) => person.name.trim().length === longest);
  if (byName.length === 1) return { length: longest, person: byName[0]! };
  const word = /^[\p{L}\p{M}\p{N}_.-]+/u.exec(text)?.[0].replace(/[._-]+$/, '');
  const person = word ? people.find((candidate) => candidate.username === word.normalize('NFC')) : undefined;
  return word && person ? { length: word.length, person } : null;
}
