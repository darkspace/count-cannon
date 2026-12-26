/**
 * Players pick a made-up name instead of typing one, so children never share a real name
 * with a stranger and nobody can write anything unkind.
 */
export const TITLES = ['Sir', 'Dame', 'Captain', 'Baron', 'Duchess', 'Squire', 'Ranger', 'Wizard'] as const;
export const TRAITS = ['Bold', 'Clever', 'Jolly', 'Mighty', 'Nimble', 'Sunny', 'Brave', 'Zippy', 'Sparky', 'Merry'] as const;
export const ANIMALS = ['Badger', 'Otter', 'Falcon', 'Fox', 'Bear', 'Hedgehog', 'Dragon', 'Owl', 'Rabbit', 'Tiger', 'Puffin', 'Wolf'] as const;

const pick = <T>(list: readonly T[]) => list[Math.floor(Math.random() * list.length)]!;
export const randomName = () => `${pick(TITLES)} ${pick(TRAITS)} ${pick(ANIMALS)}`;

export function isAllowedName(name: unknown): name is string {
  if (typeof name !== 'string') return false;
  const [a, b, c, ...rest] = name.split(' ');
  return rest.length === 0 && (TITLES as readonly unknown[]).includes(a) && (TRAITS as readonly unknown[]).includes(b) && (ANIMALS as readonly unknown[]).includes(c);
}
